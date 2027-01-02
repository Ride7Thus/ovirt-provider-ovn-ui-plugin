// Link to Router and Unlink. Neutron has no router-to-router link: two
// routers are linked through a transit network (docs/specs/extraroutes.md of
// the provider). Linking makes, one request after the other:
//   1. the network and its subnet (or takes a subnet this router is on),
//   2. this router's interface by subnet (it takes the gateway, the first address),
//   3. a port for the other router and its interface by that port,
//   4. the routes of each router to the subnets behind the other.
// The steps are shown with their state; if one fails, those done are undone
// in reverse order (removing an interface deletes its port, so the port is
// then already gone). Unlinking removes the routes through the link, the
// other router's interface, and optionally the transit network.
import { Alert, Checkbox, FormGroup, FormSelect, FormSelectOption, List, ListItem, Radio, TextInput } from '@patternfly/react-core';
import { CheckCircleIcon, ExclamationCircleIcon, InProgressIcon, PendingIcon, UndoIcon } from '@patternfly/react-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  ApiError,
  attachedSubnets,
  cidrSize,
  cidrsOverlap,
  freeTransitCidr,
  nthAddress,
  parseCidr,
  proposeLinkRoutes,
  type NetworkCreate,
  type Route,
  type Router,
  type RouterLink,
} from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { freeIpIn, keys, useAtomicRoutes } from '../../app/data';
import { ConfirmRemove, FormModal } from '../../components/Dialogs';
import { Muted } from '../../components/Bits';
import { useNotify } from '../../components/Notifications';
import { useT } from '../../i18n';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';
import { changeRoutes, useRouterInfo } from './routerCtx';

const LINK_INVALIDATE = [keys.routers, keys.ports, keys.networks, keys.subnets, keys.floatingips];

type StepState = 'pending' | 'running' | 'done' | 'failed' | 'undone' | 'undo-failed';

interface Step {
  key: string;
  label: string;
  run: () => Promise<unknown>;
  undo?: () => Promise<unknown>;
}

function StepIcon({ state }: { state: StepState }) {
  if (state === 'done') return <CheckCircleIcon color="var(--pf-v5-global--success-color--100)" />;
  if (state === 'running') return <InProgressIcon />;
  if (state === 'failed' || state === 'undo-failed') return <ExclamationCircleIcon color="var(--pf-v5-global--danger-color--100)" />;
  if (state === 'undone') return <UndoIcon />;
  return <PendingIcon color="var(--pf-v5-global--Color--200)" />;
}

function StepList({ steps, states }: { steps: Step[]; states: Record<string, StepState> }) {
  const { t } = useT();
  return (
    <List isPlain data-testid="link-steps" style={{ marginTop: 8 }}>
      {steps.map((s) => (
        <ListItem key={s.key} icon={<StepIcon state={states[s.key] ?? 'pending'} />} data-testid={`link-step-${s.key}`} data-state={states[s.key] ?? 'pending'}>
          {s.label}{' '}
          {states[s.key] === 'undone' && <Muted>{`· ${t('rt.stepUndone')}`}</Muted>}
          {states[s.key] === 'undo-failed' && <Muted>{`· ${t('rt.stepUndoFailed')}`}</Muted>}
        </ListItem>
      ))}
    </List>
  );
}

/** Runs the steps in order; on an error undoes those done, in reverse order, and throws the error. */
async function runSteps(steps: Step[], set: (key: string, s: StepState) => void): Promise<void> {
  const done: Step[] = [];
  for (const step of steps) {
    set(step.key, 'running');
    try {
      await step.run();
    } catch (e) {
      set(step.key, 'failed');
      for (const d of done.reverse()) {
        try {
          await d.undo?.();
          set(d.key, 'undone');
        } catch {
          set(d.key, 'undo-failed');
        }
      }
      throw e;
    }
    set(step.key, 'done');
    done.push(step);
  }
}

export function LinkRouterDialog({ router, onClose }: { router: Router; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const qc = useQueryClient();
  const notify = useNotify();
  const atomic = useAtomicRoutes();
  const ctx = useRouterInfo();
  const input = useMemo(
    () => ({ routers: ctx.routers.data ?? [], ports: ctx.ports.data ?? [], subnets: ctx.subnets.data ?? [], networks: ctx.networks.data ?? [] }),
    [ctx.routers.data, ctx.ports.data, ctx.subnets.data, ctx.networks.data],
  );
  const name = (r?: Router) => (r ? r.name || r.id.slice(0, 8) : '');
  const others = input.routers.filter((r) => r.id !== router.id).sort((a, b) => name(a).localeCompare(name(b)));
  const [peerId, setPeerId] = useState(others[0]?.id ?? '');
  const peer = others.find((r) => r.id === peerId);
  const peerSubnets = new Set(attachedSubnets(peerId, input).map((s) => s.id));
  const existing = attachedSubnets(router.id, input).filter((s) => !peerSubnets.has(s.id));
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [netName, setNetName] = useState<string | null>(null);
  const [cidr, setCidr] = useState(() => freeTransitCidr(input.subnets.map((s) => s.cidr)) ?? '');
  const [subnetId, setSubnetId] = useState(existing[0]?.id ?? '');
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [steps, setSteps] = useState<Step[]>([]);
  const [states, setStates] = useState<Record<string, StepState>>({});

  const transitName = netName ?? `transit-${name(router)}-${name(peer)}`;
  const chosen = mode === 'existing' ? (existing.find((s) => s.id === subnetId) ?? existing[0]) : undefined;
  const transitCidr = mode === 'existing' ? (chosen?.cidr ?? '') : cidr.trim();
  const c = parseCidr(transitCidr);
  const overlap = mode === 'new' && c ? input.subnets.find((s) => { const o = parseCidr(s.cidr); return !!o && cidrsOverlap(o, c); }) : undefined;
  const cidrError =
    mode !== 'new' ? undefined : cidr && !c ? t('rt.errCidr') : overlap ? t('rt.linkCidrUsed', { name: overlap.name || overlap.id.slice(0, 8), cidr: overlap.cidr }) : c && cidrSize(c) < 4n ? t('rt.linkCidrSmall') : undefined;
  const localIp = mode === 'existing' ? (ctx.byRouter.get(router.id)?.interfaces.find((i) => i.subnet?.id === chosen?.id)?.ip ?? '') : c ? (nthAddress(transitCidr, 1) ?? '') : '';
  const peerIp = mode === 'existing' ? freeIpIn(chosen, input.ports) : c ? (nthAddress(transitCidr, 2) ?? '') : '';
  const proposed = peer && localIp && peerIp && !cidrError ? proposeLinkRoutes({ id: router.id, ip: localIp }, { id: peer.id, ip: peerIp }, transitCidr, input) : [];
  const keyOf = (p: { routerId: string; route: Route }) => `${p.routerId}|${p.route.destination}|${p.route.nexthop}`;
  const selected = proposed.filter((p) => !p.skip && !unchecked.has(keyOf(p)));
  const routesOf = (id: string) => selected.filter((p) => p.routerId === id).map((p) => p.route);
  const snat = [router, peer].flatMap((r) => {
    const other = r === router ? peer : router;
    return r?.external_gateway_info?.enable_snat && other && !other.external_gateway_info ? [t('rt.linkSnat', { name: name(r), other: name(other) })] : [];
  });
  const valid = !!peer && !!localIp && !!peerIp && !cidrError && (mode === 'new' ? !!transitName.trim() && !!c : !!chosen);

  const plan = (): Step[] => {
    const made = { networkId: '', subnetId: chosen?.id ?? '', localPortId: '', portId: '' };
    const out: Step[] = [];
    if (mode === 'new') {
      out.push({
        key: 'network',
        label: t('rt.stepNetwork', { name: transitName.trim() }),
        run: async () => {
          made.networkId = (await api.network.POST('/networks', { body: { network: { name: transitName.trim() } as NetworkCreate } })).data!.network.id;
        },
        undo: () => api.network.DELETE('/networks/{network_id}', { params: { path: { network_id: made.networkId } } }),
      });
      out.push({
        key: 'subnet',
        label: t('rt.stepSubnet', { cidr: transitCidr }),
        run: async () => {
          made.subnetId = (
            await api.network.POST('/subnets', {
              body: { subnet: { name: transitName.trim(), network_id: made.networkId, cidr: transitCidr, ip_version: c!.version, gateway_ip: localIp } },
            })
          ).data!.subnet.id;
        },
        undo: () => api.network.DELETE('/subnets/{subnet_id}', { params: { path: { subnet_id: made.subnetId } } }),
      });
      out.push({
        key: 'local',
        label: t('rt.stepLocal', { name: name(router), ip: localIp }),
        run: async () => {
          made.localPortId = (
            await api.network.PUT('/routers/{router_id}/add_router_interface', { params: { path: { router_id: router.id } }, body: { subnet_id: made.subnetId } })
          ).data!.port_id;
        },
        undo: () => api.network.PUT('/routers/{router_id}/remove_router_interface', { params: { path: { router_id: router.id } }, body: { port_id: made.localPortId } }),
      });
    }
    out.push({
      key: 'port',
      label: t('rt.stepPort', { name: name(peer), ip: peerIp }),
      run: async () => {
        const networkId = made.networkId || chosen!.network_id;
        made.portId = (
          await api.network.POST('/ports', { body: { port: { name: `${name(peer)}-${mode === 'new' ? transitName.trim() : (ctx.nets.get(networkId)?.name ?? 'transit')}`, network_id: networkId, fixed_ips: [{ subnet_id: made.subnetId, ip_address: peerIp }] } } })
        ).data!.port.id;
      },
      undo: async () => {
        try {
          await api.network.DELETE('/ports/{port_id}', { params: { path: { port_id: made.portId } } });
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404)) throw e;
        }
      },
    });
    out.push({
      key: 'peer',
      label: t('rt.stepPeer', { name: name(peer), ip: peerIp }),
      run: () => api.network.PUT('/routers/{router_id}/add_router_interface', { params: { path: { router_id: peer!.id } }, body: { port_id: made.portId } }),
      undo: () => api.network.PUT('/routers/{router_id}/remove_router_interface', { params: { path: { router_id: peer!.id } }, body: { port_id: made.portId } }),
    });
    for (const r of [router, peer!]) {
      const routes = routesOf(r.id);
      if (!routes.length) continue;
      out.push({
        key: `routes-${r === router ? 'local' : 'peer'}`,
        label: t('rt.stepRoutes', { n: routes.length, name: name(r) }),
        run: () => changeRoutes(api, r.id, 'add', routes, atomic),
        undo: () => changeRoutes(api, r.id, 'remove', routes, atomic),
      });
    }
    return out;
  };

  const submit = async () => {
    const s = plan();
    setSteps(s);
    setStates({});
    try {
      await runSteps(s, (key, state) => setStates((x) => ({ ...x, [key]: state })));
    } finally {
      await Promise.all(LINK_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: k })));
    }
    notify.success(t('rt.linked', { a: name(router), b: name(peer), network: mode === 'new' ? transitName.trim() : (ctx.nets.get(chosen!.network_id)?.name ?? transitCidr) }));
  };

  const running = Object.values(states).includes('running');
  const failed = Object.values(states).includes('failed');
  const undoFailed = steps.filter((s) => states[s.key] === 'undo-failed');
  const reset = () => {
    setSteps([]);
    setStates({});
  };

  return (
    <FormModal id="link-router" title={t('rt.linkTitle', { name: name(router) })} isOpen onClose={onClose} onSubmit={submit} canSubmit={valid && !running} submitLabel={t('rt.linkSubmit')} variant="medium">
      <FormGroup label={t('rt.linkPeer')} fieldId="link-peer" isRequired>
        <FormSelect id="link-peer" value={peerId} onChange={(_e, v) => { setPeerId(v); setUnchecked(new Set()); reset(); }}>
          {others.map((r) => (
            <FormSelectOption key={r.id} value={r.id} label={name(r)} />
          ))}
        </FormSelect>
        {!others.length && fieldHelp(t('rt.linkNoPeers'))}
      </FormGroup>
      <FormGroup fieldId="link-mode" role="radiogroup" label={t('rt.linkTransit')}>
        <Radio id="link-mode-new" name="link-mode" label={t('rt.linkNew')} isChecked={mode === 'new'} onChange={() => { setMode('new'); reset(); }} />
        <Radio
          id="link-mode-existing"
          name="link-mode"
          label={t('rt.linkExisting', { name: name(router) })}
          isChecked={mode === 'existing'}
          onChange={() => { setMode('existing'); reset(); }}
          isDisabled={!existing.length}
        />
      </FormGroup>
      {mode === 'new' ? (
        <>
          <FormGroup label={t('common.name')} fieldId="link-name" isRequired>
            <TextInput id="link-name" value={transitName} onChange={(_e, v) => setNetName(v)} />
          </FormGroup>
          <FormGroup label={t('rt.linkCidr')} fieldId="link-cidr" isRequired>
            <TextInput id="link-cidr" value={cidr} onChange={(_e, v) => { setCidr(v); reset(); }} validated={cidrError ? 'error' : 'default'} />
            {fieldError(cidrError)}
            {!cidrError && localIp && peerIp && fieldHelp(t('rt.linkAddresses', { a: name(router), ipa: localIp, b: name(peer), ipb: peerIp }))}
          </FormGroup>
        </>
      ) : (
        <FormGroup label={t('rt.ifSubnet')} fieldId="link-subnet" isRequired>
          <FormSelect id="link-subnet" value={chosen?.id ?? ''} onChange={(_e, v) => { setSubnetId(v); reset(); }}>
            {existing.map((s) => (
              <FormSelectOption key={s.id} value={s.id} label={`${s.name || s.id.slice(0, 8)} — ${s.cidr} (${ctx.nets.get(s.network_id)?.name ?? ''})`} />
            ))}
          </FormSelect>
          {localIp && peerIp ? fieldHelp(t('rt.linkAddresses', { a: name(router), ipa: localIp, b: name(peer), ipb: peerIp })) : fieldError(chosen ? t('rt.linkSubnetFull') : undefined)}
        </FormGroup>
      )}
      <FormGroup label={t('rt.routes')} fieldId="link-routes" role="group">
        {fieldHelp(t('rt.linkRoutesHelp'))}
        {proposed.length === 0 && peer && !cidrError && <Muted>{t('rt.linkNoRoutes')}</Muted>}
        {proposed.map((p, i) => {
          const r = p.routerId === router.id ? router : peer!;
          const reason =
            p.skip === 'exists' ? t('rt.linkSkipExists') : p.skip === 'version' ? t('rt.linkSkipVersion') : p.skip === 'overlap' ? t('rt.linkSkipOverlap', { name: name(r) }) : '';
          return (
            <Checkbox
              key={keyOf(p)}
              id={`link-route-${i}`}
              data-testid={`link-route-${name(r)}-${p.route.destination}`}
              isChecked={!p.skip && !unchecked.has(keyOf(p))}
              isDisabled={!!p.skip}
              onChange={(_e, on) => setUnchecked((x) => { const n = new Set(x); if (on) n.delete(keyOf(p)); else n.add(keyOf(p)); return n; })}
              label={
                <>
                  <b>{name(r)}</b>
                  {`: ${p.route.destination} → ${p.route.nexthop} `}
                  <Muted>{`(${ctx.nets.get(p.subnet.network_id)?.name ?? p.subnet.name}${reason ? ` · ${reason}` : ''})`}</Muted>
                </>
              }
            />
          );
        })}
      </FormGroup>
      {snat.map((s) => (
        <Alert key={s} variant="warning" isInline isPlain title={s} data-testid="link-snat" />
      ))}
      {!atomic && <Alert variant="info" isInline isPlain title={t('rt.routesNotAtomic')} data-testid="link-not-atomic" />}
      {steps.length > 0 && <StepList steps={steps} states={states} />}
      {failed && !undoFailed.length && <Alert variant="info" isInline isPlain title={t('rt.linkRolledBack')} data-testid="link-rolled-back" />}
      {undoFailed.length > 0 && <Alert variant="danger" isInline title={t('rt.linkUndoFailed', { steps: undoFailed.map((s) => s.label).join('; ') })} />}
    </FormModal>
  );
}

/**
 * Unlink: removes the routes of both routers through the link, the other
 * router's interface (the provider deletes its port with it), and optionally
 * the transit network with this router's interface when no other port is
 * left on it.
 */
export function UnlinkDialog({ router, link, onClose }: { router: Router; link: RouterLink; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const qc = useQueryClient();
  const notify = useNotify();
  const atomic = useAtomicRoutes();
  const ctx = useRouterInfo();
  const name = (r: Router) => r.name || r.id.slice(0, 8);
  const networkPorts = (ctx.ports.data ?? []).filter((p) => p.network_id === link.subnet.network_id);
  const canRemoveNetwork = link.transit && networkPorts.every((p) => p.id === link.localPort.id || p.id === link.peerPort.id);
  const [removeNetwork, setRemoveNetwork] = useState(canRemoveNetwork);
  const netName = link.network?.name ?? link.subnet.cidr;

  const items = [
    ...link.routesOut.map((r) => t('rt.unlinkRoute', { name: name(router), route: `${r.destination} → ${r.nexthop}` })),
    ...link.routesIn.map((r) => t('rt.unlinkRoute', { name: name(link.peer), route: `${r.destination} → ${r.nexthop}` })),
    t('rt.unlinkIf', { name: name(link.peer), ip: link.peerIp }),
    ...(removeNetwork ? [t('rt.unlinkIf', { name: name(router), ip: link.localIp }), t('rt.unlinkNetwork', { name: netName })] : []),
  ];

  const unlink = async () => {
    const rif = (r: Router, portId: string) => api.network.PUT('/routers/{router_id}/remove_router_interface', { params: { path: { router_id: r.id } }, body: { port_id: portId } });
    try {
      if (link.routesOut.length) await changeRoutes(api, router.id, 'remove', link.routesOut, atomic);
      if (link.routesIn.length) await changeRoutes(api, link.peer.id, 'remove', link.routesIn, atomic);
      await rif(link.peer, link.peerPort.id);
      if (removeNetwork) {
        await rif(router, link.localPort.id);
        await api.network.DELETE('/networks/{network_id}', { params: { path: { network_id: link.subnet.network_id } } });
      }
    } finally {
      await Promise.all(LINK_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: k })));
    }
    notify.success(t('rt.unlinked', { a: name(router), b: name(link.peer) }));
  };

  return (
    <ConfirmRemove id="unlink-router" title={t('rt.unlinkTitle')} isOpen onClose={onClose} onConfirm={unlink} items={items}>
      {canRemoveNetwork && (
        <Checkbox
          id="unlink-network"
          label={t('rt.unlinkRemoveNetwork', { name: netName, ip: link.localIp, router: name(router) })}
          isChecked={removeNetwork}
          onChange={(_e, v) => setRemoveNetwork(v)}
          style={{ marginTop: 8 }}
        />
      )}
    </ConfirmRemove>
  );
}

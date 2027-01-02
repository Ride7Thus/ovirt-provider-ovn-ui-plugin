// Dialogs of the load balancer pages: edit the load balancer and the DNS name
// of its VIP port; create and edit listeners, pools, members (one, or replace
// all) and health monitors; remove a child resource.
import { Alert, Button, Checkbox, FormGroup, FormSelect, FormSelectOption, Radio, TextInput } from '@patternfly/react-core';
import { MinusCircleIcon, PlusCircleIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useState } from 'react';
import { cidrContains, parseCidr, parseIp, type HealthMonitor, type Listener, type LoadBalancer, type Member, type Pool } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { useApiMutation, useDnsAvailable } from '../../app/data';
import { ConfirmRemove, FormModal } from '../../components/Dialogs';
import { useT, type T } from '../../i18n';
import { DnsNameField, dnsNameInputError, normalizeDnsName } from '../ports/DnsName';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';
import { hmTypeFor, LB_INVALIDATE, useLbCtx } from './lbCtx';

export function NumField({ id, label, value, onChange, error, help, isRequired, width = 140 }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; help?: string; isRequired?: boolean; width?: number }) {
  return (
    <FormGroup label={label} fieldId={id} isRequired={isRequired}>
      <TextInput id={id} value={value} onChange={(_e, v) => onChange(v.replace(/[^\d]/g, ''))} style={{ maxWidth: width }} validated={error ? 'error' : 'default'} />
      {error ? fieldError(error) : help ? fieldHelp(help) : null}
    </FormGroup>
  );
}

const rangeErr = (v: string, min: number, max: number, t: T, required = true) =>
  (!v && required) || (v && (Number(v) < min || Number(v) > max)) ? t('lb.errRange', { min, max }) : undefined;

/**
 * Name, description, enabled, and the DNS name of the VIP port (dns-integration):
 * the load balancer has no such attribute, so a changed name is a PUT of the
 * VIP port, sent first so that a refused name changes nothing.
 */
export function LbEditDialog({ lb, onClose }: { lb: LoadBalancer; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const dnsAvailable = useDnsAvailable();
  const vipPort = ctx.ports.data?.find((p) => p.id === lb.vip_port_id);
  const domain = ctx.networks.get(lb.vip_network_id)?.dns_domain;
  const [name, setName] = useState(lb.name);
  const [description, setDescription] = useState(lb.description);
  const [enabled, setEnabled] = useState(lb.admin_state_up);
  const [dnsName, setDnsName] = useState(vipPort?.dns_name ?? '');
  const dnsChanged = dnsAvailable && !!vipPort && normalizeDnsName(dnsName) !== (vipPort.dns_name ?? '');
  const save = useApiMutation(
    async () => {
      if (dnsChanged) {
        await api.network.PUT('/ports/{port_id}', { params: { path: { port_id: lb.vip_port_id } }, body: { port: { dns_name: normalizeDnsName(dnsName) } } });
      }
      return (
        await api.lb.PUT('/lbaas/loadbalancers/{loadbalancer_id}', {
          params: { path: { loadbalancer_id: lb.id } },
          body: { loadbalancer: { name: name.trim(), description: description.trim(), admin_state_up: enabled } },
        })
      ).data!.loadbalancer;
    },
    { invalidate: LB_INVALIDATE, success: (_a, x) => t('common.updated', { kind: t('kind.lb'), name: x.name }) },
  );
  return (
    <FormModal
      id="lb-edit"
      title={t('lb.editTitle')}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined)}
      canSubmit={!(dnsAvailable && dnsNameInputError(dnsName, domain))}
      variant="small"
    >
      <FormGroup label={t('common.name')} fieldId="lb-name">
        <TextInput id="lb-name" value={name} onChange={(_e, v) => setName(v)} />
      </FormGroup>
      <FormGroup label={t('sg.description')} fieldId="lb-description">
        <TextInput id="lb-description" value={description} onChange={(_e, v) => setDescription(v)} />
      </FormGroup>
      {dnsAvailable && vipPort && <DnsNameField id="lb-dns-name" value={dnsName} onChange={setDnsName} domain={domain} help={t('lb.dnsNameHelp')} placeholder="web" />}
      <FormGroup fieldId="lb-enabled">
        <Checkbox id="lb-enabled" label={t('lb.enabled')} isChecked={enabled} onChange={(_e, v) => setEnabled(v)} />
      </FormGroup>
    </FormModal>
  );
}

export function RemoveLbDialog({ lb, onClose, onDone }: { lb: LoadBalancer; onClose: () => void; onDone?: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const c = ctx.children.get(lb.id);
  const hasChildren = !!(c && (c.listeners.length || c.pools.length));
  const [cascade, setCascade] = useState(false);
  const remove = useApiMutation(
    async () => {
      await api.lb.DELETE('/lbaas/loadbalancers/{loadbalancer_id}', { params: { path: { loadbalancer_id: lb.id }, query: cascade ? { cascade: true } : {} } });
      onDone?.();
    },
    { invalidate: LB_INVALIDATE, success: () => t('common.removed', { kind: t('kind.lb'), name: lb.name }) },
  );
  return (
    <ConfirmRemove
      id="remove-lb"
      title={t('lb.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(undefined)}
      items={[`${lb.name} (${lb.vip_address})`]}
      blocked={hasChildren && !cascade ? t('lb.hasChildren', { listeners: c!.listeners.length, pools: c!.pools.length }) : undefined}
    >
      {hasChildren && <Checkbox id="lb-cascade" label={t('lb.cascade')} isChecked={cascade} onChange={(_e, v) => setCascade(v)} style={{ marginTop: 8 }} />}
    </ConfirmRemove>
  );
}

export function FailoverDialog({ lb, onClose }: { lb: LoadBalancer; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const go = useApiMutation(async () => api.lb.PUT('/lbaas/loadbalancers/{loadbalancer_id}/failover', { params: { path: { loadbalancer_id: lb.id } } }), {
    invalidate: LB_INVALIDATE,
    success: () => t('lb.failoverDone', { name: lb.name }),
  });
  return (
    <FormModal id="lb-failover" title={t('lb.failoverTitle')} isOpen onClose={onClose} onSubmit={() => go.mutateAsync(undefined)} submitLabel={t('lb.failover')} variant="small">
      <Alert variant="info" isInline isPlain title={t('lb.failoverBody')} />
    </FormModal>
  );
}

/** Associates a free floating IP with the VIP port (PUT /v2.0/floatingips/{id} port_id = vip_port_id). */
export function VipFipDialog({ lb, onClose }: { lb: LoadBalancer; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const free = ctx.freeFipsForVip(lb);
  const [fipId, setFipId] = useState(free[0]?.id ?? '');
  const save = useApiMutation(
    async () => (await api.network.PUT('/floatingips/{floatingip_id}', { params: { path: { floatingip_id: fipId } }, body: { floatingip: { port_id: lb.vip_port_id } } })).data!.floatingip,
    { invalidate: LB_INVALIDATE, success: (_a, f) => t('fip.associated', { ip: f.floating_ip_address, target: `${lb.name} VIP` }) },
  );
  return (
    <FormModal id="lb-fip" title={t('lb.associateFipTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!!fipId} variant="small">
      {free.length ? (
        <FormGroup label={t('fip.address')} fieldId="lb-fip-select">
          <FormSelect id="lb-fip-select" value={fipId} onChange={(_e, v) => setFipId(v)}>
            {free.map((f) => (
              <FormSelectOption key={f.id} value={f.id} label={`${f.floating_ip_address}${f.description ? ` — ${f.description}` : ''}`} />
            ))}
          </FormSelect>
          {fieldHelp(t('lb.fipHelp'))}
        </FormGroup>
      ) : (
        <Alert variant="warning" isInline isPlain title={t('lb.noFreeFips')} data-testid="lb-no-fips" />
      )}
    </FormModal>
  );
}

export function ListenerDialog({ lb, listener, onClose }: { lb: LoadBalancer; listener?: Listener; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const c = ctx.children.get(lb.id);
  const isNew = !listener;
  const [s, setS] = useState({
    name: listener?.name ?? '',
    description: listener?.description ?? '',
    protocol: listener?.protocol ?? 'TCP',
    port: listener ? String(listener.protocol_port) : '',
    pool: listener?.default_pool_id ?? '',
    enabled: listener?.admin_state_up ?? true,
    tcd: String(listener?.timeout_client_data ?? 50000),
    tmc: String(listener?.timeout_member_connect ?? 5000),
    tmd: String(listener?.timeout_member_data ?? 50000),
    tti: String(listener?.timeout_tcp_inspect ?? 0),
  });
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((x) => ({ ...x, [k]: v }));
  const pools = (c?.pools ?? []).filter((p) => p.protocol === s.protocol);
  const dup = isNew && (c?.listeners ?? []).some((l) => l.protocol === s.protocol && String(l.protocol_port) === s.port);
  const errors = { port: isNew ? (dup ? t('lb.errDup', { protocol: s.protocol, port: s.port }) : rangeErr(s.port, 1, 65535, t)) : undefined };
  const save = useApiMutation(
    async () => {
      const common = {
        name: s.name.trim(),
        description: s.description.trim(),
        admin_state_up: s.enabled,
        default_pool_id: s.pool || null,
        timeout_client_data: Number(s.tcd || 0),
        timeout_member_connect: Number(s.tmc || 0),
        timeout_member_data: Number(s.tmd || 0),
        timeout_tcp_inspect: Number(s.tti || 0),
      };
      if (isNew) {
        return (
          await api.lb.POST('/lbaas/listeners', {
            body: { listener: { ...common, loadbalancer_id: lb.id, protocol: s.protocol as 'TCP', protocol_port: Number(s.port) } },
          })
        ).data!.listener;
      }
      return (await api.lb.PUT('/lbaas/listeners/{listener_id}', { params: { path: { listener_id: listener.id } }, body: { listener: common } })).data!.listener;
    },
    { invalidate: LB_INVALIDATE, success: (_a, l) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.listener'), name: l.name || `${l.protocol}:${l.protocol_port}` }) },
  );
  return (
    <FormModal id="listener" title={t(isNew ? 'lb.newListener' : 'lb.editListener')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!errors.port}>
      <FormGroup label={t('common.name')} fieldId="ls-name">
        <TextInput id="ls-name" value={s.name} onChange={(_e, v) => set('name', v)} />
      </FormGroup>
      <FormGroup label={t('lb.protocol')} fieldId="ls-protocol" role="radiogroup" isInline>
        {['TCP', 'UDP', 'SCTP'].map((p) => (
          <Radio key={p} id={`ls-${p}`} name="ls-protocol" label={p} isChecked={s.protocol === p} isDisabled={!isNew} onChange={() => setS((x) => ({ ...x, protocol: p as 'TCP', pool: '' }))} />
        ))}
      </FormGroup>
      <NumField id="ls-port" label={t('lb.port')} value={s.port} onChange={(v) => set('port', v)} error={s.port ? errors.port : undefined} isRequired={isNew} />
      <FormGroup label={t('lb.defaultPool')} fieldId="ls-pool">
        <FormSelect id="ls-pool" value={s.pool} onChange={(_e, v) => set('pool', v)}>
          <FormSelectOption value="" label={t('lb.noPool')} />
          {pools.map((p) => (
            <FormSelectOption key={p.id} value={p.id} label={`${p.name || p.id.slice(0, 8)} (${p.protocol})`} />
          ))}
        </FormSelect>
      </FormGroup>
      <FormGroup label={t('sg.description')} fieldId="ls-description">
        <TextInput id="ls-description" value={s.description} onChange={(_e, v) => set('description', v)} />
      </FormGroup>
      <FormGroup fieldId="ls-enabled">
        <Checkbox id="ls-enabled" label={t('lb.enabled')} isChecked={s.enabled} onChange={(_e, v) => set('enabled', v)} />
      </FormGroup>
      <FormGroup label={t('lb.timeouts')} fieldId="ls-tcd">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {(
            [
              ['tcd', 'lb.timeoutClientData'],
              ['tmc', 'lb.timeoutMemberConnect'],
              ['tmd', 'lb.timeoutMemberData'],
              ['tti', 'lb.timeoutTcpInspect'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} style={{ fontSize: 12 }}>
              {t(label)}
              <TextInput id={`ls-${k}`} aria-label={t(label)} value={s[k]} onChange={(_e, v) => set(k, v.replace(/\D/g, ''))} />
            </label>
          ))}
        </div>
        {fieldHelp(t('lb.timeoutsHelp'))}
      </FormGroup>
    </FormModal>
  );
}

export function PoolDialog({ lb, pool, onClose }: { lb: LoadBalancer; pool?: Pool; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const c = ctx.children.get(lb.id);
  const isNew = !pool;
  const free = (c?.listeners ?? []).filter((l) => !l.default_pool_id);
  const [name, setName] = useState(pool?.name ?? '');
  const [description, setDescription] = useState(pool?.description ?? '');
  const [enabled, setEnabled] = useState(pool?.admin_state_up ?? true);
  const [listenerId, setListenerId] = useState(free[0]?.id ?? '');
  const [protocol, setProtocol] = useState<string>(pool?.protocol ?? free[0]?.protocol ?? 'TCP');
  const listener = free.find((l) => l.id === listenerId);
  const effectiveProtocol = listener?.protocol ?? protocol;
  const save = useApiMutation(
    async () => {
      if (isNew) {
        const target = listener ? { listener_id: listener.id } : { loadbalancer_id: lb.id };
        return (
          await api.lb.POST('/lbaas/pools', {
            body: { pool: { name: name.trim(), description: description.trim(), admin_state_up: enabled, protocol: effectiveProtocol as 'TCP', lb_algorithm: 'SOURCE_IP_PORT', ...target } },
          })
        ).data!.pool;
      }
      return (
        await api.lb.PUT('/lbaas/pools/{pool_id}', { params: { path: { pool_id: pool.id } }, body: { pool: { name: name.trim(), description: description.trim(), admin_state_up: enabled } } })
      ).data!.pool;
    },
    { invalidate: LB_INVALIDATE, success: (_a, p) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.pool'), name: p.name || p.id.slice(0, 8) }) },
  );
  return (
    <FormModal id="pool" title={t(isNew ? 'lb.newPool' : 'lb.editPool')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)}>
      <FormGroup label={t('common.name')} fieldId="pool-name">
        <TextInput id="pool-name" value={name} onChange={(_e, v) => setName(v)} />
      </FormGroup>
      {isNew && (
        <FormGroup label={t('lb.attachTo')} fieldId="pool-listener">
          <FormSelect id="pool-listener" value={listenerId} onChange={(_e, v) => setListenerId(v)}>
            <FormSelectOption value="" label={t('lb.attachNone')} />
            {free.map((l) => (
              <FormSelectOption key={l.id} value={l.id} label={`${l.name || l.id.slice(0, 8)} (${l.protocol}:${l.protocol_port})`} />
            ))}
          </FormSelect>
        </FormGroup>
      )}
      <FormGroup label={t('lb.protocol')} fieldId="pool-protocol" role="radiogroup" isInline>
        {['TCP', 'UDP', 'SCTP'].map((p) => (
          <Radio key={p} id={`pool-${p}`} name="pool-protocol" label={p} isChecked={effectiveProtocol === p} isDisabled={!isNew || !!listener} onChange={() => setProtocol(p)} />
        ))}
      </FormGroup>
      <FormGroup label={t('lb.algorithm')} fieldId="pool-algorithm">
        <TextInput id="pool-algorithm" value="SOURCE_IP_PORT" isDisabled style={{ maxWidth: 200 }} />
        {fieldHelp(t('lb.algorithmHelp'))}
      </FormGroup>
      <FormGroup label={t('sg.description')} fieldId="pool-description">
        <TextInput id="pool-description" value={description} onChange={(_e, v) => setDescription(v)} />
      </FormGroup>
      <FormGroup fieldId="pool-enabled">
        <Checkbox id="pool-enabled" label={t('lb.enabled')} isChecked={enabled} onChange={(_e, v) => setEnabled(v)} />
      </FormGroup>
    </FormModal>
  );
}

const CUSTOM = '__custom__';

export function MemberDialog({ lb, pool, member, members, onClose }: { lb: LoadBalancer; pool: Pool; member?: Member; members: Member[]; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const isNew = !member;
  const cands = ctx.memberTargets(lb);
  const listener = ctx.children.get(lb.id)?.listeners.find((l) => l.default_pool_id === pool.id);
  const [portId, setPortId] = useState(cands[0]?.key ?? CUSTOM);
  const [address, setAddress] = useState(member?.address ?? '');
  const [port, setPort] = useState(member ? String(member.protocol_port) : listener ? String(listener.protocol_port) : '');
  const [name, setName] = useState(member?.name ?? '');
  const [inRotation, setInRotation] = useState((member?.weight ?? 1) === 1);
  const [enabled, setEnabled] = useState(member?.admin_state_up ?? true);
  const vipV = ctx.subnetMap.get(lb.vip_subnet_id)?.ip_version ?? 4;
  const chosen = cands.find((c) => c.key === portId);
  const effAddress = isNew ? (portId === CUSTOM ? address.trim() : chosen?.address ?? '') : member.address;
  const allowed = ctx.memberSubnets(lb);
  const ip = parseIp(effAddress);
  const errors = {
    address: isNew
      ? !ip || ip.version !== vipV
        ? t('lb.errAddress', { v: vipV })
        : !allowed.some((s) => cidrContains(parseCidr(s.cidr)!, ip))
          ? t('lb.errMemberSubnet')
          : members.some((m) => m.address === effAddress && String(m.protocol_port) === port)
            ? t('lb.errMemberDup')
            : undefined
      : undefined,
    port: isNew ? rangeErr(port, 1, 65535, t) : undefined,
  };
  const save = useApiMutation(
    async () => {
      const common = { name: name.trim(), admin_state_up: enabled, weight: inRotation ? 1 : 0 };
      if (isNew) {
        return (await api.lb.POST('/lbaas/pools/{pool_id}/members', { params: { path: { pool_id: pool.id } }, body: { member: { ...common, address: effAddress, protocol_port: Number(port) } } })).data!.member;
      }
      return (await api.lb.PUT('/lbaas/pools/{pool_id}/members/{member_id}', { params: { path: { pool_id: pool.id, member_id: member.id } }, body: { member: common } })).data!.member;
    },
    { invalidate: LB_INVALIDATE, success: (_a, m) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.member'), name: m.name || `${m.address}:${m.protocol_port}` }) },
  );
  const pickPort = (v: string) => {
    setPortId(v);
    const p = cands.find((x) => x.key === v)?.port;
    const vm = p ? ctx.vms.byId.get(p.device_id ?? '') : undefined;
    if (vm && !name) setName(vm.name);
  };
  return (
    <FormModal id="member" title={t(isNew ? 'lb.newMember' : 'lb.editMember')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!errors.address && !errors.port}>
      {isNew ? (
        <FormGroup label={t('lb.memberTarget')} fieldId="member-port">
          <FormSelect id="member-port" value={portId} onChange={(_e, v) => pickPort(v)}>
            {cands.map((c) => (
              <FormSelectOption key={c.key} value={c.key} label={ctx.portLabel(c.port, c.address)} />
            ))}
            <FormSelectOption value={CUSTOM} label={t('lb.memberAddress')} />
          </FormSelect>
          {portId === CUSTOM && (
            <TextInput id="member-address" aria-label={t('lb.memberAddress')} value={address} onChange={(_e, v) => setAddress(v)} style={{ marginTop: 4, maxWidth: 260 }} validated={errors.address && address ? 'error' : 'default'} />
          )}
          {effAddress ? fieldError(errors.address) : fieldHelp(t('lb.wizMembersHelp'))}
        </FormGroup>
      ) : (
        <FormGroup label={t('lb.memberAddress')} fieldId="member-address">
          <TextInput id="member-address" value={`${member.address}:${member.protocol_port}`} isDisabled />
        </FormGroup>
      )}
      {isNew && <NumField id="member-protocol-port" label={t('lb.port')} value={port} onChange={setPort} error={port ? errors.port : undefined} isRequired />}
      <FormGroup label={t('common.name')} fieldId="member-name">
        <TextInput id="member-name" value={name} onChange={(_e, v) => setName(v)} />
      </FormGroup>
      <FormGroup fieldId="member-weight">
        <Checkbox id="member-weight" label={t('lb.weight')} description={t('lb.weightHelp')} isChecked={inRotation} onChange={(_e, v) => setInRotation(v)} />
      </FormGroup>
      <FormGroup fieldId="member-enabled">
        <Checkbox id="member-enabled" label={t('lb.enabled')} isChecked={enabled} onChange={(_e, v) => setEnabled(v)} />
      </FormGroup>
    </FormModal>
  );
}

interface Row {
  address: string;
  port: string;
  name: string;
  weight: boolean;
}

/** PUT /pools/{id}/members: edit the whole member list at once. */
export function ReplaceMembersDialog({ lb, pool, members, onClose }: { lb: LoadBalancer; pool: Pool; members: Member[]; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const [rows, setRows] = useState<Row[]>(() => members.map((m) => ({ address: m.address, port: String(m.protocol_port), name: m.name, weight: m.weight === 1 })));
  const vipV = ctx.subnetMap.get(lb.vip_subnet_id)?.ip_version ?? 4;
  const allowed = ctx.memberSubnets(lb);
  const rowError = (r: Row, i: number) => {
    const ip = parseIp(r.address);
    if (!ip || ip.version !== vipV) return t('lb.errAddress', { v: vipV });
    if (!allowed.some((s) => cidrContains(parseCidr(s.cidr)!, ip))) return t('lb.errMemberSubnet');
    if (rangeErr(r.port, 1, 65535, t)) return t('lb.errPort');
    if (rows.some((o, j) => j < i && o.address === r.address && o.port === r.port)) return t('lb.errMemberDup');
    return undefined;
  };
  const valid = rows.every((r, i) => !rowError(r, i));
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = useApiMutation(
    async () =>
      api.lb.PUT('/lbaas/pools/{pool_id}/members', {
        params: { path: { pool_id: pool.id } },
        body: { members: rows.map((r) => ({ address: r.address.trim(), protocol_port: Number(r.port), name: r.name.trim(), weight: r.weight ? 1 : 0 })) },
      }),
    { invalidate: LB_INVALIDATE, success: () => t('common.updated', { kind: t('kind.pool'), name: pool.name || pool.id.slice(0, 8) }) },
  );
  return (
    <FormModal
      id="replace-members"
      title={t('lb.replaceMembersTitle', { pool: pool.name || pool.id.slice(0, 8) })}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined)}
      canSubmit={valid}
      variant="large"
    >
      <Alert variant="info" isInline isPlain title={t('lb.replaceMembersHelp')} />
      <Table variant="compact" className="ovn-table" aria-label="members" data-testid="replace-rows">
        <Thead>
          <Tr>
            <Th>{t('lb.memberAddress')}</Th>
            <Th>{t('lb.port')}</Th>
            <Th>{t('common.name')}</Th>
            <Th>{t('lb.weight')}</Th>
            <Th screenReaderText="actions" />
          </Tr>
        </Thead>
        <Tbody>
          {rows.map((r, i) => {
            const err = rowError(r, i);
            return (
              <Tr key={i}>
                <Td>
                  <TextInput id={`rm-address-${i}`} aria-label={t('lb.memberAddress')} value={r.address} onChange={(_e, v) => set(i, { address: v })} validated={err ? 'error' : 'default'} />
                  {err && <span className="pf-v5-c-helper-text__item pf-m-error" style={{ fontSize: 11, color: 'var(--ovirt-red)' }}>{err}</span>}
                </Td>
                <Td width={10}>
                  <TextInput id={`rm-port-${i}`} aria-label={t('lb.port')} value={r.port} onChange={(_e, v) => set(i, { port: v.replace(/\D/g, '') })} />
                </Td>
                <Td>
                  <TextInput id={`rm-name-${i}`} aria-label={t('common.name')} value={r.name} onChange={(_e, v) => set(i, { name: v })} />
                </Td>
                <Td width={10}>
                  <Checkbox id={`rm-weight-${i}`} aria-label={t('lb.weight')} isChecked={r.weight} onChange={(_e, v) => set(i, { weight: v })} />
                </Td>
                <Td isActionCell>
                  <Button variant="plain" aria-label="remove row" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} data-testid={`rm-remove-${i}`}>
                    <MinusCircleIcon />
                  </Button>
                </Td>
              </Tr>
            );
          })}
        </Tbody>
      </Table>
      <div>
        <Button variant="link" icon={<PlusCircleIcon />} onClick={() => setRows((rs) => [...rs, { address: '', port: rs[0]?.port ?? '', name: '', weight: true }])} data-testid="rm-add-row">
          {t('lb.addRow')}
        </Button>
      </div>
    </FormModal>
  );
}

export function HmDialog({ lb, pool, hm, onClose }: { lb: LoadBalancer; pool?: Pool; hm?: HealthMonitor; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const isNew = !hm;
  const c = ctx.children.get(lb.id);
  const vipV = ctx.subnetMap.get(lb.vip_subnet_id)?.ip_version;
  const candidates = (c?.pools ?? []).map((p) => {
    const ht = hmTypeFor(p.protocol, vipV);
    return { p, type: ht.type, reason: p.healthmonitor_id ? t('lb.hmExists') : ht.reason ? t(ht.reason) : '' };
  });
  const [poolId, setPoolId] = useState(pool?.id ?? candidates.find((x) => !x.reason)?.p.id ?? '');
  const chosen = candidates.find((x) => x.p.id === poolId);
  const [s, setS] = useState({
    name: hm?.name ?? '',
    delay: String(hm?.delay ?? 5),
    timeout: String(hm?.timeout ?? 3),
    retries: String(hm?.max_retries ?? 3),
    retriesDown: String(hm?.max_retries_down ?? 3),
    enabled: hm?.admin_state_up ?? true,
  });
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((x) => ({ ...x, [k]: v }));
  const errors = {
    delay: rangeErr(s.delay, 1, 3600, t),
    timeout: rangeErr(s.timeout, 1, 3600, t) ?? (Number(s.timeout) > Number(s.delay) ? t('lb.errTimeout') : undefined),
    retries: rangeErr(s.retries, 1, 10, t),
    retriesDown: rangeErr(s.retriesDown, 1, 10, t),
    pool: isNew && (!chosen || chosen.reason) ? 'x' : undefined,
  };
  const save = useApiMutation(
    async () => {
      const body = { name: s.name.trim(), admin_state_up: s.enabled, delay: Number(s.delay), timeout: Number(s.timeout), max_retries: Number(s.retries), max_retries_down: Number(s.retriesDown) };
      if (isNew) return (await api.lb.POST('/lbaas/healthmonitors', { body: { healthmonitor: { ...body, pool_id: poolId, type: chosen!.type! } } })).data!.healthmonitor;
      return (await api.lb.PUT('/lbaas/healthmonitors/{healthmonitor_id}', { params: { path: { healthmonitor_id: hm.id } }, body: { healthmonitor: body } })).data!.healthmonitor;
    },
    { invalidate: LB_INVALIDATE, success: (_a, h) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.hm'), name: h.name || h.type }) },
  );
  return (
    <FormModal id="hm" title={t(isNew ? 'lb.newHm' : 'lb.editHm')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!Object.values(errors).some(Boolean)}>
      <FormGroup label={t('lb.pool')} fieldId="hm-pool" isRequired>
        <FormSelect id="hm-pool" value={poolId} onChange={(_e, v) => setPoolId(v)} isDisabled={!isNew}>
          {candidates.map(({ p, reason }) => (
            <FormSelectOption key={p.id} value={p.id} isDisabled={isNew && !!reason} label={`${p.name || p.id.slice(0, 8)} (${p.protocol})${isNew && reason ? ` · ${reason}` : ''}`} />
          ))}
        </FormSelect>
        {isNew && chosen?.reason ? fieldError(t('lb.hmNotSupported', { reason: chosen.reason })) : null}
      </FormGroup>
      <FormGroup label={t('lb.hmType')} fieldId="hm-type">
        <TextInput id="hm-type" value={hm?.type ?? chosen?.type ?? '—'} isDisabled style={{ maxWidth: 200 }} />
        {fieldHelp(t('lb.hmTypeHelp'))}
      </FormGroup>
      <FormGroup label={t('common.name')} fieldId="hm-name">
        <TextInput id="hm-name" value={s.name} onChange={(_e, v) => set('name', v)} />
      </FormGroup>
      <NumField id="hm-delay" label={t('lb.hmDelay')} value={s.delay} onChange={(v) => set('delay', v)} error={errors.delay} isRequired />
      <NumField id="hm-timeout" label={t('lb.hmTimeout')} value={s.timeout} onChange={(v) => set('timeout', v)} error={errors.timeout} isRequired />
      <NumField id="hm-retries" label={t('lb.hmRetries')} value={s.retries} onChange={(v) => set('retries', v)} error={errors.retries} isRequired />
      <NumField id="hm-retries-down" label={t('lb.hmRetriesDown')} value={s.retriesDown} onChange={(v) => set('retriesDown', v)} error={errors.retriesDown} />
      <FormGroup fieldId="hm-enabled">
        <Checkbox id="hm-enabled" label={t('lb.enabled')} isChecked={s.enabled} onChange={(_e, v) => set('enabled', v)} />
      </FormGroup>
    </FormModal>
  );
}

export function RemoveChildDialog({
  kind,
  label,
  note,
  onConfirm,
  onClose,
}: {
  kind: 'listener' | 'pool' | 'member' | 'hm';
  label: string;
  note?: string;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useT();
  const titles = { listener: 'lb.removeListener', pool: 'lb.removePool', member: 'lb.removeMember', hm: 'lb.removeHm' } as const;
  return <ConfirmRemove id={`remove-${kind}`} title={t(titles[kind])} isOpen onClose={onClose} onConfirm={onConfirm} items={[label]} warning={note} />;
}

export function useRemoveChild() {
  const { t } = useT();
  const api = useApi();
  return useApiMutation(
    async (a: { kind: 'listener' | 'pool' | 'member' | 'hm'; id: string; poolId?: string; name: string }) => {
      if (a.kind === 'listener') await api.lb.DELETE('/lbaas/listeners/{listener_id}', { params: { path: { listener_id: a.id } } });
      if (a.kind === 'pool') await api.lb.DELETE('/lbaas/pools/{pool_id}', { params: { path: { pool_id: a.id } } });
      if (a.kind === 'member') await api.lb.DELETE('/lbaas/pools/{pool_id}/members/{member_id}', { params: { path: { pool_id: a.poolId!, member_id: a.id } } });
      if (a.kind === 'hm') await api.lb.DELETE('/lbaas/healthmonitors/{healthmonitor_id}', { params: { path: { healthmonitor_id: a.id } } });
    },
    {
      invalidate: LB_INVALIDATE,
      success: (a) => t('common.removed', { kind: t(({ listener: 'kind.listener', pool: 'kind.pool', member: 'kind.member', hm: 'kind.hm' } as const)[a.kind]), name: a.name }),
    },
  );
}

// Floating IP dialogs: allocate, associate/disassociate, edit the description.
// Editing leaves port_id out, so the association stays as it is. A port with
// several IPv4 addresses needs the address chosen (fixed_ip_address, as in
// Neutron); each address takes one floating IP.
import { Alert, Checkbox, FormGroup, FormSelect, FormSelectOption, Radio, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { cidrContains, parseCidr, type FloatingIp, type FloatingIpCreate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { freeIpIn, keys, useApiMutation } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';
import { useFipCandidates } from './fipCtx';

export const FIP_INVALIDATE = [keys.floatingips, keys.ports, keys.routers];

function PortSelect({ networkId, current, value, onChange }: { networkId: string; current?: FloatingIp; value: string; onChange: (v: string) => void }) {
  const { t } = useT();
  const c = useFipCandidates();
  const ports = c.eligible(networkId, current);
  const netName = c.networks.find((x) => x.network.id === networkId)?.network.name ?? '';
  if (!ports.length) return <Alert variant="warning" isInline isPlain title={t('fip.noPorts', { network: netName })} data-testid="fip-no-ports" />;
  return (
    <>
      <FormSelect id="fip-port" value={value} onChange={(_e, v) => onChange(v)}>
        <FormSelectOption value="" label="—" isPlaceholder />
        {ports.map((p) => (
          <FormSelectOption key={p.id} value={p.id} label={c.portLabel(p)} />
        ))}
      </FormSelect>
      {fieldHelp(t('fip.eligibleHelp', { network: netName }))}
    </>
  );
}

/**
 * The address of the port a floating IP goes on: offered only for a port with
 * several IPv4 addresses; those with another floating IP cannot be chosen.
 */
function FixedIpSelect({ portId, current, value, onChange }: { portId: string; current?: FloatingIp; value: string; onChange: (v: string) => void }) {
  const { t } = useT();
  const c = useFipCandidates();
  const port = (c.routerInfo.ports.data ?? []).find((p) => p.id === portId);
  const addresses = port ? c.addresses(port, current) : [];
  if (addresses.length < 2) return null;
  return (
    <FormGroup label={t('fip.fixedIp')} fieldId="fip-fixed-ip" isRequired>
      <FormSelect id="fip-fixed-ip" value={value} onChange={(_e, v) => onChange(v)}>
        {addresses.map((a) => (
          <FormSelectOption key={a.ip} value={a.ip} isDisabled={!!a.fip} label={a.fip ? t('fip.fixedIpTaken', { ip: a.ip, fip: a.fip.floating_ip_address }) : a.ip} />
        ))}
      </FormSelect>
      {fieldHelp(t('fip.fixedIpHelp'))}
    </FormGroup>
  );
}

/** Port and address state of a dialog: picking a port with several IPv4 addresses preselects its first free one. */
function useTarget(initialPort: string, current?: FloatingIp) {
  const c = useFipCandidates();
  const [portId, setPortId] = useState(initialPort);
  const [fixedIp, setFixedIp] = useState(current?.fixed_ip_address ?? '');
  const port = (c.routerInfo.ports.data ?? []).find((p) => p.id === portId);
  const addresses = port ? c.addresses(port, current) : [];
  const several = addresses.length > 1;
  const pick = (id: string) => {
    setPortId(id);
    const p = (c.routerInfo.ports.data ?? []).find((x) => x.id === id);
    const free = p ? c.addresses(p, current).filter((a) => !a.fip) : [];
    setFixedIp(id === current?.port_id && current.fixed_ip_address ? current.fixed_ip_address : (free[0]?.ip ?? ''));
  };
  const fixedIpOk = !several || addresses.some((a) => a.ip === fixedIp && !a.fip);
  return { portId, pick, fixedIp, setFixedIp, several, fixedIpOk, body: () => (several ? { port_id: portId, fixed_ip_address: fixedIp } : { port_id: portId }) };
}

export function AllocateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const c = useFipCandidates();
  const [networkId, setNetworkId] = useState(c.networks[0]?.network.id ?? '');
  const [mode, setMode] = useState<'auto' | 'static'>('auto');
  const [ip, setIp] = useState('');
  const [description, setDescription] = useState('');
  const [associate, setAssociate] = useState(false);
  const target = useTarget('');
  const portId = target.portId;
  const subnet = c.networks.find((x) => x.network.id === networkId)?.subnet;
  const used = new Set((c.routerInfo.ports.data ?? []).flatMap((p) => p.fixed_ips.map((f) => f.ip_address)).concat(subnet?.gateway_ip ? [subnet.gateway_ip] : []));
  const errors = {
    ip: mode === 'static' ? (!subnet || !cidrContains(parseCidr(subnet.cidr)!, ip) ? t('fip.errIp', { cidr: subnet?.cidr ?? '' }) : used.has(ip.trim()) ? t('fip.errIpUsed', { ip: ip.trim() }) : undefined) : undefined,
    description: description.length > 64 ? t('fip.errDescription') : undefined,
    port: associate && (!portId || !target.fixedIpOk) ? 'required' : undefined,
  };
  const save = useApiMutation(
    async () => {
      const body: FloatingIpCreate = { floating_network_id: networkId };
      if (mode === 'static') body.floating_ip_address = ip.trim();
      if (description.trim()) body.description = description.trim();
      if (associate && portId) Object.assign(body, target.body());
      return (await api.network.POST('/floatingips', { body: { floatingip: body } })).data!.floatingip;
    },
    { invalidate: FIP_INVALIDATE, success: (_a, f) => t('fip.allocated', { ip: f.floating_ip_address }) },
  );
  return (
    <FormModal id="fip-allocate" title={t('fip.allocTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!!networkId && !Object.values(errors).some(Boolean)}>
      <FormGroup label={t('fip.network')} fieldId="fip-network" isRequired>
        {c.networks.length ? (
          <FormSelect id="fip-network" value={networkId} onChange={(_e, v) => { setNetworkId(v); target.pick(''); }}>
            {c.networks.map((x) => (
              <FormSelectOption key={x.network.id} value={x.network.id} label={`${x.network.name} (${x.subnet!.cidr})${c.gatewayNets.has(x.network.id) ? ` · ${t('fip.external')}` : ''}`} />
            ))}
          </FormSelect>
        ) : (
          <Alert variant="warning" isInline isPlain title={t('fip.noNetworks')} />
        )}
      </FormGroup>
      <FormGroup label={t('fip.address')} fieldId="fip-mode" role="radiogroup">
        <Radio id="fip-auto" name="fip-mode" label={t('fip.addrAuto')} description={subnet ? <span className="ovn-mono">{freeIpIn(subnet, c.routerInfo.ports.data)}</span> : undefined} isChecked={mode === 'auto'} onChange={() => setMode('auto')} />
        <Radio id="fip-static" name="fip-mode" label={t('fip.addrStatic')} isChecked={mode === 'static'} onChange={() => setMode('static')} />
        {mode === 'static' && (
          <div style={{ marginLeft: 24 }}>
            <TextInput id="fip-ip" aria-label={t('fip.address')} value={ip} onChange={(_e, v) => setIp(v)} style={{ maxWidth: 260 }} validated={errors.ip && ip ? 'error' : 'default'} />
            {ip ? fieldError(errors.ip) : null}
          </div>
        )}
      </FormGroup>
      <FormGroup label={t('fip.description')} fieldId="fip-description">
        <TextInput id="fip-description" value={description} onChange={(_e, v) => setDescription(v)} validated={errors.description ? 'error' : 'default'} />
        {fieldError(errors.description)}
      </FormGroup>
      <FormGroup fieldId="fip-associate">
        <Checkbox id="fip-associate" label={t('fip.associateNow')} isChecked={associate} onChange={(_e, v) => setAssociate(v)} />
      </FormGroup>
      {associate && (
        <>
          <FormGroup label={t('fip.port')} fieldId="fip-port" isRequired>
            <PortSelect networkId={networkId} value={portId} onChange={target.pick} />
          </FormGroup>
          <FixedIpSelect portId={portId} value={target.fixedIp} onChange={target.setFixedIp} />
        </>
      )}
    </FormModal>
  );
}

export function AssociateDialog({ fip, onClose }: { fip: FloatingIp; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const c = useFipCandidates();
  const target = useTarget(fip.port_id ?? '', fip);
  const portId = target.portId;
  const save = useApiMutation(
    async () =>
      (await api.network.PUT('/floatingips/{floatingip_id}', { params: { path: { floatingip_id: fip.id } }, body: { floatingip: target.body() } })).data!.floatingip,
    { invalidate: FIP_INVALIDATE, success: (_a, f) => t('fip.associated', { ip: f.floating_ip_address, target: c.target(f) }) },
  );
  const changed = portId !== fip.port_id || (target.several && target.fixedIp !== fip.fixed_ip_address);
  return (
    <FormModal id="fip-associate" title={`${t('fip.associateTitle')} ${fip.floating_ip_address}`} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!!portId && changed && target.fixedIpOk}>
      <FormGroup label={t('fip.port')} fieldId="fip-port" isRequired>
        <PortSelect networkId={fip.floating_network_id} current={fip} value={portId} onChange={target.pick} />
      </FormGroup>
      <FixedIpSelect portId={portId} current={fip} value={target.fixedIp} onChange={target.setFixedIp} />
    </FormModal>
  );
}

export function EditFipDialog({ fip, onClose }: { fip: FloatingIp; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const [description, setDescription] = useState(fip.description);
  const save = useApiMutation(
    async () => (await api.network.PUT('/floatingips/{floatingip_id}', { params: { path: { floatingip_id: fip.id } }, body: { floatingip: { description: description.trim() } } })).data!.floatingip,
    { invalidate: [keys.floatingips], success: (_a, f) => t('common.updated', { kind: t('kind.fip'), name: f.floating_ip_address }) },
  );
  return (
    <FormModal id="fip-edit" title={t('fip.editTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={description.length <= 64} variant="small">
      <FormGroup label={t('fip.address')} fieldId="fip-address">
        <TextInput id="fip-address" value={fip.floating_ip_address} isDisabled />
      </FormGroup>
      <FormGroup label={t('fip.description')} fieldId="fip-description">
        <TextInput id="fip-description" value={description} onChange={(_e, v) => setDescription(v)} validated={description.length > 64 ? 'error' : 'default'} />
        {description.length > 64 ? fieldError(t('fip.errDescription')) : null}
      </FormGroup>
    </FormModal>
  );
}

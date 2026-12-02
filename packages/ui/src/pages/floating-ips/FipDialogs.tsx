// Floating IP dialogs: allocate, associate/disassociate, edit the description.
// Editing leaves port_id out, so the association stays as it is.
import { Alert, Checkbox, FormGroup, FormSelect, FormSelectOption, Radio, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { cidrContains, parseCidr, type FloatingIp } from '@ovn-ui/shared';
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

export function AllocateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const c = useFipCandidates();
  const [networkId, setNetworkId] = useState(c.networks[0]?.network.id ?? '');
  const [mode, setMode] = useState<'auto' | 'static'>('auto');
  const [ip, setIp] = useState('');
  const [description, setDescription] = useState('');
  const [associate, setAssociate] = useState(false);
  const [portId, setPortId] = useState('');
  const subnet = c.networks.find((x) => x.network.id === networkId)?.subnet;
  const used = new Set((c.routerInfo.ports.data ?? []).flatMap((p) => p.fixed_ips.map((f) => f.ip_address)).concat(subnet?.gateway_ip ? [subnet.gateway_ip] : []));
  const errors = {
    ip: mode === 'static' ? (!subnet || !cidrContains(parseCidr(subnet.cidr)!, ip) ? t('fip.errIp', { cidr: subnet?.cidr ?? '' }) : used.has(ip.trim()) ? t('fip.errIpUsed', { ip: ip.trim() }) : undefined) : undefined,
    description: description.length > 64 ? t('fip.errDescription') : undefined,
    port: associate && !portId ? 'required' : undefined,
  };
  const save = useApiMutation(
    async () => {
      const body: { floating_network_id: string; floating_ip_address?: string; description?: string; port_id?: string } = { floating_network_id: networkId };
      if (mode === 'static') body.floating_ip_address = ip.trim();
      if (description.trim()) body.description = description.trim();
      if (associate && portId) body.port_id = portId;
      return (await api.network.POST('/floatingips', { body: { floatingip: body } })).data!.floatingip;
    },
    { invalidate: FIP_INVALIDATE, success: (_a, f) => t('fip.allocated', { ip: f.floating_ip_address }) },
  );
  return (
    <FormModal id="fip-allocate" title={t('fip.allocTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!!networkId && !Object.values(errors).some(Boolean)}>
      <FormGroup label={t('fip.network')} fieldId="fip-network" isRequired>
        {c.networks.length ? (
          <FormSelect id="fip-network" value={networkId} onChange={(_e, v) => { setNetworkId(v); setPortId(''); }}>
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
        <FormGroup label={t('fip.port')} fieldId="fip-port" isRequired>
          <PortSelect networkId={networkId} value={portId} onChange={setPortId} />
        </FormGroup>
      )}
    </FormModal>
  );
}

export function AssociateDialog({ fip, onClose }: { fip: FloatingIp; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const c = useFipCandidates();
  const [portId, setPortId] = useState(fip.port_id ?? '');
  const save = useApiMutation(
    async () =>
      (await api.network.PUT('/floatingips/{floatingip_id}', { params: { path: { floatingip_id: fip.id } }, body: { floatingip: { port_id: portId } } })).data!.floatingip,
    { invalidate: FIP_INVALIDATE, success: (_a, f) => t('fip.associated', { ip: f.floating_ip_address, target: c.target(f) }) },
  );
  return (
    <FormModal id="fip-associate" title={`${t('fip.associateTitle')} ${fip.floating_ip_address}`} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!!portId && portId !== fip.port_id}>
      <FormGroup label={t('fip.port')} fieldId="fip-port" isRequired>
        <PortSelect networkId={fip.floating_network_id} current={fip} value={portId} onChange={setPortId} />
      </FormGroup>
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

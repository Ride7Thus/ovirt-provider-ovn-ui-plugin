// New / Edit Port. The device is a VM, none or a custom device id/owner. A
// port of the engine (device_id = vNIC id) keeps its device_id while its VM
// stays selected. Addresses are only rewritten when fixed_ips or the MAC change, so neither
// is sent unchanged. A static IP the provider reports as taken by a port it
// does not list (the metadata port of the network) is shown at the IP field.
import { Alert, Checkbox, FormGroup, FormSelect, FormSelectOption, Radio, TextInput } from '@patternfly/react-core';
import { useMemo, useState } from 'react';
import { cidrContains, isValidMac, parseCidr, takenIpOf, type Port, type PortCreate, type PortUpdate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useNetworks, usePorts, useSecurityGroups, useSubnets, useVms } from '../../app/data';
import { rememberTakenIp, useTakenIps } from '../../app/takenIps';
import { FormModal, ShownInField } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';

const CUSTOM = '__custom__';

interface State {
  networkId: string;
  name: string;
  ipMode: 'auto' | 'static';
  ip: string;
  mac: string;
  enabled: boolean;
  portSecurity: boolean;
  sgs: string[];
  device: string;
  deviceId: string;
  deviceOwner: string;
  host: string;
}

export function PortDialog({ port, networkId, onClose }: { port?: Port; networkId?: string; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const networks = useNetworks();
  const subnets = useSubnets();
  const ports = usePorts();
  const sgs = useSecurityGroups();
  const vms = useVms();
  const isNew = !port;
  const sortedNets = useMemo(() => [...(networks.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [networks.data]);

  const [s, setS] = useState<State>(() => {
    const netId = port?.network_id ?? networkId ?? '';
    const devId = port?.device_id ?? '';
    return {
      networkId: netId,
      name: port?.name ?? '',
      ipMode: port?.fixed_ips[0]?.ip_address ? 'static' : 'auto',
      ip: port?.fixed_ips[0]?.ip_address ?? '',
      mac: port?.mac_address ?? '',
      enabled: port?.admin_state_up ?? true,
      portSecurity: port?.port_security_enabled ?? networks.data?.find((n) => n.id === netId)?.port_security_enabled ?? false,
      sgs: port?.security_groups ?? [],
      device: devId ? (vms.byId.get(devId)?.id ?? CUSTOM) : '',
      deviceId: devId,
      deviceOwner: port?.device_owner ?? '',
      host: port?.['binding:host_id'] ?? '',
    };
  });
  const set = <K extends keyof State>(k: K, v: State[K]) => setS((x) => ({ ...x, [k]: v }));

  const netId = s.networkId || sortedNets[0]?.id || '';
  const network = networks.data?.find((n) => n.id === netId);
  const subnet = subnets.data?.find((x) => x.network_id === netId);
  const cidr = subnet ? parseCidr(subnet.cidr) : null;
  const usedIps = new Set(
    (ports.data ?? [])
      .filter((p) => p.network_id === netId && p.id !== port?.id)
      .flatMap((p) => p.fixed_ips.map((f) => f.ip_address))
      .concat(subnet?.gateway_ip ? [subnet.gateway_ip] : []),
  );
  const takenIps = useTakenIps(netId);

  const errors = {
    ip:
      s.ipMode === 'static' && subnet
        ? !cidr || !cidrContains(cidr, s.ip)
          ? t('port.errIp', { cidr: subnet.cidr })
          : usedIps.has(s.ip.trim())
            ? t('port.errIpUsed', { ip: s.ip.trim() })
            : takenIps.has(s.ip.trim())
              ? t('port.errIpReserved', { ip: s.ip.trim() })
              : undefined
        : undefined,
    mac: s.mac.trim() && !isValidMac(s.mac) ? t('port.errMac') : undefined,
    network: !netId ? 'required' : undefined,
  };
  const valid = !Object.values(errors).some(Boolean);

  const onNetwork = (id: string) => {
    const n = networks.data?.find((x) => x.id === id);
    setS((x) => ({ ...x, networkId: id, ip: '', ipMode: 'auto', portSecurity: n?.port_security_enabled ?? x.portSecurity }));
  };

  const onDevice = (v: string) => {
    setS((x) => ({
      ...x,
      device: v,
      deviceId: v === CUSTOM ? x.deviceId : v,
      deviceOwner: v && v !== CUSTOM && !x.deviceOwner ? 'oVirt' : x.deviceOwner,
    }));
  };

  const save = useApiMutation(
    async () => {
      const body: PortUpdate = {
        name: s.name.trim(),
        admin_state_up: s.enabled,
        port_security_enabled: s.portSecurity,
      };
      if (s.portSecurity) body.security_groups = s.sgs;
      else if (!isNew && port.security_groups.length) body.security_groups = [];
      const keepDevice = !!port?.device_id && s.device === vms.byId.get(port.device_id)?.id;
      const devId = s.device === CUSTOM ? s.deviceId.trim() : keepDevice ? port.device_id! : s.device;
      if (devId || !isNew) body.device_id = devId;
      if (s.deviceOwner.trim() || !isNew) body.device_owner = s.deviceOwner.trim();
      if (s.host.trim() || (!isNew && port['binding:host_id'])) body['binding:host_id'] = s.host.trim();
      if (s.mac.trim() && s.mac.trim() !== port?.mac_address) body.mac_address = s.mac.trim();
      const oldIp = port?.fixed_ips[0]?.ip_address ?? '';
      if (subnet) {
        if (s.ipMode === 'static' && s.ip.trim() !== oldIp) body.fixed_ips = [{ ip_address: s.ip.trim(), subnet_id: subnet.id }];
        if (s.ipMode === 'auto' && !isNew && oldIp) body.fixed_ips = [{ subnet_id: subnet.id }];
      }
      if (isNew) {
        const create: PortCreate = { ...body, network_id: netId };
        return (await api.network.POST('/ports', { body: { port: create } })).data!.port;
      }
      return (await api.network.PUT('/ports/{port_id}', { params: { path: { port_id: port.id } }, body: { port: body } })).data!.port;
    },
    {
      invalidate: [keys.ports, keys.floatingips],
      success: (_a, p) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.port'), name: p.name || p.id.slice(0, 8) }),
    },
  );

  const submit = async () => {
    try {
      return await save.mutateAsync(undefined);
    } catch (e) {
      const ip = takenIpOf(e);
      if (ip && s.ipMode === 'static' && ip === s.ip.trim()) {
        rememberTakenIp(netId, ip);
        throw new ShownInField(ip);
      }
      throw e;
    }
  };

  const vmOptions = [...(vms.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <FormModal id="port" title={t(isNew ? 'port.newTitle' : 'port.editTitle')} isOpen onClose={onClose} onSubmit={submit} canSubmit={valid} variant="medium">
      <FormGroup label={t('port.network')} fieldId="port-network" isRequired>
        <FormSelect id="port-network" value={netId} onChange={(_e, v) => onNetwork(v)} isDisabled={!isNew || !!networkId}>
          {sortedNets.map((n) => (
            <FormSelectOption key={n.id} value={n.id} label={n.name} />
          ))}
        </FormSelect>
      </FormGroup>
      <FormGroup label={t('common.name')} fieldId="port-name">
        <TextInput id="port-name" value={s.name} onChange={(_e, v) => set('name', v)} placeholder="nic1" />
      </FormGroup>
      <FormGroup label={t('port.ip')} fieldId="port-ip" role="radiogroup">
        {!subnet ? (
          <Alert variant="info" isInline isPlain title={t('port.noSubnet')} />
        ) : (
          <>
            <Radio id="port-ip-auto" name="port-ip" label={t('port.ipAuto')} description={<span className="ovn-mono">{subnet.cidr}</span>} isChecked={s.ipMode === 'auto'} onChange={() => set('ipMode', 'auto')} />
            <Radio id="port-ip-static" name="port-ip" label={t('port.ipStatic')} isChecked={s.ipMode === 'static'} onChange={() => set('ipMode', 'static')} />
            {s.ipMode === 'static' && (
              <div style={{ marginLeft: 24, marginTop: 4 }}>
                <TextInput id="port-ip-value" aria-label={t('port.ip')} value={s.ip} onChange={(_e, v) => set('ip', v)} validated={errors.ip && s.ip ? 'error' : 'default'} style={{ maxWidth: 260 }} />
                {s.ip ? fieldError(errors.ip) : null}
              </div>
            )}
          </>
        )}
      </FormGroup>
      <FormGroup label={t('port.mac')} fieldId="port-mac">
        <TextInput id="port-mac" value={s.mac} onChange={(_e, v) => set('mac', v)} placeholder="56:6f:1c:00:00:01" validated={errors.mac ? 'error' : 'default'} style={{ maxWidth: 260 }} />
        {errors.mac ? fieldError(errors.mac) : fieldHelp(t('port.macHelp'))}
      </FormGroup>
      <FormGroup fieldId="port-enabled">
        <Checkbox id="port-enabled" label={t('port.adminState')} isChecked={s.enabled} onChange={(_e, v) => set('enabled', v)} />
      </FormGroup>
      <FormGroup fieldId="port-ps">
        <Checkbox
          id="port-ps"
          label={t('net.portSecurity')}
          description={network ? `${t('kind.network')} ${network.name}: ${network.port_security_enabled ? t('common.yes') : t('common.no')}` : undefined}
          isChecked={s.portSecurity}
          onChange={(_e, v) => set('portSecurity', v)}
        />
      </FormGroup>
      {s.portSecurity && (
        <FormGroup label={t('port.securityGroups')} fieldId="port-sgs" role="group">
          <div style={{ border: '1px solid var(--ovirt-border)', padding: '6px 10px', maxHeight: 140, overflow: 'auto', background: '#fff' }} data-testid="port-sgs">
            {(sgs.data ?? []).map((g) => (
              <Checkbox
                key={g.id}
                id={`port-sg-${g.id}`}
                label={g.name}
                description={g.description || undefined}
                isChecked={s.sgs.includes(g.id)}
                onChange={(_e, v) => set('sgs', v ? [...s.sgs, g.id] : s.sgs.filter((x) => x !== g.id))}
              />
            ))}
          </div>
        </FormGroup>
      )}
      <FormGroup label={t('port.vm')} fieldId="port-device">
        <FormSelect id="port-device" value={s.device} onChange={(_e, v) => onDevice(v)}>
          <FormSelectOption value="" label={t('common.none')} />
          {vmOptions.map((v) => (
            <FormSelectOption key={v.id} value={v.id} label={`${v.name} (${v.status})`} />
          ))}
          <FormSelectOption value={CUSTOM} label={t('port.custom')} />
        </FormSelect>
        {s.device === CUSTOM && (
          <TextInput id="port-device-id" aria-label={t('port.deviceId')} value={s.deviceId} onChange={(_e, v) => set('deviceId', v)} style={{ marginTop: 4 }} />
        )}
        {fieldHelp(t('port.deviceIdHelp'))}
      </FormGroup>
      <FormGroup label={t('port.deviceOwner')} fieldId="port-owner">
        <TextInput id="port-owner" value={s.deviceOwner} onChange={(_e, v) => set('deviceOwner', v)} placeholder="oVirt" style={{ maxWidth: 260 }} />
      </FormGroup>
      <FormGroup label={t('port.host')} fieldId="port-host">
        <TextInput id="port-host" value={s.host} onChange={(_e, v) => set('host', v)} />
        {fieldHelp(t('port.hostHelp'))}
      </FormGroup>
    </FormModal>
  );
}

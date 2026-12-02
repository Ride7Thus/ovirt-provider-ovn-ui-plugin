// External gateway of a router: network, IP, SNAT. An empty IP lets the
// provider pick the first free address of the subnet.
import { Checkbox, FormGroup, FormSelect, FormSelectOption, TextInput } from '@patternfly/react-core';
import { cidrContains, parseCidr, type ExternalGatewayInfo, type ExternalGatewayInfoRequest, type Network, type Port, type Subnet } from '@ovn-ui/shared';
import { freeIpIn } from '../../app/data';
import { isPhysical } from '../../app/describe';
import { useT } from '../../i18n';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';

export interface GatewayState {
  enabled: boolean;
  networkId: string;
  ip: string;
  snat: boolean;
}

/** Networks a router can use as external gateway: a subnet with a gateway IP is required. */
export function gatewayCandidates(networks: Network[] | undefined, subnets: Subnet[] | undefined) {
  const subByNet = new Map((subnets ?? []).map((s) => [s.network_id, s]));
  return (networks ?? [])
    .filter((n) => subByNet.get(n.id)?.gateway_ip)
    .sort((a, b) => Number(isPhysical(b)) - Number(isPhysical(a)) || a.name.localeCompare(b.name))
    .map((n) => ({ network: n, subnet: subByNet.get(n.id)! }));
}

export function gatewayFromInfo(info: ExternalGatewayInfo | null | undefined): GatewayState {
  return {
    enabled: !!info,
    networkId: info?.network_id ?? '',
    ip: info?.external_fixed_ips[0]?.ip_address ?? '',
    snat: info?.enable_snat ?? true,
  };
}

export function gatewayErrors(g: GatewayState, subnet: Subnet | undefined, ports: Port[] | undefined, ownIp: string | undefined, t: ReturnType<typeof useT>['t']) {
  if (!g.enabled) return {};
  if (!subnet) return { network: 'required' };
  if (!g.ip.trim()) return {};
  const c = parseCidr(subnet.cidr);
  if (!c || !cidrContains(c, g.ip)) return { ip: t('rt.errIp', { cidr: subnet.cidr }) };
  const used = (ports ?? []).some((p) => p.fixed_ips.some((f) => f.ip_address === g.ip.trim())) || subnet.gateway_ip === g.ip.trim();
  if (used && g.ip.trim() !== ownIp) return { ip: t('rt.errIpUsed', { ip: g.ip.trim() }) };
  return {};
}

export function gatewayBody(g: GatewayState, subnet: Subnet): ExternalGatewayInfoRequest {
  const ip = g.ip.trim();
  return { network_id: subnet.network_id, enable_snat: g.snat, external_fixed_ips: [ip ? { subnet_id: subnet.id, ip_address: ip } : { subnet_id: subnet.id }] };
}

export function GatewayFields({
  value,
  onChange,
  networks,
  subnets,
  ports,
  errors,
  showToggle = true,
  lockNetwork = false,
}: {
  value: GatewayState;
  onChange: (g: GatewayState) => void;
  networks: Network[] | undefined;
  subnets: Subnet[] | undefined;
  ports: Port[] | undefined;
  errors: { ip?: string; network?: string };
  showToggle?: boolean;
  lockNetwork?: boolean;
}) {
  const { t } = useT();
  const cands = gatewayCandidates(networks, subnets);
  const subnet = cands.find((c) => c.network.id === value.networkId)?.subnet;
  const pick = (networkId: string) => {
    onChange({ ...value, networkId, ip: '' });
  };
  const toggle = (on: boolean) => {
    if (on && !value.networkId && cands[0]) onChange({ ...value, enabled: true, networkId: cands[0].network.id, ip: '' });
    else onChange({ ...value, enabled: on });
  };
  return (
    <>
      {showToggle && (
        <FormGroup fieldId="gw-enabled">
          <Checkbox id="gw-enabled" label={t('rt.connectExternal')} isChecked={value.enabled} onChange={(_e, v) => toggle(v)} isDisabled={!cands.length && !value.enabled} />
          {!cands.length && fieldHelp(t('rt.noExternal'))}
        </FormGroup>
      )}
      {value.enabled && (
        <>
          <FormGroup label={t('rt.externalNetwork')} fieldId="gw-network" isRequired>
            <FormSelect id="gw-network" value={value.networkId} onChange={(_e, v) => pick(v)} isDisabled={lockNetwork}>
              {cands.map((c) => (
                <FormSelectOption key={c.network.id} value={c.network.id} label={`${c.network.name} (${c.subnet.cidr})`} />
              ))}
            </FormSelect>
            {lockNetwork && fieldHelp(t('rt.gatewayChangeFips'))}
          </FormGroup>
          <FormGroup label={t('rt.gatewayIp')} fieldId="gw-ip">
            <TextInput
              id="gw-ip"
              value={value.ip}
              onChange={(_e, v) => onChange({ ...value, ip: v })}
              placeholder={`${t('common.auto')} (${freeIpIn(subnet, ports) || '—'})`}
              validated={errors.ip ? 'error' : 'default'}
              style={{ maxWidth: 260 }}
            />
            {errors.ip ? fieldError(errors.ip) : fieldHelp(t('rt.gatewayIpHelp') + (subnet ? ` ${subnet.cidr}` : ''))}
          </FormGroup>
          <FormGroup fieldId="gw-snat">
            <Checkbox id="gw-snat" label={t('rt.snat')} description={t('rt.snatHelp')} isChecked={value.snat} onChange={(_e, v) => onChange({ ...value, snat: v })} />
          </FormGroup>
        </>
      )}
    </>
  );
}

// Subnet form fields, shared by "New Subnet" and the optional subnet of "New Network".
import { FormGroup, FormHelperText, FormSelect, FormSelectOption, HelperText, HelperTextItem, Radio, TextArea, TextInput } from '@patternfly/react-core';
import { formatIp, isValidIp, parseCidr, cidrContains, type SubnetCreate } from '@ovn-ui/shared';
import { useT } from '../../i18n';

export interface SubnetFormState {
  name: string;
  ipVersion: 4 | 6;
  cidr: string;
  gatewayMode: 'default' | 'custom' | 'none';
  gateway: string;
  dns: string;
  ipv6Mode: 'dhcpv6-stateful' | 'dhcpv6-stateless';
}

export const emptySubnet = (): SubnetFormState => ({ name: '', ipVersion: 4, cidr: '', gatewayMode: 'default', gateway: '', dns: '', ipv6Mode: 'dhcpv6-stateful' });

export function defaultGateway(cidr: string): string | null {
  const c = parseCidr(cidr);
  if (!c) return null;
  return formatIp({ version: c.version, value: c.network + 1n });
}

export function dnsList(s: string): string[] {
  return s
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export interface SubnetErrors {
  cidr?: string;
  gateway?: string;
  dns?: string;
}

export function validateSubnet(f: SubnetFormState, t: ReturnType<typeof useT>['t'], cidrEditable = true): SubnetErrors {
  const e: SubnetErrors = {};
  const c = parseCidr(f.cidr);
  if (cidrEditable) {
    if (!c || c.version !== f.ipVersion) e.cidr = t('sub.errCidr', { v: f.ipVersion });
    else if (f.ipVersion === 6 && f.ipv6Mode === 'dhcpv6-stateless' && c.prefix !== 64) e.cidr = t('sub.errStateless');
  }
  if (c && f.gatewayMode === 'custom' && !cidrContains(c, f.gateway)) e.gateway = t('sub.errGateway', { cidr: f.cidr });
  const bad = dnsList(f.dns).find((ip) => !isValidIp(ip));
  if (bad) e.dns = t('sub.errDns', { ip: bad });
  return e;
}

export function subnetBody(f: SubnetFormState, networkId: string): SubnetCreate {
  const body: SubnetCreate = { network_id: networkId, cidr: f.cidr.trim(), ip_version: f.ipVersion };
  if (f.name.trim()) body.name = f.name.trim();
  const gw = f.gatewayMode === 'default' ? defaultGateway(f.cidr) : f.gatewayMode === 'custom' ? f.gateway.trim() : null;
  if (gw) body.gateway_ip = gw;
  const dns = dnsList(f.dns);
  if (dns.length) body.dns_nameservers = dns;
  if (f.ipVersion === 6) body.ipv6_address_mode = f.ipv6Mode;
  return body;
}

const err = (msg?: string) =>
  msg ? (
    <FormHelperText>
      <HelperText>
        <HelperTextItem variant="error">{msg}</HelperTextItem>
      </HelperText>
    </FormHelperText>
  ) : null;

const help = (msg: string) => (
  <FormHelperText>
    <HelperText>
      <HelperTextItem>{msg}</HelperTextItem>
    </HelperText>
  </FormHelperText>
);

/** Fields of a subnet. `mode: 'edit'` keeps CIDR/version/IPv6 mode read-only (the provider cannot change them). */
export function SubnetFields({
  value,
  onChange,
  errors,
  mode = 'create',
  prefix = 'subnet',
  showName = true,
}: {
  value: SubnetFormState;
  onChange: (v: SubnetFormState) => void;
  errors: SubnetErrors;
  mode?: 'create' | 'edit';
  prefix?: string;
  showName?: boolean;
}) {
  const { t } = useT();
  const set = <K extends keyof SubnetFormState>(k: K, v: SubnetFormState[K]) => onChange({ ...value, [k]: v });
  const gwDefault = defaultGateway(value.cidr);
  const ro = mode === 'edit';
  return (
    <>
      {showName && (
        <FormGroup label={t('common.name')} fieldId={`${prefix}-name`}>
          <TextInput id={`${prefix}-name`} value={value.name} onChange={(_e, v) => set('name', v)} />
        </FormGroup>
      )}
      <FormGroup label={t('sub.ipVersion')} fieldId={`${prefix}-ipv`} role="radiogroup" isInline>
        <Radio id={`${prefix}-ipv4`} name={`${prefix}-ipv`} label="IPv4" isChecked={value.ipVersion === 4} isDisabled={ro} onChange={() => set('ipVersion', 4)} />
        <Radio id={`${prefix}-ipv6`} name={`${prefix}-ipv`} label="IPv6" isChecked={value.ipVersion === 6} isDisabled={ro} onChange={() => set('ipVersion', 6)} />
      </FormGroup>
      <FormGroup label={t('sub.cidr')} fieldId={`${prefix}-cidr`} isRequired={!ro}>
        <TextInput
          id={`${prefix}-cidr`}
          value={value.cidr}
          onChange={(_e, v) => set('cidr', v)}
          isDisabled={ro}
          placeholder={value.ipVersion === 4 ? '10.0.0.0/24' : 'fd00:1::/64'}
          validated={errors.cidr && value.cidr ? 'error' : 'default'}
        />
        {value.cidr ? err(errors.cidr) : null}
      </FormGroup>
      {value.ipVersion === 6 && (
        <FormGroup label={t('sub.ipv6Mode')} fieldId={`${prefix}-v6mode`}>
          <FormSelect id={`${prefix}-v6mode`} value={value.ipv6Mode} isDisabled={ro} onChange={(_e, v) => set('ipv6Mode', v as SubnetFormState['ipv6Mode'])}>
            <FormSelectOption value="dhcpv6-stateful" label="dhcpv6-stateful" />
            <FormSelectOption value="dhcpv6-stateless" label="dhcpv6-stateless (SLAAC, /64)" />
          </FormSelect>
        </FormGroup>
      )}
      <FormGroup label={t('sub.gatewayMode')} fieldId={`${prefix}-gwmode`} role="radiogroup">
        {mode === 'create' && (
          <Radio
            id={`${prefix}-gw-default`}
            name={`${prefix}-gw`}
            label={t('sub.gatewayDefault', { ip: gwDefault ?? '—' })}
            isChecked={value.gatewayMode === 'default'}
            onChange={() => set('gatewayMode', 'default')}
          />
        )}
        <Radio id={`${prefix}-gw-custom`} name={`${prefix}-gw`} label={t('sub.gatewayCustom')} isChecked={value.gatewayMode === 'custom'} onChange={() => set('gatewayMode', 'custom')} />
        {value.gatewayMode === 'custom' && (
          <div style={{ marginLeft: 24, marginTop: 4 }}>
            <TextInput
              id={`${prefix}-gateway`}
              aria-label={t('sub.gateway')}
              value={value.gateway}
              onChange={(_e, v) => set('gateway', v)}
              validated={errors.gateway && value.gateway ? 'error' : 'default'}
            />
            {value.gateway ? err(errors.gateway) : null}
          </div>
        )}
        {mode === 'create' && (
          <Radio id={`${prefix}-gw-none`} name={`${prefix}-gw`} label={t('sub.gatewayNone')} isChecked={value.gatewayMode === 'none'} onChange={() => set('gatewayMode', 'none')} />
        )}
        {value.gatewayMode === 'none' && help(t('sub.gatewayNoneHelp'))}
      </FormGroup>
      <FormGroup label={t('sub.dns')} fieldId={`${prefix}-dns`}>
        <TextArea id={`${prefix}-dns`} value={value.dns} onChange={(_e, v) => set('dns', v)} rows={2} resizeOrientation="vertical" validated={errors.dns ? 'error' : 'default'} />
        {errors.dns ? err(errors.dns) : help(t('sub.dnsHelp'))}
      </FormGroup>
    </>
  );
}

export { err as fieldError, help as fieldHelp };

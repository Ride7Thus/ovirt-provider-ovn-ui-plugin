// The DNS name of a port: shown with the full names it is answered by
// (dns_assignment), and its input field, on the port pages and, for its VIP
// port, on the load balancer pages.
import { FormGroup, TextInput } from '@patternfly/react-core';
import { dnsNameError, type Network, type Port } from '@ovn-ui/shared';
import { Mono, Muted } from '../../components/Bits';
import { useT } from '../../i18n';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';

/** A dns_name as the user types it, as it is sent: trimmed, lower case. */
export const normalizeDnsName = (value: string) => value.trim().toLowerCase();

/** Why the typed name is refused in a network with this domain, or undefined. */
export const dnsNameInputError = (value: string, domain: string | undefined) => dnsNameError(normalizeDnsName(value), domain ?? '');

export function DnsNameField({
  id,
  value,
  onChange,
  domain,
  help,
  placeholder = 'vm1',
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  domain: string | undefined;
  help: string;
  placeholder?: string;
}) {
  const { t } = useT();
  const error = dnsNameInputError(value, domain);
  return (
    <FormGroup label={t('port.dnsName')} fieldId={id}>
      <TextInput id={id} value={value} onChange={(_e, v) => onChange(v)} placeholder={placeholder} validated={error ? 'error' : 'default'} style={{ maxWidth: 360 }} />
      {error ? fieldError(error) : fieldHelp(value.trim() && !domain ? t('port.dnsNameNoDomain') : help)}
    </FormGroup>
  );
}

export function DnsName({ port, network, testId = 'port-dns' }: { port: Port; network?: Network; testId?: string }) {
  const { t } = useT();
  if (!port.dns_name) return <Muted>—</Muted>;
  return (
    <span data-testid={testId}>
      <Mono>{port.dns_name}</Mono>
      {!network?.dns_domain ? <Muted> — {t('port.dnsNameNoDomain')}</Muted> : null}
      {network?.dns_domain &&
        (port.dns_assignment ?? []).map((a) => (
          <div key={a.ip_address}>
            <Mono>{a.fqdn}</Mono>
            <Muted> → {a.ip_address}</Muted>
          </div>
        ))}
    </span>
  );
}

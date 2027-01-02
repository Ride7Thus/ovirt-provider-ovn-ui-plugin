// The dns-integration extension of the provider (ovirt-provider-ovn
// docs/specs/dns.md): the validation of neutron-lib as the provider does it
// (neutron/dns.py), with its messages, and dns_assignment as it computes it.
// The mock answers with these messages; the dialogs check input with them
// before sending.

export const DNS_EXTENSION = 'dns-integration';
const DEFAULT_DOMAIN = 'openstacklocal.';
const FQDN_MAX_LEN = 255;
const LABEL = /^(?!-)[A-Za-z0-9-]{1,63}(?<!-)$/;

function labelError(labels: string[]): string | undefined {
  for (const label of labels) {
    if (!label) return 'Encountered an empty component';
    if (label.startsWith('-') || label.endsWith('-')) return `Name '${label}' must not start or end with a hyphen`;
    if (!LABEL.test(label)) return `Name '${label}' must be 1-63 characters long, each of which can only be alphanumeric or a hyphen`;
  }
  if (labels.length > 1 && /^\d+$/.test(labels[labels.length - 1])) return `TLD '${labels[labels.length - 1]}' must not be all numeric`;
  return undefined;
}

function formatError(data: string): string | undefined {
  const trimmed = data.endsWith('.') ? data.slice(0, -1) : data;
  const reason = trimmed.length > FQDN_MAX_LEN ? `'${trimmed}' exceeds the ${FQDN_MAX_LEN} character FQDN limit` : labelError(trimmed.split('.'));
  return reason ? `'${data}' not a valid PQDN or FQDN. Reason: ${reason}` : undefined;
}

/** Why a dns_domain is refused, or undefined; '' (none) is valid. */
export function dnsDomainError(data: string): string | undefined {
  if (!data) return undefined;
  if (!data.endsWith('.')) return `'${data}' is not a FQDN`;
  const format = formatError(data);
  if (format) return format;
  if (data.length > FQDN_MAX_LEN - 2) {
    return `'${data}' contains ${data.length} characters. Adding a sub-domain will cause it to exceed the maximum length of a FQDN of ${FQDN_MAX_LEN}`;
  }
  return undefined;
}

/** Why a dns_name is refused in a network with this dns_domain, or undefined; '' (none) is valid. */
export function dnsNameError(name: string, domain: string): string | undefined {
  if (!name) return undefined;
  const format = formatError(name);
  if (format) return format;
  if (!domain) return undefined;
  const higher = `.${domain.toLowerCase()}`;
  const lower = name.toLowerCase();
  if (!lower.endsWith('.')) {
    if (lower.length + higher.length > FQDN_MAX_LEN) {
      return `The dns_name passed is a PQDN and its size is '${lower.length}'. The dns_domain of the network is '${domain}', with a length of '${higher.length}'. When the two are concatenated to form a FQDN (with a '.' at the end), the resulting length exceeds the maximum size of '${FQDN_MAX_LEN}'`;
    }
    return undefined;
  }
  if (lower.length <= higher.length || !lower.endsWith(higher)) {
    return `The dns_name passed is a FQDN. Its higher level labels must be equal to the dns_domain of the network, '${domain}'. It must also include one or more valid DNS labels to the left of '${domain}'`;
  }
  return undefined;
}

/** A domain as the user types it, as the provider takes it: lower case, with the final period. */
export function normalizeDnsDomain(value: string): string {
  const v = value.trim().toLowerCase();
  return v && !v.endsWith('.') ? `${v}.` : v;
}

export interface DnsAssignment {
  hostname: string;
  ip_address: string;
  fqdn: string;
}

function names(dnsName: string, domain: string): [string, string] {
  if (dnsName.endsWith('.')) {
    const suffix = `.${domain}`;
    if (domain && dnsName.endsWith(suffix)) return [dnsName.slice(0, -suffix.length), dnsName];
    return [dnsName.slice(0, -1), dnsName];
  }
  return [dnsName, `${dnsName}.${domain}`];
}

/** dns_assignment of a port: one entry per address, as Neutron gives it. */
export function dnsAssignment(dnsName: string, domain: string, ips: string[]): DnsAssignment[] {
  const d = domain || DEFAULT_DOMAIN;
  return ips.map((ip) => {
    const [hostname, fqdn] = names(dnsName || `host-${ip.replace(/[.:]/g, '-')}`, d);
    return { hostname, ip_address: ip, fqdn };
  });
}

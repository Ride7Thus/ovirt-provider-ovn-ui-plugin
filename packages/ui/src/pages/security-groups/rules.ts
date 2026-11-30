import type { SecurityGroup, SecurityGroupRule, SecurityGroupRuleCreate } from '@ovn-ui/shared';
import type { T } from '../../i18n';

export const ICMP_NAMES = new Set(['icmp', 'ipv6-icmp', 'icmpv6', '1', '58']);
export const PORT_PROTOCOLS = new Set(['tcp', 'udp', 'sctp', 'udplite', 'dccp', '6', '17', '132']);

export function protocolLabel(r: SecurityGroupRule, t: T): string {
  return r.protocol ? r.protocol.toUpperCase() : t('sg.protocolAny');
}

/** Port range or ICMP type/code of a rule, as text. */
export function portsLabel(r: SecurityGroupRule, t: T): string {
  const p = (r.protocol ?? '').toLowerCase();
  if (ICMP_NAMES.has(p)) {
    if (r.port_range_min == null) return t('sg.icmpAny');
    return `type ${r.port_range_min}${r.port_range_max != null ? ` / code ${r.port_range_max}` : ''}`;
  }
  if (r.port_range_min == null && r.port_range_max == null) return p ? t('sg.portsAll') : '';
  if (r.port_range_min === r.port_range_max) return String(r.port_range_min);
  return `${r.port_range_min ?? 1} – ${r.port_range_max ?? 65535}`;
}

export function remoteLabel(r: SecurityGroupRule, groups: Map<string, SecurityGroup>, t: T): string {
  if (r.remote_group_id) return `${t('sg.remoteGroup')}: ${groups.get(r.remote_group_id)?.name ?? r.remote_group_id.slice(0, 8)}`;
  if (r.remote_ip_prefix) return r.remote_ip_prefix;
  return t('sg.remoteAny');
}

type Tpl = Omit<SecurityGroupRuleCreate, 'security_group_id' | 'ethertype'> & { ethertype?: 'IPv4' | 'IPv6' };

/** Rule templates (several rules for some). */
export const TEMPLATES: { key: string; label: Parameters<T>[0]; rules: Tpl[] }[] = [
  { key: 'custom', label: 'sg.tplCustom', rules: [] },
  { key: 'ssh', label: 'sg.tplSsh', rules: [{ direction: 'ingress', protocol: 'tcp', port_range_min: 22, port_range_max: 22, description: 'SSH' }] },
  { key: 'http', label: 'sg.tplHttp', rules: [{ direction: 'ingress', protocol: 'tcp', port_range_min: 80, port_range_max: 80, description: 'HTTP' }] },
  { key: 'https', label: 'sg.tplHttps', rules: [{ direction: 'ingress', protocol: 'tcp', port_range_min: 443, port_range_max: 443, description: 'HTTPS' }] },
  {
    key: 'web',
    label: 'sg.tplWeb',
    rules: [
      { direction: 'ingress', protocol: 'tcp', port_range_min: 80, port_range_max: 80, description: 'HTTP' },
      { direction: 'ingress', protocol: 'tcp', port_range_min: 443, port_range_max: 443, description: 'HTTPS' },
    ],
  },
  { key: 'icmp', label: 'sg.tplIcmp', rules: [{ direction: 'ingress', protocol: 'icmp', description: 'Ping' }] },
  { key: 'dns', label: 'sg.tplDns', rules: [{ direction: 'ingress', protocol: 'udp', port_range_min: 53, port_range_max: 53, description: 'DNS' }] },
  { key: 'postgres', label: 'sg.tplPostgres', rules: [{ direction: 'ingress', protocol: 'tcp', port_range_min: 5432, port_range_max: 5432, description: 'PostgreSQL' }] },
  { key: 'mysql', label: 'sg.tplMysql', rules: [{ direction: 'ingress', protocol: 'tcp', port_range_min: 3306, port_range_max: 3306, description: 'MySQL' }] },
  { key: 'rdp', label: 'sg.tplRdp', rules: [{ direction: 'ingress', protocol: 'tcp', port_range_min: 3389, port_range_max: 3389, description: 'RDP' }] },
  {
    key: 'egress',
    label: 'sg.tplEgressAll',
    rules: [
      { direction: 'egress', ethertype: 'IPv4', description: 'All egress IPv4' },
      { direction: 'egress', ethertype: 'IPv6', description: 'All egress IPv6' },
    ],
  },
];

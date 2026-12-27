import type { Port } from '@ovn-ui/shared';
import { compareIp, portIps, portIpv4s } from '@ovn-ui/shared';
import { Link } from 'react-router-dom';
import { isServicePort } from '../../app/data';
import { portOwner } from '../../app/describe';
import { Mono, Muted, NameLink, Tag, UpDown, VmName } from '../../components/Bits';
import type { Column } from '../../components/ResourceList';
import type { T } from '../../i18n';
import type { PortContext } from './usePortContext';

export type PortColumnKey = 'status' | 'name' | 'owner' | 'network' | 'ip' | 'mac' | 'fip' | 'sg' | 'host';

export function portColumns(ctx: PortContext, t: T, only?: PortColumnKey[]): Column<Port>[] {
  const all: Column<Port>[] = [
    { key: 'status', title: '', render: (p) => <UpDown up={p.status === 'ACTIVE'} label={p.status} />, sort: (p) => (p.status === 'ACTIVE' ? 0 : 1) },
    {
      key: 'name',
      title: t('common.name'),
      render: (p) => (
        <NameLink to={`/ports/${p.id}`} testId={`link-port-${p.id}`}>
          {p.name || <Mono>{p.id.slice(0, 8)}</Mono>}
        </NameLink>
      ),
      sort: (p) => p.name,
      nowrap: true,
    },
    {
      key: 'owner',
      title: t('port.owner'),
      render: (p) => {
        const o = portOwner(p, ctx.owner, t);
        if (o.kind === 'vm') return <VmName vm={ctx.owner.vms.get(p.device_id!)} />;
        if (o.kind === 'none') return <Muted>—</Muted>;
        if (o.kind === 'other') return <VmName id={p.device_id} />;
        const color = o.kind === 'fip' ? 'cyan' : o.kind === 'lb' || o.kind === 'lbhm' ? 'purple' : 'blue';
        return <Tag color={color}>{o.link ? <Link to={o.link}>{o.label}</Link> : o.label}</Tag>;
      },
      sort: (p) => portOwner(p, ctx.owner, t).label,
      nowrap: true,
    },
    {
      key: 'network',
      title: t('port.network'),
      render: (p) => {
        const n = ctx.networks.get(p.network_id);
        return n ? <NameLink to={`/networks/${n.id}`}>{n.name}</NameLink> : <Mono>{p.network_id.slice(0, 8)}</Mono>;
      },
      sort: (p) => ctx.networks.get(p.network_id)?.name,
    },
    {
      key: 'ip',
      title: t('port.ip'),
      render: (p) => {
        const ips = portIps(p);
        if (!ips.length) return <Muted>—</Muted>;
        return (
          <span data-testid={`port-ips-${p.id}`}>
            {ips.map((ip) => (
              <div key={ip}>
                <Mono>{ip}</Mono>
              </div>
            ))}
          </span>
        );
      },
      sort: (p) => portIps(p)[0] ?? '',
    },
    { key: 'mac', title: t('port.mac'), render: (p) => (p.mac_address ? <Mono>{p.mac_address}</Mono> : <Muted>—</Muted>), sort: (p) => p.mac_address },
    {
      key: 'fip',
      title: t('port.floatingIp'),
      render: (p) => {
        const fips = ctx.fipsByPort.get(p.id) ?? [];
        if (!fips.length) return <Muted>—</Muted>;
        const several = portIpv4s(p).length > 1;
        return fips.map((f) => (
          <div key={f.id} title={several ? `${f.floating_ip_address} → ${f.fixed_ip_address}` : undefined}>
            <Tag color="cyan">{f.floating_ip_address}</Tag>
          </div>
        ));
      },
      sort: (p) => ctx.fipsByPort.get(p.id)?.[0]?.floating_ip_address,
    },
    {
      key: 'sg',
      title: t('port.securityGroups'),
      render: (p) =>
        !p.port_security_enabled ? (
          <Muted>{t('common.no')}</Muted>
        ) : (
          p.security_groups.map((g) => ctx.sgs.get(g)?.name ?? g.slice(0, 8)).join(', ') || <Muted>—</Muted>
        ),
    },
    { key: 'host', title: t('port.host'), render: (p) => p['binding:host_id'] ?? <Muted>—</Muted>, sort: (p) => p['binding:host_id'] },
  ];
  return only ? only.map((k) => all.find((c) => c.key === k)!) : all;
}

export function portSearchText(p: Port, ctx: PortContext, t: T): string {
  const o = portOwner(p, ctx.owner, t);
  const fips = (ctx.fipsByPort.get(p.id) ?? []).map((f) => f.floating_ip_address);
  return [p.name, p.id, p.mac_address, ...portIps(p), o.label, ctx.networks.get(p.network_id)?.name, ...fips, p['binding:host_id']].filter(Boolean).join(' ');
}

export function sortByIp(a: Port, b: Port) {
  return compareIp(portIps(a)[0] ?? '', portIps(b)[0] ?? '');
}

export { isServicePort };

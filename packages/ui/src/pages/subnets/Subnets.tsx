// Subnets: list with IP usage and router, details, removal. Usage of huge
// (IPv6) subnets is shown as 2^n instead of a number that means nothing.
import { Button, PageSection } from '@patternfly/react-core';
import { useMemo, useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { parseCidr, usableAddresses, type Port, type Subnet } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { indexBy, keys, routerInterfaces, useApiMutation, useNetworks, usePorts, useRouters, useSubnets } from '../../app/data';
import { Mono, Muted, NameLink, UsageBar } from '../../components/Bits';
import { ConfirmRemove } from '../../components/Dialogs';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { SubnetDetails } from './SubnetDetails';
import { SubnetDialog } from './SubnetDialog';

export function SubnetsSection() {
  return (
    <Routes>
      <Route index element={<SubnetsList />} />
      <Route path=":id/:tab?" element={<SubnetDetails />} />
    </Routes>
  );
}

/** Addresses taken in a subnet: ports' fixed IPs plus the gateway. */
export function subnetUsage(s: Subnet, ports: Port[] | undefined): { used: number; total: number; totalLabel?: string } {
  const c = parseCidr(s.cidr);
  const usable = c ? usableAddresses(c) : 0n;
  const huge = c && usable > 1_000_000n;
  const total = huge ? Number.MAX_SAFE_INTEGER : Number(usable);
  const totalLabel = huge ? `2^${(c.version === 6 ? 128 : 32) - c.prefix}` : undefined;
  const ips = new Set<string>();
  for (const p of ports ?? []) for (const f of p.fixed_ips) if (f.subnet_id === s.id && f.ip_address) ips.add(f.ip_address);
  if (s.gateway_ip) ips.add(s.gateway_ip);
  return { used: ips.size, total, totalLabel };
}

export function useSubnetRouter() {
  const ports = usePorts();
  const routers = useRouters();
  return useMemo(() => {
    const byId = indexBy(routers.data);
    const m = new Map<string, { id: string; name: string; ip: string | null }>();
    for (const i of routerInterfaces(ports.data)) {
      if (i.subnetId) m.set(i.subnetId, { id: i.routerId, name: byId.get(i.routerId)?.name || i.routerId.slice(0, 8), ip: i.ip });
    }
    return m;
  }, [ports.data, routers.data]);
}

export function RemoveSubnetDialog({ subnet, onClose, onDone }: { subnet: Subnet; onClose: () => void; onDone?: () => void }) {
  const { t } = useT();
  const api = useApi();
  const routerOf = useSubnetRouter();
  const router = routerOf.get(subnet.id);
  const remove = useApiMutation(
    async (s: Subnet) => {
      await api.network.DELETE('/subnets/{subnet_id}', { params: { path: { subnet_id: s.id } } });
      onDone?.();
    },
    { invalidate: [keys.subnets, keys.ports], success: (s) => t('common.removed', { kind: t('kind.subnet'), name: s.name || s.cidr }) },
  );
  return (
    <ConfirmRemove
      id="remove-subnet"
      title={t('sub.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(subnet)}
      items={[`${subnet.name || subnet.id} (${subnet.cidr})`]}
      blocked={router ? t('sub.onRouter', { router: router.name }) : undefined}
    />
  );
}

function SubnetsList() {
  const { t } = useT();
  const navigate = useNavigate();
  const subnets = useSubnets();
  const networks = useNetworks();
  const ports = usePorts();
  const routerOf = useSubnetRouter();
  const netById = indexBy(networks.data);
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'edit' | 'remove'; subnet: Subnet } | null>(null);

  const columns: Column<Subnet>[] = [
    {
      key: 'name',
      title: t('common.name'),
      render: (s) => <NameLink to={`/subnets/${s.id}`} testId={`link-${s.name || s.id}`}>{s.name || <Mono>{s.id.slice(0, 8)}</Mono>}</NameLink>,
      sort: (s) => s.name,
      nowrap: true,
    },
    { key: 'cidr', title: t('sub.cidr'), render: (s) => <Mono>{s.cidr}</Mono>, sort: (s) => s.cidr },
    { key: 'ipv', title: t('sub.ipVersion'), render: (s) => `IPv${s.ip_version}${s.ipv6_address_mode ? ` · ${s.ipv6_address_mode}` : ''}`, sort: (s) => s.ip_version },
    {
      key: 'network',
      title: t('sub.network'),
      render: (s) => <NameLink to={`/networks/${s.network_id}`}>{netById.get(s.network_id)?.name ?? s.network_id.slice(0, 8)}</NameLink>,
      sort: (s) => netById.get(s.network_id)?.name,
    },
    { key: 'gw', title: t('sub.gateway'), render: (s) => (s.gateway_ip ? <Mono>{s.gateway_ip}</Mono> : <Muted>{t('common.none')}</Muted>), sort: (s) => s.gateway_ip },
    { key: 'dns', title: t('sub.dns'), render: (s) => (s.dns_nameservers.length ? <Mono>{s.dns_nameservers.join(', ')}</Mono> : <Muted>—</Muted>) },
    {
      key: 'router',
      title: t('sub.router'),
      render: (s) => {
        const r = routerOf.get(s.id);
        return r ? <NameLink to={`/routers/${r.id}`}>{r.name}</NameLink> : <Muted>{t('sub.noRouter')}</Muted>;
      },
      sort: (s) => routerOf.get(s.id)?.name,
    },
    {
      key: 'usage',
      title: t('sub.usage'),
      render: (s) => {
        const u = subnetUsage(s, ports.data);
        return <UsageBar used={u.used} total={u.total} totalLabel={u.totalLabel} />;
      },
      sort: (s) => {
        const u = subnetUsage(s, ports.data);
        return u.total ? u.used / u.total : 0;
      },
      width: 20,
    },
  ];

  return (
    <>
      <PageHeader title={t('nav.subnets')} crumbs={[{ label: t('nav.subnets') }]} />
      <PageSection>
        <ResourceList
          id="subnets"
          rows={subnets.data}
          rowId={(s) => s.id}
          columns={columns}
          isLoading={subnets.isLoading}
          error={subnets.error}
          onRetry={() => subnets.refetch()}
          onRefresh={() => {
            subnets.refetch();
            ports.refetch();
          }}
          searchText={(s) => `${s.name ?? ''} ${s.id} ${s.cidr} ${s.gateway_ip ?? ''} ${netById.get(s.network_id)?.name ?? ''}`}
          emptyTitle={t('sub.empty')}
          emptyBody={t('sub.emptyBody')}
          defaultSort={{ key: 'name', dir: 'asc' }}
          actions={(sel) => (
            <>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'new' })} data-testid="action-new">
                {t('common.new')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', subnet: sel })} data-testid="action-edit">
                {t('common.edit')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'remove', subnet: sel })} data-testid="action-remove">
                {t('common.remove')}
              </Button>
            </>
          )}
        />
      </PageSection>
      {dialog?.kind === 'new' && <SubnetDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <SubnetDialog subnet={dialog.subnet} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveSubnetDialog subnet={dialog.subnet} onClose={() => setDialog(null)} onDone={() => navigate('/subnets')} />}
    </>
  );
}

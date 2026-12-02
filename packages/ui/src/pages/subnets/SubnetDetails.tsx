import { Button } from '@patternfly/react-core';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useNetworks, usePorts, useSubnet } from '../../app/data';
import { Mono, Muted, NameLink, UsageBar, YesNo } from '../../components/Bits';
import { DetailsPage, Fields } from '../../components/Details';
import { ResourceList } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { portColumns, portSearchText } from '../ports/portColumns';
import { usePortContext } from '../ports/usePortContext';
import { RemoveSubnetDialog, subnetUsage, useSubnetRouter } from './Subnets';
import { SubnetDialog } from './SubnetDialog';
import { NetworkTopology } from '../topology/ScopedTopology';

export function SubnetDetails() {
  const { t } = useT();
  const { id } = useParams();
  const navigate = useNavigate();
  const subnet = useSubnet(id);
  const networks = useNetworks();
  const ports = usePorts();
  const ctx = usePortContext();
  const routerOf = useSubnetRouter();
  const [dialog, setDialog] = useState<'edit' | 'remove' | null>(null);
  const s = subnet.data;
  const net = s ? networks.data?.find((n) => n.id === s.network_id) : undefined;
  const router = s ? routerOf.get(s.id) : undefined;
  const allocated = (ports.data ?? []).filter((p) => p.fixed_ips.some((f) => f.subnet_id === s?.id));
  const usage = s ? subnetUsage(s, ports.data) : { used: 0, total: 0 };
  const title = s ? s.name || s.cidr : id;

  return (
    <>
      <DetailsPage
        basePath={`/subnets/${id}`}
        title={title}
        crumbs={[{ label: t('nav.subnets'), to: '/subnets' }, { label: String(title) }]}
        isLoading={subnet.isLoading}
        error={subnet.error && !(subnet.error as { status?: number }).status ? subnet.error : undefined}
        notFound={!s}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog('edit')} data-testid="action-edit">
              {t('common.edit')}
            </Button>{' '}
            <Button variant="secondary" onClick={() => setDialog('remove')} data-testid="action-remove">
              {t('common.remove')}
            </Button>
          </>
        }
        tabs={
          s
            ? [
                {
                  key: 'general',
                  title: t('common.general'),
                  content: (
                    <Fields
                      items={[
                        [t('common.name'), s.name || <Muted>—</Muted>],
                        [t('common.id'), <Mono key="id">{s.id}</Mono>],
                        [t('sub.network'), net ? <NameLink to={`/networks/${net.id}`}>{net.name}</NameLink> : s.network_id],
                        [t('sub.cidr'), <Mono key="c">{s.cidr}</Mono>],
                        [t('sub.ipVersion'), `IPv${s.ip_version}`],
                        [t('sub.ipv6Mode'), s.ipv6_address_mode ?? <Muted>—</Muted>],
                        [t('sub.gateway'), s.gateway_ip ? <Mono key="g">{s.gateway_ip}</Mono> : <Muted>{t('common.none')}</Muted>],
                        [t('sub.dns'), s.dns_nameservers.length ? <Mono key="d">{s.dns_nameservers.join(', ')}</Mono> : <Muted>—</Muted>],
                        [t('sub.dhcp'), <span key="dhcp"><YesNo value={s.enable_dhcp} /> <Muted>({t('sub.dhcpAlways')})</Muted></span>],
                        [t('sub.pool'), s.allocation_pools[0] ? <Mono key="p">{`${s.allocation_pools[0].start} – ${s.allocation_pools[0].end}`}</Mono> : <Muted>—</Muted>],
                        [t('sub.router'), router ? <NameLink to={`/routers/${router.id}`}>{`${router.name} (${router.ip})`}</NameLink> : <Muted>{t('sub.noRouter')}</Muted>],
                        [t('sub.usage'), <UsageBar key="u" used={usage.used} total={usage.total} totalLabel={usage.totalLabel} testId="subnet-usage" />],
                      ]}
                    />
                  ),
                },
                {
                  key: 'allocations',
                  title: t('sub.tabAllocations'),
                  content: (
                    <ResourceList
                      id="subnet-ports"
                      compact
                      rows={allocated}
                      rowId={(p) => p.id}
                      columns={portColumns(ctx, t, ['status', 'ip', 'name', 'owner', 'mac', 'fip'])}
                      searchText={(p) => portSearchText(p, ctx, t)}
                      emptyTitle={t('port.empty')}
                      defaultSort={{ key: 'ip', dir: 'asc' }}
                    />
                  ),
                },
                { key: 'topology', title: t('nav.topology'), content: <NetworkTopology networkId={s.network_id} /> },
              ]
            : []
        }
      />
      {s && dialog === 'edit' && <SubnetDialog subnet={s} onClose={() => setDialog(null)} />}
      {s && dialog === 'remove' && <RemoveSubnetDialog subnet={s} onClose={() => setDialog(null)} onDone={() => navigate('/subnets')} />}
    </>
  );
}

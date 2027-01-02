import { Alert, Button, EmptyState, EmptyStateActions, EmptyStateBody, EmptyStateFooter, EmptyStateHeader, Stack, StackItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DNS_EXTENSION } from '@ovn-ui/shared';
import { indexBy, routerInterfaces, useExtensions, useNetwork, usePorts, useRouters, useSubnets } from '../../app/data';
import { networkType } from '../../app/describe';
import { Mono, Muted, NameLink, Tag, UpDown, UsageBar, YesNo } from '../../components/Bits';
import { DetailsPage, Fields } from '../../components/Details';
import { ResourceList } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { portColumns, portSearchText } from '../ports/portColumns';
import { usePortContext } from '../ports/usePortContext';
import { SubnetDialog } from '../subnets/SubnetDialog';
import { RemoveSubnetDialog, subnetUsage } from '../subnets/Subnets';
import { NetworkDialog } from './NetworkDialog';
import { routerStatus } from '../routers/routerCtx';
import { NetworkTopology } from '../topology/ScopedTopology';
import { RemoveNetworkDialog } from './Networks';

export function NetworkDetails() {
  const { t } = useT();
  const { id } = useParams();
  const navigate = useNavigate();
  const network = useNetwork(id);
  const subnets = useSubnets();
  const ports = usePorts();
  const routers = useRouters();
  const ctx = usePortContext();
  const [dialog, setDialog] = useState<'edit' | 'remove' | 'new-subnet' | 'edit-subnet' | 'remove-subnet' | null>(null);

  const n = network.data;
  const subnet = subnets.data?.find((s) => s.network_id === id);
  const netPorts = (ports.data ?? []).filter((p) => p.network_id === id);
  const routerById = indexBy(routers.data);
  const attached = routerInterfaces(ports.data).filter((i) => i.networkId === id);
  const gatewayOf = (routers.data ?? []).filter((r) => r.external_gateway_info?.network_id === id);
  const title = n?.name ?? id;
  const extensions = useExtensions();
  const dnsAvailable = !!extensions.data?.some((e) => e.alias === DNS_EXTENSION);

  const generalTab = n && (
    <Fields
      items={[
        [t('common.name'), n.name],
        [t('common.id'), <Mono key="id">{n.id}</Mono>],
        [t('common.status'), <span key="st"><UpDown up={n.status === 'ACTIVE'} label={n.status} /> {n.status}</span>],
        [t('net.type'), networkType(n, t)],
        [t('net.physicalNetwork'), n['provider:physical_network'] ?? <Muted>—</Muted>],
        [t('net.vlanId'), n['provider:segmentation_id'] ?? <Muted>—</Muted>],
        [t('net.mtu'), n.mtu],
        [t('net.portSecurity'), <YesNo key="ps" value={n.port_security_enabled} />],
        [t('net.metadata'), <YesNo key="md" value={n.ovn_metadata_enabled} />],
        ...(dnsAvailable ? ([[t('net.dnsDomain'), n.dns_domain ? <Mono key="dns">{n.dns_domain}</Mono> : <Muted>{t('net.dnsOff')}</Muted>]] as [string, ReactNode][]) : []),
        [t('net.subnet'), subnet ? <NameLink to={`/subnets/${subnet.id}`}>{`${subnet.name || subnet.id} (${subnet.cidr})`}</NameLink> : <Muted>{t('net.noSubnet')}</Muted>],
      ]}
    />
  );

  const subnetTab = subnet ? (
    <Stack hasGutter>
      <StackItem>
        <Button variant="secondary" onClick={() => setDialog('edit-subnet')} data-testid="subnet-edit">
          {t('common.edit')}
        </Button>{' '}
        <Button variant="secondary" onClick={() => setDialog('remove-subnet')} data-testid="subnet-remove">
          {t('common.remove')}
        </Button>
      </StackItem>
      <StackItem>
        <Fields
          items={[
            [t('common.name'), subnet.name ? <NameLink to={`/subnets/${subnet.id}`}>{subnet.name}</NameLink> : <Muted>—</Muted>],
            [t('sub.cidr'), <Mono key="c">{subnet.cidr}</Mono>],
            [t('sub.ipVersion'), `IPv${subnet.ip_version}${subnet.ipv6_address_mode ? ` · ${subnet.ipv6_address_mode}` : ''}`],
            [t('sub.gateway'), subnet.gateway_ip ? <Mono key="g">{subnet.gateway_ip}</Mono> : <Muted>{t('common.none')}</Muted>],
            [t('sub.dns'), subnet.dns_nameservers.length ? <Mono key="d">{subnet.dns_nameservers.join(', ')}</Mono> : <Muted>—</Muted>],
            [t('sub.pool'), subnet.allocation_pools[0] ? <Mono key="p">{`${subnet.allocation_pools[0].start} – ${subnet.allocation_pools[0].end}`}</Mono> : <Muted>—</Muted>],
            [t('sub.usage'), <UsageBar key="u" {...subnetUsage(subnet, ports.data)} />],
          ]}
        />
      </StackItem>
      <StackItem>
        <Alert variant="info" isInline isPlain title={t('net.oneSubnet')} />
      </StackItem>
    </Stack>
  ) : (
    <EmptyState variant="sm" data-testid="no-subnet">
      <EmptyStateHeader titleText={t('net.noSubnet')} headingLevel="h3" />
      <EmptyStateBody>{t('net.oneSubnet')}</EmptyStateBody>
      <EmptyStateFooter>
        <EmptyStateActions>
          <Button variant="primary" onClick={() => setDialog('new-subnet')} data-testid="subnet-new">
            {t('sub.newTitle')}
          </Button>
        </EmptyStateActions>
      </EmptyStateFooter>
    </EmptyState>
  );

  const routersTab = (
    <Stack hasGutter>
      {attached.length === 0 && gatewayOf.length === 0 ? (
        <StackItem>
          <Alert variant="info" isInline isPlain title={t('net.notConnected')} />
        </StackItem>
      ) : (
        <StackItem>
          <div className="ovn-table-wrap">
            <Table variant="compact" className="ovn-table" aria-label="routers" data-testid="network-routers">
              <Thead>
                <Tr>
                  <Th width={10} />
                  <Th>{t('common.name')}</Th>
                  <Th>{t('net.type')}</Th>
                  <Th>{t('net.routerInterface')}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {attached.map((i) => {
                  const r = routerById.get(i.routerId);
                  return (
                    <Tr key={i.port.id}>
                      <Td>
                        <UpDown up={r?.admin_state_up} label={r ? routerStatus(r) : undefined} />
                      </Td>
                      <Td>
                        <NameLink to={`/routers/${i.routerId}`}>{r?.name || i.routerId.slice(0, 8)}</NameLink>
                      </Td>
                      <Td>
                        <Tag color="blue">{t('net.viaInterface')}</Tag>
                      </Td>
                      <Td>
                        <Mono>{i.ip}</Mono>
                      </Td>
                    </Tr>
                  );
                })}
                {gatewayOf.map((r) => (
                  <Tr key={`gw-${r.id}`}>
                    <Td>
                      <UpDown up={r.admin_state_up} label={routerStatus(r)} />
                    </Td>
                    <Td>
                      <NameLink to={`/routers/${r.id}`}>{r.name || r.id.slice(0, 8)}</NameLink>
                    </Td>
                    <Td>
                      <Tag color="cyan">{t('net.external')}</Tag>
                    </Td>
                    <Td>
                      <Mono>{r.external_gateway_info?.external_fixed_ips[0]?.ip_address}</Mono>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </div>
        </StackItem>
      )}
    </Stack>
  );

  return (
    <>
      <DetailsPage
        basePath={`/networks/${id}`}
        title={title}
        crumbs={[{ label: t('nav.networks'), to: '/networks' }, { label: String(title) }]}
        isLoading={network.isLoading}
        error={network.error && !(network.error as { status?: number }).status ? network.error : undefined}
        notFound={!n}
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
          n
            ? [
                { key: 'general', title: t('common.general'), content: generalTab },
                { key: 'subnet', title: t('net.tabSubnet'), content: subnetTab },
                {
                  key: 'ports',
                  title: `${t('net.tabPorts')} (${netPorts.length})`,
                  content: (
                    <ResourceList
                      id="network-ports"
                      compact
                      rows={netPorts}
                      rowId={(p) => p.id}
                      columns={portColumns(ctx, t, ['status', 'name', 'owner', 'ip', 'mac', 'fip', 'sg'])}
                      searchText={(p) => portSearchText(p, ctx, t)}
                      emptyTitle={t('port.empty')}
                      defaultSort={{ key: 'ip', dir: 'asc' }}
                    />
                  ),
                },
                { key: 'routers', title: t('net.tabRouters'), content: routersTab },
                { key: 'topology', title: t('nav.topology'), content: <NetworkTopology networkId={n.id} /> },
              ]
            : []
        }
      />
      {n && dialog === 'edit' && <NetworkDialog network={n} onClose={() => setDialog(null)} />}
      {n && dialog === 'remove' && <RemoveNetworkDialog network={n} ports={ports.data} onClose={() => setDialog(null)} onDone={() => navigate('/networks')} />}
      {n && dialog === 'new-subnet' && <SubnetDialog network={n} onClose={() => setDialog(null)} />}
      {subnet && dialog === 'edit-subnet' && <SubnetDialog subnet={subnet} network={n} onClose={() => setDialog(null)} />}
      {subnet && dialog === 'remove-subnet' && <RemoveSubnetDialog subnet={subnet} onClose={() => setDialog(null)} />}
    </>
  );
}

import { Button, PageSection } from '@patternfly/react-core';
import { useMemo, useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import type { Network, Port } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { indexBy, isServicePort, keys, routerInterfaces, useApiMutation, useNetworks, usePorts, useRouters, useSubnets } from '../../app/data';
import { isPhysical, networkType } from '../../app/describe';
import { Mono, Muted, NameLink, Tag, UpDown, YesNo } from '../../components/Bits';
import { ConfirmRemove } from '../../components/Dialogs';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { NetworkDetails } from './NetworkDetails';
import { NetworkDialog } from './NetworkDialog';

export function NetworksSection() {
  return (
    <Routes>
      <Route index element={<NetworksList />} />
      <Route path=":id/:tab?" element={<NetworkDetails />} />
    </Routes>
  );
}

export function useRemoveNetwork(onDone?: () => void) {
  const { t } = useT();
  const api = useApi();
  return useApiMutation(
    async (n: Network) => {
      await api.network.DELETE('/networks/{network_id}', { params: { path: { network_id: n.id } } });
      onDone?.();
    },
    { invalidate: [keys.networks, keys.subnets, keys.ports], success: (n) => t('common.removed', { kind: t('kind.network'), name: n.name }) },
  );
}

/** Ports that block deleting a network (the provider refuses with 409). */
export function networkPorts(ports: Port[] | undefined, networkId: string): Port[] {
  // the localnet port of a physical network does not block the removal
  return (ports ?? []).filter((p) => p.network_id === networkId && p.name !== 'localnet_port');
}

export function RemoveNetworkDialog({ network, ports, onClose, onDone }: { network: Network; ports: Port[] | undefined; onClose: () => void; onDone?: () => void }) {
  const { t } = useT();
  const remove = useRemoveNetwork(onDone);
  const blocking = networkPorts(ports, network.id);
  return (
    <ConfirmRemove
      id="remove-network"
      title={t('net.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(network)}
      items={[network.name]}
      blocked={blocking.length ? t('net.hasPorts', { n: blocking.length }) : undefined}
      warning={t('net.subnetRemovedWith')}
    />
  );
}

function NetworksList() {
  const { t } = useT();
  const navigate = useNavigate();
  const networks = useNetworks();
  const subnets = useSubnets();
  const ports = usePorts();
  const routers = useRouters();
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'edit' | 'remove'; network: Network } | null>(null);

  const ctx = useMemo(() => {
    const subnetByNet = new Map((subnets.data ?? []).map((s) => [s.network_id, s]));
    const vmPorts = new Map<string, number>();
    for (const p of ports.data ?? []) if (!isServicePort(p)) vmPorts.set(p.network_id, (vmPorts.get(p.network_id) ?? 0) + 1);
    const routerById = indexBy(routers.data);
    const routersByNet = new Map<string, string[]>();
    for (const i of routerInterfaces(ports.data)) {
      const name = routerById.get(i.routerId)?.name ?? i.routerId.slice(0, 8);
      routersByNet.set(i.networkId, [...(routersByNet.get(i.networkId) ?? []), name]);
    }
    const external = new Set((routers.data ?? []).map((r) => r.external_gateway_info?.network_id).filter(Boolean) as string[]);
    return { subnetByNet, vmPorts, routersByNet, external };
  }, [subnets.data, ports.data, routers.data]);

  const columns: Column<Network>[] = [
    { key: 'status', title: '', render: (n) => <UpDown up={n.status === 'ACTIVE'} label={n.status} /> },
    {
      key: 'name',
      title: t('common.name'),
      render: (n) => (
        <NameLink to={`/networks/${n.id}`} testId={`link-${n.name}`}>
          {n.name}
        </NameLink>
      ),
      sort: (n) => n.name,
      nowrap: true,
    },
    {
      key: 'subnet',
      title: t('net.subnet'),
      render: (n) => {
        const s = ctx.subnetByNet.get(n.id);
        return s ? <Mono>{s.cidr}</Mono> : <Muted>{t('net.noSubnet')}</Muted>;
      },
      sort: (n) => ctx.subnetByNet.get(n.id)?.cidr,
    },
    {
      key: 'type',
      title: t('net.type'),
      render: (n) => (
        <>
          {networkType(n, t)}
          {ctx.external.has(n.id) && (
            <>
              {' '}
              <Tag color="blue">{t('net.external')}</Tag>
            </>
          )}
        </>
      ),
      sort: (n) => (isPhysical(n) ? 1 : 0),
    },
    { key: 'mtu', title: t('net.mtu'), render: (n) => n.mtu, sort: (n) => n.mtu },
    { key: 'ps', title: t('net.portSecurity'), render: (n) => <YesNo value={n.port_security_enabled} /> },
    { key: 'ports', title: t('net.vmPorts'), render: (n) => ctx.vmPorts.get(n.id) ?? 0, sort: (n) => ctx.vmPorts.get(n.id) ?? 0 },
    { key: 'routers', title: t('net.routers'), render: (n) => ctx.routersByNet.get(n.id)?.join(', ') ?? <Muted>—</Muted> },
  ];

  return (
    <>
      <PageHeader title={t('nav.networks')} crumbs={[{ label: t('nav.networks') }]} />
      <PageSection>
        <ResourceList
          id="networks"
          rows={networks.data}
          rowId={(n) => n.id}
          columns={columns}
          isLoading={networks.isLoading}
          error={networks.error}
          onRetry={() => networks.refetch()}
          onRefresh={() => {
            networks.refetch();
            subnets.refetch();
            ports.refetch();
            routers.refetch();
          }}
          searchText={(n) => `${n.name} ${n.id} ${ctx.subnetByNet.get(n.id)?.cidr ?? ''} ${n['provider:physical_network'] ?? ''}`}
          emptyTitle={t('net.empty')}
          emptyBody={t('net.emptyBody')}
          defaultSort={{ key: 'name', dir: 'asc' }}
          actions={(sel) => (
            <>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'new' })} data-testid="action-new">
                {t('common.new')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', network: sel })} data-testid="action-edit">
                {t('common.edit')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'remove', network: sel })} data-testid="action-remove">
                {t('common.remove')}
              </Button>
            </>
          )}
        />
      </PageSection>
      {dialog?.kind === 'new' && <NetworkDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <NetworkDialog network={dialog.network} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && (
        <RemoveNetworkDialog network={dialog.network} ports={ports.data} onClose={() => setDialog(null)} onDone={() => navigate('/networks')} />
      )}
    </>
  );
}

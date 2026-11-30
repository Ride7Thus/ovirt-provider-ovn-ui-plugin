import { Button, PageSection } from '@patternfly/react-core';
import { useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import type { FloatingIp } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { useApiMutation, useFloatingIps } from '../../app/data';
import { Mono, Muted, NameLink, UpDown, VmName } from '../../components/Bits';
import { ConfirmRemove } from '../../components/Dialogs';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { AllocateDialog, AssociateDialog, EditFipDialog, FIP_INVALIDATE } from './FipDialogs';
import { useFipCandidates } from './fipCtx';
import { FloatingIpDetails } from './FloatingIpDetails';

export function FloatingIpsSection() {
  return (
    <Routes>
      <Route index element={<FloatingIpsList />} />
      <Route path=":id/:tab?" element={<FloatingIpDetails />} />
    </Routes>
  );
}

export type FipDialog = { kind: 'allocate' } | { kind: 'associate' | 'disassociate' | 'release' | 'edit'; fip: FloatingIp } | null;

/** The dialogs shared by the list and the details page. */
export function FipDialogs({ dialog, onClose, onReleased }: { dialog: FipDialog; onClose: () => void; onReleased?: () => void }) {
  const { t } = useT();
  const api = useApi();
  const c = useFipCandidates();
  const disassociate = useApiMutation(
    async (f: FloatingIp) => (await api.network.PUT('/floatingips/{floatingip_id}', { params: { path: { floatingip_id: f.id } }, body: { floatingip: { port_id: null } } })).data!.floatingip,
    { invalidate: FIP_INVALIDATE, success: (f) => t('fip.disassociated', { ip: f.floating_ip_address }) },
  );
  const release = useApiMutation(
    async (f: FloatingIp) => {
      await api.network.DELETE('/floatingips/{floatingip_id}', { params: { path: { floatingip_id: f.id } } });
      onReleased?.();
    },
    { invalidate: FIP_INVALIDATE, success: (f) => t('fip.released', { ip: f.floating_ip_address }) },
  );
  if (!dialog) return null;
  if (dialog.kind === 'allocate') return <AllocateDialog onClose={onClose} />;
  const f = dialog.fip;
  if (dialog.kind === 'associate') return <AssociateDialog fip={f} onClose={onClose} />;
  if (dialog.kind === 'edit') return <EditFipDialog fip={f} onClose={onClose} />;
  if (dialog.kind === 'disassociate')
    return (
      <ConfirmRemove
        id="fip-disassociate"
        title={t('fip.disassociateTitle')}
        isOpen
        onClose={onClose}
        onConfirm={() => disassociate.mutateAsync(f)}
        items={[t('fip.disassociateConfirm', { ip: f.floating_ip_address, target: c.target(f) })]}
      />
    );
  return (
    <ConfirmRemove
      id="fip-release"
      title={t('fip.releaseTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => release.mutateAsync(f)}
      items={[f.floating_ip_address]}
      warning={f.port_id ? t('fip.releaseAssociated', { ip: f.floating_ip_address, target: c.target(f) }) : undefined}
    />
  );
}

export function useFipColumns(): Column<FloatingIp>[] {
  const { t } = useT();
  const c = useFipCandidates();
  const r = c.routerInfo;
  return [
    { key: 'status', title: '', render: (f) => <UpDown up={f.status === 'ACTIVE'} label={f.status} />, sort: (f) => f.status },
    {
      key: 'address',
      title: t('fip.address'),
      render: (f) => (
        <NameLink to={`/floating-ips/${f.id}`} testId={`link-${f.floating_ip_address}`}>
          <Mono>{f.floating_ip_address}</Mono>
        </NameLink>
      ),
      sort: (f) => f.floating_ip_address,
      nowrap: true,
    },
    {
      key: 'network',
      title: t('fip.network'),
      render: (f) => <NameLink to={`/networks/${f.floating_network_id}`}>{r.nets.get(f.floating_network_id)?.name ?? f.floating_network_id.slice(0, 8)}</NameLink>,
      sort: (f) => r.nets.get(f.floating_network_id)?.name,
    },
    {
      key: 'target',
      title: t('fip.target'),
      render: (f) =>
        f.port_id && f.port_details.device_owner === 'Octavia' ? (
          <NameLink to={`/load-balancers/${(f.port_details.device_id ?? '').replace(/^lb-/, '')}`}>{c.target(f).replace(/ \(.*\)$/, '')}</NameLink>
        ) : f.port_id ? (
          <span style={{ whiteSpace: 'nowrap' }}>
            <VmName vm={c.vms.byId.get(f.port_details.device_id ?? '')} id={f.port_details.device_id} /> <NameLink to={`/ports/${f.port_id}`}>{f.port_details.name || f.port_id.slice(0, 8)}</NameLink>
          </span>
        ) : (
          <Muted>{t('fip.noTarget')}</Muted>
        ),
      sort: (f) => c.target(f),
    },
    { key: 'fixed', title: t('fip.fixedIp'), render: (f) => (f.fixed_ip_address ? <Mono>{f.fixed_ip_address}</Mono> : <Muted>—</Muted>), sort: (f) => f.fixed_ip_address ?? '' },
    {
      key: 'router',
      title: t('fip.router'),
      render: (f) => (f.router_id ? <NameLink to={`/routers/${f.router_id}`}>{r.routers.data?.find((x) => x.id === f.router_id)?.name ?? f.router_id.slice(0, 8)}</NameLink> : <Muted>—</Muted>),
    },
    { key: 'description', title: t('fip.description'), render: (f) => f.description || <Muted>—</Muted>, sort: (f) => f.description },
  ];
}

function FloatingIpsList() {
  const { t } = useT();
  const navigate = useNavigate();
  const fips = useFloatingIps();
  const c = useFipCandidates();
  const columns = useFipColumns();
  const [dialog, setDialog] = useState<FipDialog>(null);

  return (
    <>
      <PageHeader title={t('nav.floatingIps')} crumbs={[{ label: t('nav.floatingIps') }]} />
      <PageSection>
        <ResourceList
          id="floating-ips"
          rows={fips.data}
          rowId={(f) => f.id}
          columns={columns}
          isLoading={fips.isLoading}
          error={fips.error}
          onRetry={() => fips.refetch()}
          onRefresh={() => fips.refetch()}
          searchText={(f) => `${f.floating_ip_address} ${f.fixed_ip_address ?? ''} ${f.description} ${c.target(f)}`}
          emptyTitle={t('fip.empty')}
          emptyBody={t('fip.emptyBody')}
          defaultSort={{ key: 'address', dir: 'asc' }}
          actions={(sel) => (
            <>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'allocate' })} data-testid="action-allocate">
                {t('fip.allocate')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'associate', fip: sel })} data-testid="action-associate">
                {t('fip.associate')}
              </Button>
              <Button variant="secondary" isDisabled={!sel?.port_id} onClick={() => sel && setDialog({ kind: 'disassociate', fip: sel })} data-testid="action-disassociate">
                {t('fip.disassociate')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', fip: sel })} data-testid="action-edit">
                {t('common.edit')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'release', fip: sel })} data-testid="action-release">
                {t('fip.release')}
              </Button>
            </>
          )}
        />
      </PageSection>
      <FipDialogs dialog={dialog} onClose={() => setDialog(null)} onReleased={() => navigate('/floating-ips')} />
    </>
  );
}

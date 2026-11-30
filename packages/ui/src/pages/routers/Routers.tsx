import { Button, PageSection } from '@patternfly/react-core';
import { useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import type { Router } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { useApiMutation } from '../../app/data';
import { Mono, Muted, NameLink, Tag, UpDown, YesNo } from '../../components/Bits';
import { ConfirmRemove } from '../../components/Dialogs';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { RouterDetails } from './RouterDetails';
import { RouterDialog, ROUTER_INVALIDATE } from './RouterDialog';
import { routerStatus, useRouterInfo, type RouterInfo } from './routerCtx';

export function RoutersSection() {
  return (
    <Routes>
      <Route index element={<RoutersList />} />
      <Route path=":id/:tab?" element={<RouterDetails />} />
    </Routes>
  );
}

export function RemoveRouterDialog({ router, info, onClose, onDone }: { router: Router; info?: RouterInfo; onClose: () => void; onDone?: () => void }) {
  const { t } = useT();
  const api = useApi();
  const remove = useApiMutation(
    async (r: Router) => {
      await api.network.DELETE('/routers/{router_id}', { params: { path: { router_id: r.id } } });
      onDone?.();
    },
    { invalidate: ROUTER_INVALIDATE, success: (r) => t('common.removed', { kind: t('kind.router'), name: r.name }) },
  );
  const ifs = info?.interfaces.length ?? 0;
  const fips = info?.fips.length ?? 0;
  return (
    <ConfirmRemove
      id="remove-router"
      title={t('rt.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(router)}
      items={[router.name || router.id]}
      blocked={ifs ? t('rt.hasInterfaces', { n: ifs }) : fips ? t('rt.hasFips', { n: fips }) : undefined}
      warning={router.external_gateway_info ? t('rt.gatewayRemovedWith') : undefined}
    />
  );
}

export function GatewayCell({ router, info }: { router: Router; info?: RouterInfo }) {
  const { t } = useT();
  const gw = router.external_gateway_info;
  if (!gw) return <Muted>{t('rt.gatewayNone')}</Muted>;
  return (
    <span style={{ whiteSpace: 'nowrap' }}>
      <NameLink to={`/networks/${gw.network_id}`}>{info?.gatewayNetwork?.name ?? gw.network_id.slice(0, 8)}</NameLink> <Mono>{gw.external_fixed_ips[0]?.ip_address}</Mono>
    </span>
  );
}

function RoutersList() {
  const { t } = useT();
  const navigate = useNavigate();
  const ctx = useRouterInfo();
  const { routers } = ctx;
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'edit' | 'remove'; router: Router } | null>(null);
  const info = (r: Router) => ctx.byRouter.get(r.id);
  const staticRoutes = (r: Router) => r.routes.length;

  const columns: Column<Router>[] = [
    { key: 'status', title: '', render: (r) => <UpDown up={r.admin_state_up} label={routerStatus(r)} />, sort: (r) => routerStatus(r) },
    {
      key: 'name',
      title: t('common.name'),
      render: (r) => (
        <NameLink to={`/routers/${r.id}`} testId={`link-${r.name}`}>
          {r.name || <Mono>{r.id.slice(0, 8)}</Mono>}
        </NameLink>
      ),
      sort: (r) => r.name,
      nowrap: true,
    },
    { key: 'gw', title: t('rt.gateway'), render: (r) => <GatewayCell router={r} info={info(r)} />, sort: (r) => info(r)?.gatewayNetwork?.name ?? '' },
    { key: 'snat', title: t('rt.snat'), render: (r) => (r.external_gateway_info ? <YesNo value={r.external_gateway_info.enable_snat} /> : <Muted>—</Muted>) },
    {
      key: 'ifs',
      title: t('rt.interfaces'),
      render: (r) => {
        const ifs = info(r)?.interfaces ?? [];
        return ifs.length ? (
          <span>
            {ifs.map((i) => (
              <Tag key={i.port.id} color="blue">{`${i.network?.name ?? '?'} ${i.ip ?? ''}`}</Tag>
            ))}
          </span>
        ) : (
          <Muted>—</Muted>
        );
      },
      sort: (r) => info(r)?.interfaces.length ?? 0,
    },
    { key: 'routes', title: t('rt.routes'), render: (r) => staticRoutes(r) || <Muted>—</Muted>, sort: (r) => staticRoutes(r) },
    { key: 'fips', title: t('rt.floatingIps'), render: (r) => info(r)?.fips.length || <Muted>—</Muted>, sort: (r) => info(r)?.fips.length ?? 0 },
  ];

  return (
    <>
      <PageHeader title={t('nav.routers')} crumbs={[{ label: t('nav.routers') }]} />
      <PageSection>
        <ResourceList
          id="routers"
          rows={routers.data}
          rowId={(r) => r.id}
          columns={columns}
          isLoading={routers.isLoading}
          error={routers.error}
          onRetry={() => routers.refetch()}
          onRefresh={() => {
            routers.refetch();
            ctx.ports.refetch();
            ctx.fips.refetch();
          }}
          searchText={(r) => `${r.name} ${r.id} ${r.external_gateway_info?.external_fixed_ips[0]?.ip_address ?? ''} ${(info(r)?.interfaces ?? []).map((i) => `${i.ip} ${i.network?.name}`).join(' ')}`}
          emptyTitle={t('rt.empty')}
          emptyBody={t('rt.emptyBody')}
          defaultSort={{ key: 'name', dir: 'asc' }}
          actions={(sel) => (
            <>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'new' })} data-testid="action-new">
                {t('common.new')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', router: sel })} data-testid="action-edit">
                {t('common.edit')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'remove', router: sel })} data-testid="action-remove">
                {t('common.remove')}
              </Button>
            </>
          )}
        />
      </PageSection>
      {dialog?.kind === 'new' && <RouterDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <RouterDialog router={dialog.router} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && (
        <RemoveRouterDialog router={dialog.router} info={info(dialog.router)} onClose={() => setDialog(null)} onDone={() => navigate('/routers')} />
      )}
    </>
  );
}

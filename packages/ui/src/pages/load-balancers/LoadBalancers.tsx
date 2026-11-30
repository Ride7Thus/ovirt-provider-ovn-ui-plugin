import { Button, PageSection, ToggleGroup, ToggleGroupItem, ToolbarItem } from '@patternfly/react-core';
import { useState } from 'react';
import { Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import type { HealthMonitor, Listener, LoadBalancer, Pool } from '@ovn-ui/shared';
import { Mono, Muted, NameLink, Tag } from '../../components/Bits';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { CreateLbWizard } from './CreateLbWizard';
import { LbEditDialog, RemoveLbDialog } from './LbDialogs';
import { useLbCtx, type LbCtx } from './lbCtx';
import { LoadBalancerDetails } from './LoadBalancerDetails';
import { OpStatus } from './StatusBadge';

export function LoadBalancersSection() {
  return (
    <Routes>
      <Route index element={<LoadBalancersList />} />
      <Route path=":id/:tab?" element={<LoadBalancerDetails />} />
    </Routes>
  );
}

type View = 'lbs' | 'listeners' | 'pools' | 'hms';

function lbName(ctx: LbCtx, id: string | undefined) {
  const lb = ctx.lbs.data?.find((x) => x.id === id);
  return lb ? <NameLink to={`/load-balancers/${lb.id}`}>{lb.name || lb.id.slice(0, 8)}</NameLink> : <Muted>—</Muted>;
}

function LoadBalancersList() {
  const { t } = useT();
  const navigate = useNavigate();
  const ctx = useLbCtx();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'lbs';
  const setView = (v: View) => setParams(v === 'lbs' ? {} : { view: v });
  const [dialog, setDialog] = useState<{ kind: 'create' } | { kind: 'edit' | 'remove'; lb: LoadBalancer } | null>(null);

  const viewToggle = (
    <ToolbarItem>
      <ToggleGroup aria-label="view" data-testid="lb-view">
        {(
          [
            ['lbs', 'lb.viewLbs'],
            ['listeners', 'lb.viewListeners'],
            ['pools', 'lb.viewPools'],
            ['hms', 'lb.viewHms'],
          ] as const
        ).map(([k, label]) => (
          <ToggleGroupItem key={k} text={t(label)} buttonId={`view-${k}`} isSelected={view === k} onChange={() => setView(k)} />
        ))}
      </ToggleGroup>
    </ToolbarItem>
  );

  const listenerSummary = (lb: LoadBalancer) =>
    (ctx.children.get(lb.id)?.listeners ?? [])
      .sort((a, b) => a.protocol_port - b.protocol_port)
      .map((l) => (
        <Tag key={l.id} color="purple">
          {`${l.protocol}:${l.protocol_port}`}
        </Tag>
      ));
  const memberCount = (lb: LoadBalancer) => (ctx.children.get(lb.id)?.pools ?? []).reduce((n, p) => n + (p.members as unknown[]).length, 0);

  const lbColumns: Column<LoadBalancer>[] = [
    { key: 'status', title: t('lb.operating'), render: (lb) => <OpStatus status={lb.operating_status} />, sort: (lb) => lb.operating_status, nowrap: true },
    {
      key: 'name',
      title: t('common.name'),
      render: (lb) => (
        <NameLink to={`/load-balancers/${lb.id}`} testId={`link-${lb.name}`}>
          {lb.name || <Mono>{lb.id.slice(0, 8)}</Mono>}
        </NameLink>
      ),
      sort: (lb) => lb.name,
      nowrap: true,
    },
    {
      key: 'vip',
      title: t('lb.vip'),
      render: (lb) => (
        <span style={{ whiteSpace: 'nowrap' }}>
          <Mono>{lb.vip_address}</Mono>
          {ctx.fipsOnVip(lb).map((f) => (
            <span key={f.id}>
              {' '}
              <Tag color="cyan">{f.floating_ip_address}</Tag>
            </span>
          ))}
        </span>
      ),
      sort: (lb) => lb.vip_address,
    },
    {
      key: 'subnet',
      title: t('lb.vipSubnet'),
      render: (lb) => {
        const s = ctx.subnetMap.get(lb.vip_subnet_id);
        return s ? <NameLink to={`/subnets/${s.id}`}>{`${s.name || ''} (${s.cidr})`}</NameLink> : <Muted>—</Muted>;
      },
    },
    { key: 'listeners', title: t('lb.listeners'), render: (lb) => listenerSummary(lb) },
    { key: 'members', title: t('lb.members'), render: (lb) => memberCount(lb), sort: (lb) => memberCount(lb) },
    { key: 'prov', title: t('lb.provisioning'), render: (lb) => lb.provisioning_status },
    { key: 'description', title: t('sg.description'), render: (lb) => lb.description || <Muted>—</Muted> },
  ];

  const listenerColumns: Column<Listener>[] = [
    { key: 'status', title: t('lb.operating'), render: (l) => <OpStatus status={l.operating_status} />, sort: (l) => l.operating_status, nowrap: true },
    { key: 'name', title: t('common.name'), render: (l) => l.name || <Mono>{l.id.slice(0, 8)}</Mono>, sort: (l) => l.name },
    { key: 'proto', title: t('lb.protocol'), render: (l) => <Tag color="purple">{`${l.protocol}:${l.protocol_port}`}</Tag>, sort: (l) => `${l.protocol}${String(l.protocol_port).padStart(5, '0')}` },
    { key: 'lb', title: t('lb.loadBalancer'), render: (l) => lbName(ctx, (l.loadbalancers as { id: string }[])[0]?.id) },
    { key: 'pool', title: t('lb.defaultPool'), render: (l) => (l.default_pool_id ? ctx.pools.data?.find((p) => p.id === l.default_pool_id)?.name || l.default_pool_id.slice(0, 8) : <Muted>{t('common.none')}</Muted>) },
  ];
  const poolColumns: Column<Pool>[] = [
    { key: 'status', title: t('lb.operating'), render: (p) => <OpStatus status={p.operating_status} />, sort: (p) => p.operating_status, nowrap: true },
    { key: 'name', title: t('common.name'), render: (p) => p.name || <Mono>{p.id.slice(0, 8)}</Mono>, sort: (p) => p.name },
    { key: 'proto', title: t('lb.protocol'), render: (p) => p.protocol, sort: (p) => p.protocol },
    { key: 'lb', title: t('lb.loadBalancer'), render: (p) => lbName(ctx, (p.loadbalancers as { id: string }[])[0]?.id) },
    { key: 'members', title: t('lb.members'), render: (p) => (p.members as unknown[]).length, sort: (p) => (p.members as unknown[]).length },
    { key: 'hm', title: t('kind.hm'), render: (p) => (p.healthmonitor_id ? ctx.hms.data?.find((h) => h.id === p.healthmonitor_id)?.type : <Muted>—</Muted>) },
  ];
  const hmColumns: Column<HealthMonitor>[] = [
    { key: 'status', title: t('lb.operating'), render: (h) => <OpStatus status={h.operating_status} />, sort: (h) => h.operating_status, nowrap: true },
    { key: 'name', title: t('common.name'), render: (h) => h.name || <Mono>{h.id.slice(0, 8)}</Mono>, sort: (h) => h.name },
    { key: 'type', title: t('lb.hmType'), render: (h) => h.type, sort: (h) => h.type },
    { key: 'pool', title: t('lb.pool'), render: (h) => ctx.pools.data?.find((p) => p.id === (h.pools as { id: string }[])[0]?.id)?.name || '—' },
    { key: 'lb', title: t('lb.loadBalancer'), render: (h) => lbName(ctx, ctx.poolLb.get((h.pools as { id: string }[])[0]?.id ?? '')) },
    { key: 'timing', title: `${t('lb.hmDelay')} / ${t('lb.hmTimeout')}`, render: (h) => `${h.delay} / ${h.timeout}` },
    { key: 'retries', title: `${t('lb.hmRetries')} / ${t('lb.hmRetriesDown')}`, render: (h) => `${h.max_retries} / ${h.max_retries_down}` },
  ];

  const refresh = () => {
    ctx.lbs.refetch();
    ctx.listeners.refetch();
    ctx.pools.refetch();
    ctx.hms.refetch();
  };

  return (
    <>
      <PageHeader title={t('nav.loadBalancers')} crumbs={[{ label: t('nav.loadBalancers') }]} />
      <PageSection>
        {view === 'lbs' && (
          <ResourceList
            id="load-balancers"
            rows={ctx.lbs.data}
            rowId={(lb) => lb.id}
            columns={lbColumns}
            isLoading={ctx.lbs.isLoading}
            error={ctx.lbs.error}
            onRetry={() => ctx.lbs.refetch()}
            onRefresh={refresh}
            searchText={(lb) => `${lb.name} ${lb.id} ${lb.vip_address} ${lb.description} ${lb.operating_status}`}
            emptyTitle={t('lb.empty')}
            emptyBody={t('lb.emptyBody')}
            defaultSort={{ key: 'name', dir: 'asc' }}
            filters={viewToggle}
            actions={(sel) => (
              <>
                <Button variant="secondary" onClick={() => setDialog({ kind: 'create' })} data-testid="action-new">
                  {t('common.new')}
                </Button>
                <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', lb: sel })} data-testid="action-edit">
                  {t('common.edit')}
                </Button>
                <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'remove', lb: sel })} data-testid="action-remove">
                  {t('common.remove')}
                </Button>
              </>
            )}
          />
        )}
        {view === 'listeners' && (
          <ResourceList id="lb-listeners" rows={ctx.listeners.data} rowId={(l) => l.id} columns={listenerColumns} isLoading={ctx.listeners.isLoading} error={ctx.listeners.error} onRefresh={refresh} searchText={(l) => `${l.name} ${l.protocol} ${l.protocol_port}`} emptyTitle={t('lb.noListeners')} filters={viewToggle} />
        )}
        {view === 'pools' && (
          <ResourceList id="lb-pools" rows={ctx.pools.data} rowId={(p) => p.id} columns={poolColumns} isLoading={ctx.pools.isLoading} error={ctx.pools.error} onRefresh={refresh} searchText={(p) => `${p.name} ${p.protocol}`} emptyTitle={t('lb.noPools')} filters={viewToggle} />
        )}
        {view === 'hms' && (
          <ResourceList id="lb-hms" rows={ctx.hms.data} rowId={(h) => h.id} columns={hmColumns} isLoading={ctx.hms.isLoading} error={ctx.hms.error} onRefresh={refresh} searchText={(h) => `${h.name} ${h.type}`} emptyTitle={t('lb.noHms')} filters={viewToggle} />
        )}
      </PageSection>
      {dialog?.kind === 'create' && <CreateLbWizard onClose={() => setDialog(null)} onCreated={(lb) => navigate(`/load-balancers/${lb.id}`)} />}
      {dialog?.kind === 'edit' && <LbEditDialog lb={dialog.lb} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveLbDialog lb={dialog.lb} onClose={() => setDialog(null)} onDone={() => navigate('/load-balancers')} />}
    </>
  );
}

import { Alert, Button, FormSelect, FormSelectOption, Stack, StackItem, Switch, ToolbarItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { HealthMonitor, Listener, LoadBalancer, Member, Pool } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { lbKeys, useApiMutation, useDnsAvailable, useLbStatus, useLoadBalancer, useMembers } from '../../app/data';
import { Mono, Muted, NameLink, Tag, VmName, YesNo } from '../../components/Bits';
import { DetailsPage, Fields } from '../../components/Details';
import { ResourceList, type Column } from '../../components/ResourceList';
import { Loading } from '../../components/States';
import { useT } from '../../i18n';
import { DnsName } from '../ports/DnsName';
import {
  FailoverDialog,
  HmDialog,
  LbEditDialog,
  ListenerDialog,
  MemberDialog,
  PoolDialog,
  RemoveChildDialog,
  RemoveLbDialog,
  ReplaceMembersDialog,
  useRemoveChild,
  VipFipDialog,
} from './LbDialogs';
import { LB_INVALIDATE, useLbCtx } from './lbCtx';
import { OpStatus } from './StatusBadge';

type Dialog =
  | { kind: 'edit' | 'remove' | 'failover' | 'fip' | 'new-listener' | 'new-pool' | 'new-member' | 'replace-members' | 'new-hm' }
  | { kind: 'edit-listener'; id: string }
  | { kind: 'edit-pool'; id: string }
  | { kind: 'edit-member'; id: string }
  | { kind: 'edit-hm'; id: string }
  | { kind: 'remove-child'; child: 'listener' | 'pool' | 'member' | 'hm'; id: string; label: string; note?: string };

/** Fetches one LB child with its show operation before an edit dialog opens (fresh data). */
function useShow<T>(kind: 'listener' | 'pool' | 'member' | 'hm', id: string | undefined, poolId?: string) {
  const api = useApi();
  return useQuery({
    queryKey: ['lb', 'show', kind, id, poolId],
    enabled: !!id,
    gcTime: 0,
    queryFn: async (): Promise<T> => {
      if (kind === 'listener') return (await api.lb.GET('/lbaas/listeners/{listener_id}', { params: { path: { listener_id: id! } } })).data!.listener as T;
      if (kind === 'pool') return (await api.lb.GET('/lbaas/pools/{pool_id}', { params: { path: { pool_id: id! } } })).data!.pool as T;
      if (kind === 'member') return (await api.lb.GET('/lbaas/pools/{pool_id}/members/{member_id}', { params: { path: { pool_id: poolId!, member_id: id! } } })).data!.member as T;
      return (await api.lb.GET('/lbaas/healthmonitors/{healthmonitor_id}', { params: { path: { healthmonitor_id: id! } } })).data!.healthmonitor as T;
    },
  });
}

function Fresh<T>({ kind, id, poolId, children }: { kind: 'listener' | 'pool' | 'member' | 'hm'; id: string; poolId?: string; children: (x: T) => ReactNode }) {
  const q = useShow<T>(kind, id, poolId);
  return q.data ? <>{children(q.data)}</> : null;
}

function StatusTree({ lb }: { lb: LoadBalancer }) {
  const { t } = useT();
  const q = useLbStatus(lb.id);
  if (!q.data) return <Loading />;
   
  const root = q.data.statuses.loadbalancer as any;
   
  const node = (kind: string, o: any, children?: ReactNode, extra?: string) => (
    <li key={`${kind}-${o.id}`} className="ovn-tree-node">
      <span className="ovn-tree-label">
        <OpStatus status={o.operating_status} /> <Muted>{kind}</Muted> <b>{o.name || o.id.slice(0, 8)}</b> {extra && <Mono>{extra}</Mono>}
      </span>
      {children && <ul>{children}</ul>}
    </li>
  );
   
  const pool = (p: any) =>
    node(
      t('kind.pool'),
      p,
      <>
        {p.health_monitor && node(t('kind.hm'), p.health_monitor, undefined, p.health_monitor.type)}
        { }
        {(p.members ?? []).map((m: any) => node(t('kind.member'), m, undefined, `${m.address}:${m.protocol_port}`))}
      </>,
    );
   
  const attached = new Set((root.listeners ?? []).flatMap((l: any) => (l.pools ?? []).map((p: any) => p.id)));
  return (
    <div className="ovn-table-wrap" style={{ padding: 12 }} data-testid="lb-status-tree">
      <ul className="ovn-tree">
        {node(
          t('kind.lb'),
          root,
          <>
            { }
            {(root.listeners ?? []).map((l: any) => node(t('kind.listener'), l, (l.pools ?? []).map(pool)))}
            { }
            {(root.pools ?? []).filter((p: any) => !attached.has(p.id)).map(pool)}
          </>,
          lb.vip_address,
        )}
      </ul>
    </div>
  );
}

function Stats({ lb, listeners }: { lb: LoadBalancer; listeners: Listener[] }) {
  const { t } = useT();
  const api = useApi();
  const lbStats = useQuery({
    queryKey: [...lbKeys.loadbalancers, lb.id, 'stats'],
    queryFn: async () => (await api.lb.GET('/lbaas/loadbalancers/{loadbalancer_id}/stats', { params: { path: { loadbalancer_id: lb.id } } })).data!.stats,
  });
  const ls = useQueries({
    queries: listeners.map((l) => ({
      queryKey: [...lbKeys.listeners, l.id, 'stats'],
      queryFn: async () => (await api.lb.GET('/lbaas/listeners/{listener_id}/stats', { params: { path: { listener_id: l.id } } })).data!.stats,
    })),
  });
  const cols = ['bytes_in', 'bytes_out', 'active_connections', 'total_connections', 'request_errors'] as const;
  const labels = { bytes_in: 'lb.bytesIn', bytes_out: 'lb.bytesOut', active_connections: 'lb.activeConnections', total_connections: 'lb.totalConnections', request_errors: 'lb.requestErrors' } as const;
  return (
    <Stack hasGutter>
      <StackItem>
        <Alert variant="info" isInline isPlain title={t('lb.statsNote')} />
      </StackItem>
      <StackItem>
        <div className="ovn-table-wrap">
          <Table variant="compact" className="ovn-table" aria-label="stats" data-testid="lb-stats">
            <Thead>
              <Tr>
                <Th />
                {cols.map((c) => (
                  <Th key={c}>{t(labels[c])}</Th>
                ))}
              </Tr>
            </Thead>
            <Tbody>
              <Tr>
                <Td>
                  <b>{lb.name}</b>
                </Td>
                {cols.map((c) => (
                  <Td key={c}>{lbStats.data?.[c] ?? '…'}</Td>
                ))}
              </Tr>
              {listeners.map((l, i) => (
                <Tr key={l.id}>
                  <Td>
                    <Tag color="purple">{`${l.protocol}:${l.protocol_port}`}</Tag> {l.name}
                  </Td>
                  {cols.map((c) => (
                    <Td key={c}>{ls[i]?.data?.[c] ?? '…'}</Td>
                  ))}
                </Tr>
              ))}
            </Tbody>
          </Table>
        </div>
      </StackItem>
    </Stack>
  );
}

export function LoadBalancerDetails() {
  const { t } = useT();
  const api = useApi();
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useLoadBalancer(id);
  const ctx = useLbCtx();
  const dnsAvailable = useDnsAvailable();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [poolSel, setPoolSel] = useState<string>('');
  const lb = q.data;
  const c = lb ? ctx.children.get(lb.id) : undefined;
  const listeners = [...(c?.listeners ?? [])].sort((a, b) => a.protocol_port - b.protocol_port);
  const pools = [...(c?.pools ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const hms = c?.hms ?? [];
  const poolId = poolSel && pools.some((p) => p.id === poolSel) ? poolSel : pools[0]?.id;
  const pool = pools.find((p) => p.id === poolId);
  const members = useMembers(poolId);
  const removeChild = useRemoveChild();

  const toggle = useApiMutation(
    async (x: LoadBalancer) =>
      (await api.lb.PUT('/lbaas/loadbalancers/{loadbalancer_id}', { params: { path: { loadbalancer_id: x.id } }, body: { loadbalancer: { admin_state_up: !x.admin_state_up } } })).data!.loadbalancer,
    { invalidate: LB_INVALIDATE, success: (_a, x) => t('common.updated', { kind: t('kind.lb'), name: x.name }) },
  );
  const setWeight = useApiMutation(
    async (m: Member) =>
      (await api.lb.PUT('/lbaas/pools/{pool_id}/members/{member_id}', { params: { path: { pool_id: poolId!, member_id: m.id } }, body: { member: { weight: m.weight === 1 ? 0 : 1 } } })).data!.member,
    { invalidate: LB_INVALIDATE, success: (_a, m) => t('common.updated', { kind: t('kind.member'), name: m.name || m.address }) },
  );

  if (!lb) {
    return <DetailsPage basePath={`/load-balancers/${id}`} title={id} crumbs={[{ label: t('nav.loadBalancers'), to: '/load-balancers' }, { label: String(id) }]} isLoading={q.isLoading} notFound={!q.isLoading} tabs={[]} />;
  }
  const subnet = ctx.subnetMap.get(lb.vip_subnet_id);
  const vipPort = ctx.ports.data?.find((p) => p.id === lb.vip_port_id);
  const fips = ctx.fipsOnVip(lb);
  const poolName = (pid: string | null | undefined) => (pid ? pools.find((p) => p.id === pid)?.name || pid.slice(0, 8) : undefined);

  const btn = (label: string, kind: Dialog, testId: string, disabled = false) => (
    <Button variant="secondary" isDisabled={disabled} onClick={() => setDialog(kind)} data-testid={testId}>
      {label}
    </Button>
  );

  const listenerCols: Column<Listener>[] = [
    { key: 'status', title: t('lb.operating'), render: (l) => <OpStatus status={l.operating_status} />, sort: (l) => l.operating_status, nowrap: true },
    { key: 'name', title: t('common.name'), render: (l) => l.name || <Mono>{l.id.slice(0, 8)}</Mono>, sort: (l) => l.name },
    { key: 'proto', title: t('lb.protocol'), render: (l) => <Tag color="purple">{`${l.protocol}:${l.protocol_port}`}</Tag>, sort: (l) => l.protocol_port },
    { key: 'pool', title: t('lb.defaultPool'), render: (l) => poolName(l.default_pool_id) ?? <Muted>{t('lb.noPool')}</Muted> },
    { key: 'enabled', title: t('lb.enabled'), render: (l) => <YesNo value={l.admin_state_up} /> },
    { key: 'timeouts', title: t('lb.timeouts'), render: (l) => <Mono>{`${l.timeout_client_data} / ${l.timeout_member_connect} / ${l.timeout_member_data} / ${l.timeout_tcp_inspect}`}</Mono> },
  ];
  const poolCols: Column<Pool>[] = [
    { key: 'status', title: t('lb.operating'), render: (p) => <OpStatus status={p.operating_status} />, sort: (p) => p.operating_status, nowrap: true },
    { key: 'name', title: t('common.name'), render: (p) => p.name || <Mono>{p.id.slice(0, 8)}</Mono>, sort: (p) => p.name },
    { key: 'proto', title: t('lb.protocol'), render: (p) => p.protocol },
    { key: 'algo', title: t('lb.algorithm'), render: (p) => <Mono>{p.lb_algorithm}</Mono> },
    { key: 'listeners', title: t('lb.listeners'), render: (p) => (p.listeners as { id: string }[]).map((r) => listeners.find((l) => l.id === r.id)).filter(Boolean).map((l) => <Tag key={l!.id} color="purple">{`${l!.protocol}:${l!.protocol_port}`}</Tag>) },
    { key: 'members', title: t('lb.members'), render: (p) => (p.members as unknown[]).length },
    { key: 'hm', title: t('kind.hm'), render: (p) => (p.healthmonitor_id ? hms.find((h) => h.id === p.healthmonitor_id)?.type ?? '…' : <Muted>—</Muted>) },
    { key: 'enabled', title: t('lb.enabled'), render: (p) => <YesNo value={p.admin_state_up} /> },
  ];
  const memberCols: Column<Member>[] = [
    { key: 'status', title: t('lb.operating'), render: (m) => <OpStatus status={m.operating_status} />, sort: (m) => m.operating_status, nowrap: true },
    { key: 'name', title: t('common.name'), render: (m) => m.name || <Muted>—</Muted>, sort: (m) => m.name },
    { key: 'address', title: t('lb.memberAddress'), render: (m) => <Mono>{`${m.address}:${m.protocol_port}`}</Mono>, sort: (m) => m.address },
    { key: 'vm', title: t('port.vm'), render: (m) => <VmName vm={ctx.vmOfAddress(m.address)} /> },
    { key: 'subnet', title: t('lb.memberSubnet'), render: (m) => ctx.subnetMap.get(m.subnet_id)?.cidr ?? <Muted>—</Muted> },
    {
      key: 'weight',
      title: t('lb.weight'),
      render: (m) => (
        <Switch
          id={`weight-${m.id}`}
          aria-label={t('lb.weight')}
          isChecked={m.weight === 1}
          onChange={(e) => {
            e.stopPropagation();
            setWeight.mutate(m);
          }}
          label={t('lb.weightIn')}
          labelOff={t('lb.weightOut')}
        />
      ),
    },
    { key: 'enabled', title: t('lb.enabled'), render: (m) => <YesNo value={m.admin_state_up} /> },
  ];
  const hmCols: Column<HealthMonitor>[] = [
    { key: 'status', title: t('lb.operating'), render: (h) => <OpStatus status={h.operating_status} />, nowrap: true },
    { key: 'name', title: t('common.name'), render: (h) => h.name || <Mono>{h.id.slice(0, 8)}</Mono>, sort: (h) => h.name },
    { key: 'pool', title: t('lb.pool'), render: (h) => poolName((h.pools as { id: string }[])[0]?.id) },
    { key: 'type', title: t('lb.hmType'), render: (h) => h.type },
    { key: 'delay', title: t('lb.hmDelay'), render: (h) => h.delay },
    { key: 'timeout', title: t('lb.hmTimeout'), render: (h) => h.timeout },
    { key: 'retries', title: `${t('lb.hmRetries')} / ${t('lb.hmRetriesDown')}`, render: (h) => `${h.max_retries} / ${h.max_retries_down}` },
    { key: 'enabled', title: t('lb.enabled'), render: (h) => <YesNo value={h.admin_state_up} /> },
  ];

  const general = (
    <Stack hasGutter>
      <StackItem>
        <Fields
          items={[
            [t('common.name'), lb.name],
            [t('common.id'), <Mono key="id">{lb.id}</Mono>],
            [t('lb.operating'), <OpStatus key="op" status={lb.operating_status} />],
            [t('lb.provisioning'), lb.provisioning_status],
            [t('lb.enabled'), <YesNo key="en" value={lb.admin_state_up} />],
            [t('sg.description'), lb.description || <Muted>—</Muted>],
            [t('lb.vipAddress'), <Mono key="vip">{lb.vip_address}</Mono>],
            ...((dnsAvailable ? [[t('port.dnsName'), vipPort ? <DnsName key="dns" port={vipPort} network={ctx.networks.get(lb.vip_network_id)} testId="lb-dns" /> : <Muted>—</Muted>]] : []) as [string, ReactNode][]),
            [t('lb.vipSubnet'), subnet ? <NameLink key="s" to={`/subnets/${subnet.id}`}>{`${subnet.name || ''} (${subnet.cidr})`}</NameLink> : lb.vip_subnet_id],
            [t('lb.vipNetwork'), <NameLink key="n" to={`/networks/${lb.vip_network_id}`}>{ctx.networks.get(lb.vip_network_id)?.name ?? lb.vip_network_id}</NameLink>],
            [t('lb.vipPort'), <NameLink key="p" to={`/ports/${lb.vip_port_id}`}><Mono>{lb.vip_port_id.slice(0, 8)}</Mono></NameLink>],
            [t('lb.vipFip'), fips.length ? fips.map((f) => <Tag key={f.id} color="cyan">{f.floating_ip_address}</Tag>) : <Muted>—</Muted>],
            [t('lb.provider'), lb.provider],
            [t('lb.listeners'), listeners.length],
            [t('lb.pools'), pools.length],
            [t('sg.created'), lb.created_at ?? '—'],
            [t('sg.updated'), lb.updated_at ?? '—'],
          ]}
        />
      </StackItem>
    </Stack>
  );

  const membersTab = !pools.length ? (
    <Alert variant="info" isInline isPlain title={t('lb.noPools')} />
  ) : (
    <ResourceList
      id="lb-members"
      compact
      rows={members.data}
      rowId={(m) => m.id}
      columns={memberCols}
      isLoading={members.isLoading}
      error={members.error}
      searchText={(m) => `${m.name} ${m.address} ${m.protocol_port}`}
      emptyTitle={t('lb.noMembers')}
      defaultSort={{ key: 'address', dir: 'asc' }}
      filters={
        <ToolbarItem>
          <FormSelect id="members-pool" aria-label={t('lb.selectPool')} value={poolId} onChange={(_e, v) => setPoolSel(v)} style={{ minWidth: 220 }}>
            {pools.map((p) => (
              <FormSelectOption key={p.id} value={p.id} label={`${t('lb.pool')}: ${p.name || p.id.slice(0, 8)} (${p.protocol})`} />
            ))}
          </FormSelect>
        </ToolbarItem>
      }
      actions={(sel) => (
        <>
          {btn(t('lb.newMember'), { kind: 'new-member' }, 'add-member')}
          {btn(t('common.edit'), { kind: 'edit-member', id: sel?.id ?? '' }, 'edit-member', !sel)}
          {btn(t('common.remove'), { kind: 'remove-child', child: 'member', id: sel?.id ?? '', label: sel ? `${sel.name || ''} ${sel.address}:${sel.protocol_port}`.trim() : '' }, 'remove-member', !sel)}
          {btn(t('lb.replaceMembers'), { kind: 'replace-members' }, 'replace-members')}
        </>
      )}
    />
  );

  return (
    <>
      <DetailsPage
        basePath={`/load-balancers/${id}`}
        title={lb.name || lb.id}
        crumbs={[{ label: t('nav.loadBalancers'), to: '/load-balancers' }, { label: lb.name || lb.id }]}
        actions={
          <>
            <Button variant="secondary" onClick={() => toggle.mutate(lb)} data-testid="action-toggle">
              {t(lb.admin_state_up ? 'lb.disable' : 'lb.enable')}
            </Button>{' '}
            {btn(t('lb.associateFip'), { kind: 'fip' }, 'action-fip')} {btn(t('lb.failover'), { kind: 'failover' }, 'action-failover')} {btn(t('common.edit'), { kind: 'edit' }, 'action-edit')}{' '}
            {btn(t('common.remove'), { kind: 'remove' }, 'action-remove')}
          </>
        }
        tabs={[
          { key: 'general', title: t('common.general'), content: general },
          {
            key: 'listeners',
            title: `${t('lb.tabListeners')} (${listeners.length})`,
            content: (
              <ResourceList
                id="lb-detail-listeners"
                compact
                rows={listeners}
                rowId={(l) => l.id}
                columns={listenerCols}
                emptyTitle={t('lb.noListeners')}
                actions={(sel) => (
                  <>
                    {btn(t('lb.newListener'), { kind: 'new-listener' }, 'add-listener')}
                    {btn(t('common.edit'), { kind: 'edit-listener', id: sel?.id ?? '' }, 'edit-listener', !sel)}
                    {btn(t('common.remove'), { kind: 'remove-child', child: 'listener', id: sel?.id ?? '', label: sel ? `${sel.name} (${sel.protocol}:${sel.protocol_port})` : '', note: t('lb.removeListenerNote') }, 'remove-listener', !sel)}
                  </>
                )}
              />
            ),
          },
          {
            key: 'pools',
            title: `${t('lb.tabPools')} (${pools.length})`,
            content: (
              <ResourceList
                id="lb-detail-pools"
                compact
                rows={pools}
                rowId={(p) => p.id}
                columns={poolCols}
                emptyTitle={t('lb.noPools')}
                actions={(sel) => (
                  <>
                    {btn(t('lb.newPool'), { kind: 'new-pool' }, 'add-pool')}
                    {btn(t('common.edit'), { kind: 'edit-pool', id: sel?.id ?? '' }, 'edit-pool', !sel)}
                    {btn(
                      t('common.remove'),
                      { kind: 'remove-child', child: 'pool', id: sel?.id ?? '', label: sel?.name ?? '', note: t('lb.removePoolNote', { members: sel ? (sel.members as unknown[]).length : 0 }) },
                      'remove-pool',
                      !sel,
                    )}
                  </>
                )}
              />
            ),
          },
          { key: 'members', title: t('lb.tabMembers'), content: membersTab },
          {
            key: 'healthmonitors',
            title: `${t('lb.tabHms')} (${hms.length})`,
            content: (
              <ResourceList
                id="lb-detail-hms"
                compact
                rows={hms}
                rowId={(h) => h.id}
                columns={hmCols}
                emptyTitle={t('lb.noHms')}
                actions={(sel) => (
                  <>
                    {btn(t('lb.newHm'), { kind: 'new-hm' }, 'add-hm')}
                    {btn(t('common.edit'), { kind: 'edit-hm', id: sel?.id ?? '' }, 'edit-hm', !sel)}
                    {btn(t('common.remove'), { kind: 'remove-child', child: 'hm', id: sel?.id ?? '', label: sel ? sel.name || sel.type : '' }, 'remove-hm', !sel)}
                  </>
                )}
              />
            ),
          },
          { key: 'status', title: t('lb.tabStatus'), content: <StatusTree lb={lb} /> },
          {
            key: 'stats',
            title: t('lb.tabStats'),
            content: <Stats lb={lb} listeners={listeners} />,
          },
        ]}
      />
      {dialog?.kind === 'edit' && <LbEditDialog lb={lb} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveLbDialog lb={lb} onClose={() => setDialog(null)} onDone={() => navigate('/load-balancers')} />}
      {dialog?.kind === 'failover' && <FailoverDialog lb={lb} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'fip' && <VipFipDialog lb={lb} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new-listener' && <ListenerDialog lb={lb} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit-listener' && <Fresh<Listener> kind="listener" id={dialog.id}>{(l) => <ListenerDialog lb={lb} listener={l} onClose={() => setDialog(null)} />}</Fresh>}
      {dialog?.kind === 'new-pool' && <PoolDialog lb={lb} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit-pool' && <Fresh<Pool> kind="pool" id={dialog.id}>{(p) => <PoolDialog lb={lb} pool={p} onClose={() => setDialog(null)} />}</Fresh>}
      {dialog?.kind === 'new-member' && pool && <MemberDialog lb={lb} pool={pool} members={members.data ?? []} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit-member' && pool && (
        <Fresh<Member> kind="member" id={dialog.id} poolId={pool.id}>
          {(m) => <MemberDialog lb={lb} pool={pool} member={m} members={members.data ?? []} onClose={() => setDialog(null)} />}
        </Fresh>
      )}
      {dialog?.kind === 'replace-members' && pool && <ReplaceMembersDialog lb={lb} pool={pool} members={members.data ?? []} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new-hm' && <HmDialog lb={lb} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit-hm' && <Fresh<HealthMonitor> kind="hm" id={dialog.id}>{(h) => <HmDialog lb={lb} hm={h} onClose={() => setDialog(null)} />}</Fresh>}
      {dialog?.kind === 'remove-child' && (
        <RemoveChildDialog
          kind={dialog.child}
          label={dialog.label}
          note={dialog.note}
          onClose={() => setDialog(null)}
          onConfirm={() => removeChild.mutateAsync({ kind: dialog.child, id: dialog.id, poolId: pool?.id, name: dialog.label })}
        />
      )}
    </>
  );
}

// Router details: general, interfaces, static routes, external gateway,
// floating IPs. Interfaces are removed by port: exact for interfaces made from
// a subnet and from a port.
import { Alert, Button, Stack, StackItem, Toolbar, ToolbarContent, ToolbarItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Route, Router } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { useApiMutation, useRouter, useVms } from '../../app/data';
import { Mono, Muted, NameLink, Tag, UpDown, VmName, YesNo } from '../../components/Bits';
import { ConfirmRemove } from '../../components/Dialogs';
import { DetailsPage, Fields } from '../../components/Details';
import { useT } from '../../i18n';
import { InterfaceDialog } from './InterfaceDialog';
import { RouteDialog, useSaveRoutes } from './RouteDialog';
import { GatewayDialog, RouterDialog, ROUTER_INVALIDATE } from './RouterDialog';
import { RemoveRouterDialog } from './Routers';
import { putRouter, routerPut, routerStatus, useRouterInfo, type RouterInterfaceInfo } from './routerCtx';

type DialogKind = 'edit' | 'remove' | 'add-if' | 'add-route' | 'gateway' | 'clear-gateway' | { removeIf: RouterInterfaceInfo } | { removeRoute: Route };

function SubToolbar({ children }: { children: React.ReactNode }) {
  return (
    <Toolbar className="ovn-toolbar">
      <ToolbarContent>
        <ToolbarItem>{children}</ToolbarItem>
      </ToolbarContent>
    </Toolbar>
  );
}

export function RouterDetails() {
  const { t } = useT();
  const api = useApi();
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useRouter(id);
  const ctx = useRouterInfo();
  const vms = useVms();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const r = q.data;
  const info = r ? ctx.byRouter.get(r.id) : undefined;
  const title = r ? r.name || r.id : id;

  const toggle = useApiMutation(
    async (router: Router) =>
      await putRouter(api, router.id, routerPut(router, { admin_state_up: !router.admin_state_up })),
    { invalidate: ROUTER_INVALIDATE, success: (_a, x) => t('common.updated', { kind: t('kind.router'), name: x.name }) },
  );
  const removeIf = useApiMutation(
    async (i: RouterInterfaceInfo) =>
      (
        await api.network.PUT('/routers/{router_id}/remove_router_interface', {
          params: { path: { router_id: r!.id } },
          body: { port_id: i.port.id },
        })
      ).data!,
    { invalidate: ROUTER_INVALIDATE, success: (i) => t('rt.ifRemoved', { ip: i.ip ?? '', name: r!.name }) },
  );
  const clearGw = useApiMutation(
    async () =>
      (await api.network.PUT('/routers/{router_id}/remove_router_interface', { params: { path: { router_id: r!.id } }, body: { port_id: info!.gatewayPort!.id } })).data!,
    { invalidate: ROUTER_INVALIDATE, success: () => t('rt.gatewayCleared', { name: r!.name }) },
  );
  const saveRoutes = useSaveRoutes(r ?? ({ id: '', name: '', routes: [] } as unknown as Router));

  if (!r) {
    return <DetailsPage basePath={`/routers/${id}`} title={title} crumbs={[{ label: t('nav.routers'), to: '/routers' }, { label: String(title) }]} isLoading={q.isLoading} notFound={!q.isLoading} tabs={[]} />;
  }

  const gw = r.external_gateway_info;
  const fipsOf = (subnetId?: string) => (info?.fips ?? []).filter((f) => f.subnet_id === subnetId);

  const general = (
    <Fields
      items={[
        [t('common.name'), r.name],
        [t('common.id'), <Mono key="id">{r.id}</Mono>],
        [t('common.status'), <span key="st"><UpDown up={r.admin_state_up} label={routerStatus(r)} /> {routerStatus(r)}</span>],
        [t('rt.enabled'), <YesNo key="en" value={r.admin_state_up} />],
        [t('rt.gateway'), gw ? <NameLink to={`/networks/${gw.network_id}`}>{info?.gatewayNetwork?.name ?? gw.network_id}</NameLink> : <Muted>{t('rt.gatewayNone')}</Muted>],
        [t('rt.gatewayIp'), gw ? <Mono key="gip">{gw.external_fixed_ips[0]?.ip_address}</Mono> : <Muted>—</Muted>],
        [t('rt.snat'), gw ? <YesNo key="snat" value={gw.enable_snat} /> : <Muted>—</Muted>],
        [t('rt.interfaces'), info?.interfaces.length ?? 0],
        [t('rt.routes'), r.routes.length],
        [t('rt.floatingIps'), info?.fips.length ?? 0],
      ]}
    />
  );

  const interfaces = (
    <Stack>
      <SubToolbar>
        <Button variant="secondary" onClick={() => setDialog('add-if')} data-testid="add-interface">
          {t('rt.addInterface')}
        </Button>
      </SubToolbar>
      <div className="ovn-table-wrap">
        {!info?.interfaces.length ? (
          <Alert variant="info" isInline isPlain title={t('rt.noInterfaces')} style={{ padding: 12 }} />
        ) : (
          <Table variant="compact" className="ovn-table" aria-label="interfaces" data-testid="router-interfaces">
            <Thead>
              <Tr>
                <Th modifier="fitContent" />
                <Th>{t('rt.ip')}</Th>
                <Th>{t('rt.ifSubnet')}</Th>
                <Th>{t('port.network')}</Th>
                <Th>{t('rt.ifPort')}</Th>
                <Th>{t('port.mac')}</Th>
                <Th screenReaderText="actions" />
              </Tr>
            </Thead>
            <Tbody>
              {info.interfaces.map((i) => (
                <Tr key={i.port.id}>
                  <Td>
                    <UpDown up={i.port.admin_state_up} />
                  </Td>
                  <Td>
                    <Mono>{i.ip}</Mono>
                  </Td>
                  <Td>{i.subnet ? <NameLink to={`/subnets/${i.subnet.id}`}>{`${i.subnet.name || i.subnet.id.slice(0, 8)} (${i.subnet.cidr})`}</NameLink> : <Muted>—</Muted>}</Td>
                  <Td>{i.network ? <NameLink to={`/networks/${i.network.id}`}>{i.network.name}</NameLink> : <Muted>—</Muted>}</Td>
                  <Td>
                    <NameLink to={`/ports/${i.port.id}`}>{i.byPort ? i.port.name : <Mono>{i.port.id.slice(0, 8)}</Mono>}</NameLink>
                  </Td>
                  <Td>
                    <Mono>{i.port.mac_address}</Mono>
                  </Td>
                  <Td isActionCell>
                    <Button variant="secondary" size="sm" onClick={() => setDialog({ removeIf: i })} data-testid={`remove-if-${i.ip}`}>
                      {t('common.remove')}
                    </Button>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
      </div>
    </Stack>
  );

  const routes = (
    <Stack>
      <SubToolbar>
        <Button variant="secondary" onClick={() => setDialog('add-route')} data-testid="add-route">
          {t('rt.addRoute')}
        </Button>
      </SubToolbar>
      <div className="ovn-table-wrap">
        {!r.routes.length ? (
          <Alert variant="info" isInline isPlain title={t('rt.noRoutes')} style={{ padding: 12 }} />
        ) : (
          <Table variant="compact" className="ovn-table" aria-label="routes" data-testid="router-routes">
            <Thead>
              <Tr>
                <Th>{t('rt.destination')}</Th>
                <Th>{t('rt.nexthop')}</Th>
                <Th screenReaderText="actions" />
              </Tr>
            </Thead>
            <Tbody>
              {r.routes.map((rt) => (
                <Tr key={`${rt.destination}-${rt.nexthop}`}>
                  <Td>
                    <Mono>{rt.destination}</Mono>
                  </Td>
                  <Td>
                    <Mono>{rt.nexthop}</Mono>
                  </Td>
                  <Td isActionCell>
                    <Button variant="secondary" size="sm" onClick={() => setDialog({ removeRoute: rt })} data-testid={`remove-route-${rt.destination}`}>
                      {t('common.remove')}
                    </Button>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
      </div>
    </Stack>
  );

  const gatewayTab = (
    <Stack hasGutter>
      <StackItem>
        <Button variant="secondary" onClick={() => setDialog('gateway')} data-testid="set-gateway">
          {t(gw ? 'rt.changeGateway' : 'rt.setGateway')}
        </Button>{' '}
        {gw && (
          <Button variant="secondary" onClick={() => setDialog('clear-gateway')} data-testid="clear-gateway">
            {t('rt.clearGateway')}
          </Button>
        )}
      </StackItem>
      <StackItem>
        {gw ? (
          <Fields
            items={[
              [t('rt.externalNetwork'), <NameLink key="n" to={`/networks/${gw.network_id}`}>{info?.gatewayNetwork?.name ?? gw.network_id}</NameLink>],
              [t('rt.externalSubnet'), info?.gatewaySubnet ? <NameLink key="s" to={`/subnets/${info.gatewaySubnet.id}`}>{`${info.gatewaySubnet.name || ''} (${info.gatewaySubnet.cidr})`}</NameLink> : <Muted>—</Muted>],
              [t('rt.gatewayIp'), <Mono key="ip">{gw.external_fixed_ips[0]?.ip_address}</Mono>],
              [t('rt.snat'), <YesNo key="snat" value={gw.enable_snat} />],
              [t('port.mac'), info?.gatewayPort?.mac_address ? <Mono key="mac">{info.gatewayPort.mac_address}</Mono> : <Muted>—</Muted>],
              [t('rt.upstream'), info?.gatewaySubnet?.gateway_ip ? <Mono key="upstream">{info.gatewaySubnet.gateway_ip}</Mono> : <Muted>—</Muted>],
            ]}
          />
        ) : (
          <Alert variant="info" isInline isPlain title={t('rt.gatewayNone')} />
        )}
      </StackItem>
    </Stack>
  );

  const fipsTab = !info?.fips.length ? (
    <Alert variant="info" isInline isPlain title={t('rt.noFips')} />
  ) : (
    <div className="ovn-table-wrap">
      <Table variant="compact" className="ovn-table" aria-label="floating ips" data-testid="router-fips">
        <Thead>
          <Tr>
            <Th>{t('port.floatingIp')}</Th>
            <Th>{t('rt.fixedIp')}</Th>
            <Th>{t('port.vm')}</Th>
            <Th>{t('provider.description')}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {info.fips.map((f) => (
            <Tr key={f.id}>
              <Td>
                <Tag color="cyan">{f.floating_ip_address}</Tag>
              </Td>
              <Td>
                <Mono>{f.fixed_ip_address}</Mono>
              </Td>
              <Td>
                <VmName vm={vms.byId.get(f.port_details.device_id ?? '')} id={f.port_details.device_id} />
              </Td>
              <Td>{f.description || <Muted>—</Muted>}</Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </div>
  );

  const removeIfFips = typeof dialog === 'object' && dialog && 'removeIf' in dialog ? fipsOf(dialog.removeIf.subnet?.id) : [];

  return (
    <>
      <DetailsPage
        basePath={`/routers/${id}`}
        title={title}
        crumbs={[{ label: t('nav.routers'), to: '/routers' }, { label: String(title) }]}
        actions={
          <>
            <Button variant="secondary" onClick={() => toggle.mutate(r)} isLoading={toggle.isPending} data-testid="action-toggle">
              {t(r.admin_state_up ? 'rt.disable' : 'rt.enable')}
            </Button>{' '}
            <Button variant="secondary" onClick={() => setDialog('edit')} data-testid="action-edit">
              {t('common.edit')}
            </Button>{' '}
            <Button variant="secondary" onClick={() => setDialog('remove')} data-testid="action-remove">
              {t('common.remove')}
            </Button>
          </>
        }
        tabs={[
          { key: 'general', title: t('common.general'), content: general },
          { key: 'interfaces', title: `${t('rt.tabInterfaces')} (${info?.interfaces.length ?? 0})`, content: interfaces },
          { key: 'routes', title: `${t('rt.tabRoutes')} (${r.routes.length})`, content: routes },
          { key: 'gateway', title: t('rt.tabGateway'), content: gatewayTab },
          { key: 'fips', title: `${t('rt.tabFips')} (${info?.fips.length ?? 0})`, content: fipsTab },
        ]}
      />
      {dialog === 'edit' && <RouterDialog router={r} onClose={() => setDialog(null)} />}
      {dialog === 'remove' && <RemoveRouterDialog router={r} info={info} onClose={() => setDialog(null)} onDone={() => navigate('/routers')} />}
      {dialog === 'add-if' && <InterfaceDialog router={r} onClose={() => setDialog(null)} />}
      {dialog === 'add-route' && <RouteDialog router={r} onClose={() => setDialog(null)} />}
      {dialog === 'gateway' && <GatewayDialog router={r} onClose={() => setDialog(null)} />}
      {dialog === 'clear-gateway' && gw && (
        <ConfirmRemove
          id="clear-gateway"
          title={t('rt.clearGatewayTitle')}
          isOpen
          onClose={() => setDialog(null)}
          onConfirm={() => clearGw.mutateAsync(undefined)}
          items={[`${info?.gatewayNetwork?.name ?? gw.network_id} — ${gw.external_fixed_ips[0]?.ip_address}`]}
          blocked={info?.fips.length ? t('rt.clearGatewayFips', { ips: info.fips.map((f) => f.floating_ip_address).join(', ') }) : undefined}
        />
      )}
      {typeof dialog === 'object' && dialog && 'removeIf' in dialog && (
        <ConfirmRemove
          id="remove-interface"
          title={t('rt.removeInterfaceTitle')}
          isOpen
          onClose={() => setDialog(null)}
          onConfirm={() => removeIf.mutateAsync(dialog.removeIf)}
          items={[`${dialog.removeIf.ip} — ${dialog.removeIf.subnet?.cidr ?? ''} (${dialog.removeIf.network?.name ?? ''})`]}
          blocked={removeIfFips.length ? t('rt.ifUsedByFip', { ips: removeIfFips.map((f) => f.floating_ip_address).join(', ') }) : undefined}
        />
      )}
      {typeof dialog === 'object' && dialog && 'removeRoute' in dialog && (
        <ConfirmRemove
          id="remove-route"
          title={t('rt.removeRoute')}
          isOpen
          onClose={() => setDialog(null)}
          onConfirm={() => saveRoutes.mutateAsync(r.routes.filter((x) => x !== dialog.removeRoute))}
          items={[`${dialog.removeRoute.destination} → ${dialog.removeRoute.nexthop}`]}
        />
      )}
    </>
  );
}

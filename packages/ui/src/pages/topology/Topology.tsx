import {
  Button,
  Checkbox,
  Drawer,
  DrawerActions,
  DrawerCloseButton,
  DrawerContent,
  DrawerContentBody,
  DrawerHead,
  DrawerPanelBody,
  DrawerPanelContent,
  FormSelect,
  FormSelectOption,
  PageSection,
  SearchInput,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
  Tooltip,
} from '@patternfly/react-core';
import { DownloadIcon, ExpandIcon, EyeSlashIcon, RedoIcon, SearchMinusIcon, SearchPlusIcon } from '@patternfly/react-icons';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { nodeId, portIps, routerSubgraph, type TopoNode, type Topology as Topo } from '@ovn-ui/shared';
import { Mono, Muted, Tag, UpDown, VmName } from '../../components/Bits';
import { Fields } from '../../components/Details';
import { PageHeader } from '../../components/PageHeader';
import { ErrorAlert, Loading } from '../../components/States';
import { useT } from '../../i18n';
import { OpStatus } from '../load-balancers/StatusBadge';
import { LinkRouterDialog } from '../routers/LinkDialog';
import { routerStatus, useRouterLinks } from '../routers/routerCtx';
import { ICONS, STATE_COLOR } from './icons';
import { TopologyGraph, type GraphHandle } from './TopologyGraph';
import { useTopology } from './useTopology';

type Resources = ReturnType<typeof useTopology>['resources'];

const HIDDEN_KEY = 'ovn-ui.topology.hidden';

/** Nodes hidden by hand ("Hide on the diagram"), remembered like moved nodes. */
function useHiddenNodes() {
  const [ids, setIds] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const save = (next: Set<string>) => {
    setIds(next);
    if (next.size) localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
    else localStorage.removeItem(HIDDEN_KEY);
  };
  return { ids, hide: (id: string) => save(new Set([...ids, id])), clear: () => save(new Set()) };
}

function download(name: string, data: Blob | string, type: string) {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** A router in the side panel: its interfaces, the routers linked to it, and linking it to another. */
function RouterNodeDetails({ node, r, topo }: { node: TopoNode; r: Resources; topo: Topo }) {
  const { t } = useT();
  const [linking, setLinking] = useState(false);
  const rt = r.routers?.find((x) => x.id === node.ref);
  const links = useRouterLinks(rt?.id);
  const ifs = topo.edges.filter((e) => e.kind === 'interface' && e.source === node.id);
  return (
    <>
      <Fields
        columns={1}
        items={[
          [t('kind.router'), <Link key="r" to={`/routers/${node.ref}`}>{node.label}</Link>],
          [t('common.status'), <span key="s"><UpDown up={rt?.admin_state_up} label={rt ? routerStatus(rt) : undefined} /> {rt ? routerStatus(rt) : ''}</span>],
          [t('rt.gateway'), rt?.external_gateway_info ? <Mono key="g">{rt.external_gateway_info.external_fixed_ips[0]?.ip_address}</Mono> : <Muted>{t('rt.gatewayNone')}</Muted>],
          [t('rt.snat'), rt?.external_gateway_info ? (rt.external_gateway_info.enable_snat ? t('common.yes') : t('common.no')) : '—'],
          [t('rt.interfaces'), ifs.map((e) => <div key={e.id}><Mono>{e.label}</Mono> <Muted>{topo.nodes.find((x) => x.id === e.target)?.label}</Muted></div>)],
          [t('rt.routes'), rt?.routes.length ?? 0],
          [
            t('rt.linkedRouters'),
            links.length ? (
              links.map((l) => (
                <div key={l.peerPort.id} data-testid={`topo-link-${l.peer.name}`}>
                  <Link to={`/routers/${l.peer.id}`}>{l.peer.name || l.peer.id.slice(0, 8)}</Link> <Mono>{l.peerIp}</Mono> <Muted>{`${l.network?.name ?? l.subnet.cidr} · ${t('rt.linkRouteCount', { n: l.routesOut.length, m: l.routesIn.length })}`}</Muted>
                </div>
              ))
            ) : (
              <Muted key="none">{t('common.none')}</Muted>
            ),
          ],
        ]}
      />
      {rt && (
        <Button variant="secondary" size="sm" onClick={() => setLinking(true)} style={{ marginTop: 12 }} data-testid="topo-link-router">
          {t('rt.linkRouter')}
        </Button>
      )}
      {linking && rt && <LinkRouterDialog router={rt} onClose={() => setLinking(false)} />}
    </>
  );
}

/** Details of the selected node in the side panel, with links to the resource pages. */
function NodeDetails({ node, r, topo }: { node: TopoNode; r: Resources; topo: Topo }) {
  const { t } = useT();
  const fipsOf = (portIds: string[]) => (r.fips ?? []).filter((f) => f.port_id && portIds.includes(f.port_id));
  const link = (to: string, text: ReactNode) => <Link to={to}>{text}</Link>;
  if (node.kind === 'external' || node.kind === 'switch') {
    const n = r.networks?.find((x) => x.id === node.ref);
    const s = r.subnets?.find((x) => x.network_id === node.ref);
    const ports = (r.ports ?? []).filter((p) => p.network_id === node.ref);
    return (
      <Fields
        columns={1}
        items={[
          [t('kind.network'), link(`/networks/${node.ref}`, n?.name ?? node.label)],
          [t('net.subnet'), s ? link(`/subnets/${s.id}`, s.cidr) : <Muted>{t('net.noSubnet')}</Muted>],
          [t('sub.gateway'), s?.gateway_ip ? <Mono>{s.gateway_ip}</Mono> : <Muted>—</Muted>],
          [t('net.type'), n?.['provider:network_type'] ? `${n['provider:network_type']} · ${n['provider:physical_network']}${n['provider:segmentation_id'] != null ? ` · ${n['provider:segmentation_id']}` : ''}` : t('net.typeOverlay')],
          [t('net.ports'), ports.length],
          [t('net.mtu'), n?.mtu ?? '—'],
        ]}
      />
    );
  }
  if (node.kind === 'router') return <RouterNodeDetails node={node} r={r} topo={topo} />;
  if (node.kind === 'vm' || node.kind === 'port') {
    const ports = (r.ports ?? []).filter((p) => (node.kind === 'vm' ? (r.vms.get(p.device_id ?? '')?.id ?? p.device_id) === node.ref : p.id === node.ref));
    const vm = r.vms.get(node.ref);
    const fips = fipsOf(ports.map((p) => p.id));
    return (
      <Fields
        columns={1}
        items={[
          [node.kind === 'vm' ? t('port.vm') : t('kind.port'), node.kind === 'vm' ? <VmName key="vm" vm={vm} id={node.ref} /> : link(`/ports/${node.ref}`, node.label)],
          ...(vm ? ([[t('common.status'), vm.status], ['Cluster', vm.cluster ?? '—'], [t('port.host'), vm.host ?? '—']] as [string, ReactNode][]) : []),
          [
            t('net.ports'),
            ports.map((p) => (
              <div key={p.id}>
                {link(`/ports/${p.id}`, p.name || p.id.slice(0, 8))} <Mono>{portIps(p).join(', ')}</Mono> <Muted>{r.networks?.find((n) => n.id === p.network_id)?.name}</Muted>
              </div>
            )),
          ],
          [t('port.floatingIp'), fips.length ? fips.map((f) => <Tag key={f.id} color="cyan">{f.floating_ip_address}</Tag>) : <Muted>—</Muted>],
        ]}
      />
    );
  }
  if (node.kind === 'lb') {
    const lb = r.lbs.find((x) => x.id === node.ref);
    const members = topo.edges.filter((e) => e.kind === 'member' && e.source === node.id);
    return (
      <Fields
        columns={1}
        items={[
          [t('kind.lb'), link(`/load-balancers/${node.ref}`, node.label)],
          [t('lb.operating'), <OpStatus key="o" status={lb?.operating_status} />],
          [t('lb.vipAddress'), <Mono key="v">{lb?.vip_address}</Mono>],
          [t('lb.members'), members.map((e) => <div key={e.id}>{topo.nodes.find((x) => x.id === e.target)?.label} <Mono>{e.label}</Mono></div>)],
          [t('lb.tabStatus'), link(`/load-balancers/${node.ref}/status`, t('lb.statusTree'))],
        ]}
      />
    );
  }
  const f = r.fips?.find((x) => x.id === node.ref);
  return (
    <Fields
      columns={1}
      items={[
        [t('kind.fip'), link(`/floating-ips/${node.ref}`, node.label)],
        [t('fip.status'), f?.status ?? '—'],
        [t('fip.fixedIp'), f?.fixed_ip_address ? <Mono>{f.fixed_ip_address}</Mono> : <Muted>{t('fip.noTarget')}</Muted>],
        [t('fip.description'), f?.description || <Muted>—</Muted>],
      ]}
    />
  );
}

function Legend() {
  const { t } = useT();
  const kinds: [keyof typeof ICONS, string][] = [
    ['external', t('topo.external')],
    ['router', t('kind.router')],
    ['switch', t('kind.network')],
    ['vm', t('port.vm')],
    ['port', t('kind.port')],
    ['lb', t('kind.lb')],
  ];
  const states: [keyof typeof STATE_COLOR, string][] = [
    ['up', t('common.up')],
    ['warn', t('topo.degraded')],
    ['down', t('common.down')],
    ['unknown', t('common.unknown')],
  ];
  return (
    <div className="ovn-legend" data-testid="topology-legend">
      {kinds.map(([k, label]) => (
        <span key={k}>
          <img src={ICONS[k]} alt="" width={16} height={16} /> {label}
        </span>
      ))}
      <span>
        <span className="ovn-legend-fip">203.0.113.x</span> {t('kind.fip')}
      </span>
      <span className="ovn-legend-sep" />
      {states.map(([k, label]) => (
        <span key={k}>
          <span className="ovn-legend-swatch" style={{ borderColor: STATE_COLOR[k] }} /> {label}
        </span>
      ))}
      <span className="ovn-legend-sep" />
      <span>
        <span className="ovn-legend-line" style={{ borderTopStyle: 'dashed', borderTopColor: '#8461f7' }} /> {t('topo.lbMember')}
      </span>
    </div>
  );
}

export function Topology() {
  const { t } = useT();
  const [params, setParams] = useSearchParams();
  const { topology, error, resources } = useTopology();
  const graph = useRef<GraphHandle>(null);
  const [search, setSearch] = useState('');
  const [router, setRouter] = useState('');
  const [showLb, setShowLb] = useState(true);
  const [showFip, setShowFip] = useState(true);
  const [showPorts, setShowPorts] = useState(true);
  const [showVms, setShowVms] = useState(true);
  const manual = useHiddenNodes();
  const [onlyFip, setOnlyFip] = useState(false);
  const selected = params.get('focus');
  const select = (id: string | null) => setParams(id ? { focus: id } : {}, { replace: true });

  const hidden = useMemo(() => {
    const h = new Set<string>();
    if (!topology) return h;
    const keep = router ? routerSubgraph(topology, nodeId.router(router)) : null;
    const withFip = new Set(topology.edges.filter((e) => e.kind === 'fip-target').map((e) => e.target));
    for (const n of topology.nodes) {
      if (keep && !keep.has(n.id)) h.add(n.id);
      if (!showLb && n.kind === 'lb') h.add(n.id);
      if (!showFip && n.kind === 'fip') h.add(n.id);
      if (!showPorts && n.kind === 'port') h.add(n.id);
      if (!showVms && n.kind === 'vm') h.add(n.id);
      if (manual.ids.has(n.id)) h.add(n.id);
      if (onlyFip && (n.kind === 'vm' || n.kind === 'port' || n.kind === 'lb') && !withFip.has(n.id)) h.add(n.id);
    }
    return h;
  }, [topology, router, showLb, showFip, showPorts, showVms, onlyFip, manual.ids]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !topology) return new Set<string>();
    return new Set(topology.nodes.filter((n) => !hidden.has(n.id) && `${n.label} ${n.sub ?? ''} ${n.search}`.toLowerCase().includes(q)).map((n) => n.id));
  }, [search, topology, hidden]);

  const node = topology?.nodes.find((n) => n.id === selected);

  const panel = (
    <DrawerPanelContent widths={{ default: 'width_33' }} data-testid="topology-panel">
      <DrawerHead>
        <Title headingLevel="h3" size="lg">
          {node?.label}
        </Title>
        <DrawerActions>
          {node && (
            <Tooltip content={t('topo.hideNode')}>
              <Button
                variant="plain"
                aria-label={t('topo.hideNode')}
                onClick={() => {
                  manual.hide(node.id);
                  select(null);
                }}
                data-testid="topo-hide"
              >
                <EyeSlashIcon />
              </Button>
            </Tooltip>
          )}
          <DrawerCloseButton onClick={() => select(null)} />
        </DrawerActions>
      </DrawerHead>
      <DrawerPanelBody>{node && topology && <NodeDetails node={node} r={resources} topo={topology} />}</DrawerPanelBody>
    </DrawerPanelContent>
  );

  return (
    <>
      <PageHeader title={t('nav.topology')} crumbs={[{ label: t('nav.topology') }]} />
      <PageSection>
        <Toolbar className="ovn-toolbar">
          <ToolbarContent>
            <ToolbarItem variant="search-filter">
              <SearchInput placeholder={t('topo.search')} value={search} onChange={(_e, v) => setSearch(v)} onClear={() => setSearch('')} style={{ width: 230 }} data-testid="topology-search" />
            </ToolbarItem>
            <ToolbarItem>
              <FormSelect id="topo-router" aria-label={t('kind.router')} value={router} onChange={(_e, v) => setRouter(v)} style={{ minWidth: 190 }}>
                <FormSelectOption value="" label={t('topo.allRouters')} />
                {(resources.routers ?? []).map((r) => (
                  <FormSelectOption key={r.id} value={r.id} label={`${t('kind.router')}: ${r.name}`} />
                ))}
              </FormSelect>
            </ToolbarItem>
            <ToolbarGroup variant="filter-group">
              <ToolbarItem alignSelf="center">
                <Checkbox id="topo-lb" label={t('nav.loadBalancers')} isChecked={showLb} onChange={(_e, v) => setShowLb(v)} />
              </ToolbarItem>
              <ToolbarItem alignSelf="center">
                <Checkbox id="topo-fip" label={t('nav.floatingIps')} isChecked={showFip} onChange={(_e, v) => setShowFip(v)} />
              </ToolbarItem>
              <ToolbarItem alignSelf="center">
                <Checkbox id="topo-vms" label={t('topo.vms')} isChecked={showVms} onChange={(_e, v) => setShowVms(v)} />
              </ToolbarItem>
              <ToolbarItem alignSelf="center">
                <Checkbox id="topo-ports" label={t('topo.loosePorts')} isChecked={showPorts} onChange={(_e, v) => setShowPorts(v)} />
              </ToolbarItem>
              <ToolbarItem alignSelf="center">
                <Checkbox id="topo-only-fip" label={t('topo.onlyFip')} isChecked={onlyFip} onChange={(_e, v) => setOnlyFip(v)} />
              </ToolbarItem>
              {manual.ids.size > 0 && (
                <ToolbarItem alignSelf="center">
                  <Button variant="link" isInline onClick={manual.clear} data-testid="topo-unhide">
                    {t('topo.showHidden', { n: manual.ids.size })}
                  </Button>
                </ToolbarItem>
              )}
            </ToolbarGroup>
            <ToolbarGroup align={{ default: 'alignRight' }} variant="icon-button-group">
              <ToolbarItem>
                <Tooltip content={t('topo.zoomIn')}>
                  <Button variant="plain" aria-label={t('topo.zoomIn')} onClick={() => graph.current?.zoom(1.25)} data-testid="topo-zoom-in">
                    <SearchPlusIcon />
                  </Button>
                </Tooltip>
              </ToolbarItem>
              <ToolbarItem>
                <Tooltip content={t('topo.zoomOut')}>
                  <Button variant="plain" aria-label={t('topo.zoomOut')} onClick={() => graph.current?.zoom(0.8)} data-testid="topo-zoom-out">
                    <SearchMinusIcon />
                  </Button>
                </Tooltip>
              </ToolbarItem>
              <ToolbarItem>
                <Tooltip content={t('topo.fit')}>
                  <Button variant="plain" aria-label={t('topo.fit')} onClick={() => graph.current?.fit()} data-testid="topo-fit">
                    <ExpandIcon />
                  </Button>
                </Tooltip>
              </ToolbarItem>
              <ToolbarItem>
                <Tooltip content={t('topo.relayout')}>
                  <Button variant="plain" aria-label={t('topo.relayout')} onClick={() => graph.current?.relayout()} data-testid="topo-relayout">
                    <RedoIcon />
                  </Button>
                </Tooltip>
              </ToolbarItem>
              <ToolbarItem>
                <Button variant="secondary" icon={<DownloadIcon />} onClick={() => { const b = graph.current?.png(); if (b) download('ovn-topology.png', b, 'image/png'); }} data-testid="topo-png">
                  PNG
                </Button>
              </ToolbarItem>
              <ToolbarItem>
                <Button variant="secondary" icon={<DownloadIcon />} onClick={() => { const s = graph.current?.svg(); if (s) download('ovn-topology.svg', s, 'image/svg+xml'); }} data-testid="topo-svg">
                  SVG
                </Button>
              </ToolbarItem>
            </ToolbarGroup>
          </ToolbarContent>
        </Toolbar>
        <Legend />
        <div className="ovn-table-wrap">
          {error != null ? (
            <div style={{ padding: 12 }}>
              <ErrorAlert error={error} />
            </div>
          ) : !topology ? (
            <Loading />
          ) : (
            <Drawer isExpanded={!!node} isInline position="right">
              <DrawerContent panelContent={panel}>
                <DrawerContentBody>
                  <TopologyGraph ref={graph} topology={topology} hidden={hidden} matches={matches} selected={selected} onSelect={select} height="calc(100vh - 300px)" />
                </DrawerContentBody>
              </DrawerContent>
            </Drawer>
          )}
        </div>
      </PageSection>
    </>
  );
}

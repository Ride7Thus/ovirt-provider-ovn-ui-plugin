// Dashboard: headline counts per resource (stat tiles), IP usage by subnet,
// what needs attention (most severe first), provider/API status, version and
// build of the UI, load balancer health.
import { Card, CardBody, CardTitle, Flex, FlexItem, Gallery, Grid, GridItem, Label, List, ListItem, PageSection } from '@patternfly/react-core';
import { CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon, InfoCircleIcon, MinusCircleIcon } from '@patternfly/react-icons';
import type { ComponentType, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isServicePort, routerInterfaces, useFloatingIps, useNetworks, usePorts, useRouters, useSecurityGroups, useSubnets, useVms } from '../app/data';
import { useCapabilities } from '../app/capabilities';
import { isPhysical } from '../app/describe';
import { UsageBar } from '../components/Bits';
import { PageHeader } from '../components/PageHeader';
import { useT } from '../i18n';
import { useLbCtx } from './load-balancers/lbCtx';
import { OpStatus } from './load-balancers/StatusBadge';
import { subnetUsage } from './subnets/Subnets';
import { TopologyGraph } from './topology/TopologyGraph';
import { useTopology } from './topology/useTopology';

interface Part {
  label: string;
  value: number;
}

/** One headline number with its breakdown (each part labelled, never color alone). */
function Tile({ id, title, value, parts, to, note }: { id: string; title: string; value: number | string; parts: Part[]; to: string; note?: ReactNode }) {
  return (
    <Card className="ovn-card-accent ovn-tile" isCompact data-testid={`tile-${id}`}>
      <CardTitle>
        <Link to={to}>{title}</Link>
      </CardTitle>
      <CardBody>
        <div className="ovn-tile-value">{value}</div>
        <div className="ovn-tile-parts">
          {parts.map((p) => (
            <span key={p.label}>
              <b>{p.value}</b> {p.label}
            </span>
          ))}
        </div>
        {note && <div className="ovn-tile-note">{note}</div>}
      </CardBody>
    </Card>
  );
}

type Severity = 'danger' | 'warning' | 'info';
interface Warning {
  severity: Severity;
  text: string;
  to: string;
}
const SEV_ICON: Record<Severity, ComponentType<{ className?: string }>> = {
  danger: ExclamationCircleIcon,
  warning: ExclamationTriangleIcon,
  info: InfoCircleIcon,
};
const SEV_CLASS: Record<Severity, string> = { danger: 'ovn-status-down', warning: 'ovn-status-warn', info: 'ovn-status-unknown' };
const MAX_WARNINGS = 10;

/** "1a2b3c4, 2026-11-29 10:00 UTC" (the date of the image build, when known) */
function buildText(b: { commit: string; date: string } | undefined) {
  if (!b) return '—';
  const d = b.date ? new Date(b.date) : null;
  const date = d && !isNaN(d.getTime()) ? `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '';
  return [b.commit, date].filter(Boolean).join(', ');
}

export function Dashboard() {
  const { t } = useT();
  const caps = useCapabilities();
  const networks = useNetworks();
  const subnets = useSubnets();
  const ports = usePorts();
  const routers = useRouters();
  const fips = useFloatingIps();
  const sgs = useSecurityGroups();
  const vms = useVms();
  const lb = useLbCtx();
  const lbOn = caps.data?.lb !== false;
  const navigate = useNavigate();
  const { topology } = useTopology();

  const nets = networks.data ?? [];
  const subs = subnets.data ?? [];
  const ps = ports.data ?? [];
  const rts = routers.data ?? [];
  const fs = fips.data ?? [];
  const groups = sgs.data ?? [];
  const lbs = lbOn ? (lb.lbs.data ?? []) : [];

  const vmPorts = ps.filter((p) => !isServicePort(p));
  const vmIds = new Set(vmPorts.map((p) => vms.byId.get(p.device_id ?? '')?.id).filter((id): id is string => !!id));
  const vmUp = [...vmIds].filter((id) => vms.byId.get(id)?.status === 'up').length;
  const subnetByNet = new Set(subs.map((s) => s.network_id));
  const ifaces = routerInterfaces(ps);

  const warnings: Warning[] = [];
  for (const l of lbs) {
    if (l.operating_status === 'ERROR' || l.operating_status === 'DEGRADED') {
      warnings.push({ severity: l.operating_status === 'ERROR' ? 'danger' : 'warning', text: t('dash.wLb', { name: l.name, status: l.operating_status }), to: `/load-balancers/${l.id}/status` });
    }
  }
  for (const s of subs) {
    const u = subnetUsage(s, ps);
    const pct = u.total ? Math.round((u.used / u.total) * 100) : 0;
    if (pct >= 80) warnings.push({ severity: pct >= 95 ? 'danger' : 'warning', text: t('dash.wSubnetFull', { name: s.name || s.cidr, pct }), to: `/subnets/${s.id}` });
  }
  for (const r of rts) if (!r.admin_state_up) warnings.push({ severity: 'warning', text: t('dash.wRouterDisabled', { name: r.name }), to: `/routers/${r.id}` });
  for (const p of vmPorts) {
    const vm = vms.byId.get(p.device_id ?? '');
    if (vm && vm.status === 'up' && p.status !== 'ACTIVE') warnings.push({ severity: 'warning', text: t('dash.wPortDown', { name: p.name, vm: vm.name }), to: `/ports/${p.id}` });
  }
  for (const n of nets) if (!subnetByNet.has(n.id)) warnings.push({ severity: 'info', text: t('dash.wNoSubnet', { name: n.name }), to: `/networks/${n.id}/subnet` });
  for (const r of rts) {
    if (r.admin_state_up && !r.external_gateway_info && ifaces.some((i) => i.routerId === r.id)) warnings.push({ severity: 'info', text: t('dash.wRouterNoGw', { name: r.name }), to: `/routers/${r.id}/gateway` });
  }
  for (const f of fs) if (!f.port_id) warnings.push({ severity: 'info', text: t('dash.wFipFree', { ip: f.floating_ip_address }), to: `/floating-ips/${f.id}` });
  const order: Severity[] = ['danger', 'warning', 'info'];
  warnings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));

  const usage = subs
    .map((s) => ({ s, ...subnetUsage(s, ps) }))
    .sort((a, b) => b.used / (b.total || 1) - a.used / (a.total || 1) || (a.s.name ?? '').localeCompare(b.s.name ?? ''));

  const lbCounts = (['ONLINE', 'DEGRADED', 'ERROR', 'OFFLINE'] as const).map((st) => ({ st, n: lbs.filter((x) => x.operating_status === st).length }));
  const memberTotal = (lb.pools.data ?? []).reduce((n, p) => n + (p.members as unknown[]).length, 0);

  const apiRow = (label: string, ok: boolean | undefined, okText = t('provider.reachable'), offText = t('provider.unreachable')) => (
    <ListItem key={label}>
      <Flex spaceItems={{ default: 'spaceItemsSm' }}>
        <FlexItem style={{ minWidth: 190 }}>{label}</FlexItem>
        <FlexItem>
          {ok === undefined ? (
            <Label isCompact>{t('common.loading')}</Label>
          ) : ok ? (
            <Label isCompact color="green" icon={<CheckCircleIcon />}>
              {okText}
            </Label>
          ) : (
            <Label isCompact color="grey" icon={<MinusCircleIcon />}>
              {offText}
            </Label>
          )}
        </FlexItem>
      </Flex>
    </ListItem>
  );

  return (
    <>
      <PageHeader title={t('dash.title')} crumbs={[{ label: t('dash.title') }]} />
      <PageSection>
        <Gallery hasGutter minWidths={{ default: '220px' }} data-testid="tiles">
          <Tile
            id="networks"
            title={t('nav.networks')}
            value={nets.length}
            to="/networks"
            parts={[
              { label: t('dash.overlay'), value: nets.filter((n) => !isPhysical(n)).length },
              { label: t('dash.physical'), value: nets.filter(isPhysical).length },
              { label: t('dash.noSubnet'), value: nets.filter((n) => !subnetByNet.has(n.id)).length },
            ]}
          />
          <Tile
            id="subnets"
            title={t('nav.subnets')}
            value={subs.length}
            to="/subnets"
            parts={[
              { label: 'IPv4', value: subs.filter((s) => s.ip_version === 4).length },
              { label: 'IPv6', value: subs.filter((s) => s.ip_version === 6).length },
            ]}
          />
          <Tile
            id="ports"
            title={t('nav.ports')}
            value={ps.length}
            to="/ports"
            parts={[
              { label: t('dash.vmPorts'), value: vmPorts.length },
              { label: t('dash.servicePorts'), value: ps.length - vmPorts.length },
              { label: t('dash.down'), value: vmPorts.filter((p) => p.status !== 'ACTIVE').length },
            ]}
          />
          <Tile
            id="vms"
            title={t('dash.vms')}
            value={vms.isError ? '—' : vmIds.size}
            to="/ports"
            parts={
              vms.isError
                ? []
                : [
                    { label: t('dash.vmsUp'), value: vmUp },
                    { label: t('dash.vmsDown'), value: vmIds.size - vmUp },
                  ]
            }
            note={vms.isError ? t('dash.vmsUnknown') : undefined}
          />
          <Tile
            id="routers"
            title={t('nav.routers')}
            value={rts.length}
            to="/routers"
            parts={[
              { label: t('dash.withGateway'), value: rts.filter((r) => r.external_gateway_info).length },
              { label: t('dash.disabled'), value: rts.filter((r) => !r.admin_state_up).length },
            ]}
          />
          <Tile
            id="fips"
            title={t('nav.floatingIps')}
            value={fs.length}
            to="/floating-ips"
            parts={[
              { label: t('dash.associated'), value: fs.filter((f) => f.port_id).length },
              { label: t('dash.free'), value: fs.filter((f) => !f.port_id).length },
            ]}
          />
          <Tile
            id="sgs"
            title={t('nav.securityGroups')}
            value={groups.length}
            to="/security-groups"
            parts={[{ label: t('dash.rules'), value: groups.reduce((n, g) => n + g.security_group_rules.length, 0) }]}
          />
          {lbOn && (
            <Tile
              id="lbs"
              title={t('nav.loadBalancers')}
              value={lbs.length}
              to="/load-balancers"
              parts={[
                { label: t('lb.listeners').toLowerCase(), value: (lb.listeners.data ?? []).length },
                { label: t('lb.pools').toLowerCase(), value: (lb.pools.data ?? []).length },
                { label: t('lb.members').toLowerCase(), value: memberTotal },
              ]}
            />
          )}
        </Gallery>

        <Grid hasGutter style={{ marginTop: 16 }}>
          <GridItem lg={6}>
            <Card className="ovn-card-accent" style={{ height: '100%' }} data-testid="card-ip-usage">
              <CardTitle>{t('dash.ipUsage')}</CardTitle>
              <CardBody>
                <p className="ovn-muted" style={{ fontSize: 12, marginBottom: 8 }}>
                  {t('dash.ipUsageHelp')}
                </p>
                <table className="ovn-usage">
                  <tbody>
                    {usage.map(({ s, used, total, totalLabel }) => (
                      <tr key={s.id}>
                        <td>
                          <Link to={`/subnets/${s.id}`}>{s.name || s.cidr}</Link>
                          <div className="ovn-muted ovn-mono">{s.cidr}</div>
                        </td>
                        <td style={{ width: '60%' }}>
                          <UsageBar used={used} total={total} totalLabel={totalLabel} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardBody>
            </Card>
          </GridItem>
          <GridItem lg={6}>
            <Card className="ovn-card-accent" style={{ height: '100%' }} data-testid="card-warnings">
              <CardTitle>{`${t('dash.warnings')} (${warnings.length})`}</CardTitle>
              <CardBody>
                {warnings.length === 0 ? (
                  <span>
                    <CheckCircleIcon className="ovn-status-up" /> {t('dash.noWarnings')}
                  </span>
                ) : (
                  <List isPlain className="ovn-warnings">
                    {warnings.slice(0, MAX_WARNINGS).map((w, i) => {
                      const Icon = SEV_ICON[w.severity];
                      return (
                        <ListItem key={i} icon={<Icon className={SEV_CLASS[w.severity]} />}>
                          <Link to={w.to}>{w.text}</Link>
                        </ListItem>
                      );
                    })}
                    {warnings.length > MAX_WARNINGS && <ListItem className="ovn-muted">{t('dash.wMore', { n: warnings.length - MAX_WARNINGS })}</ListItem>}
                  </List>
                )}
              </CardBody>
            </Card>
          </GridItem>
          <GridItem lg={6}>
            <Card className="ovn-card-accent" style={{ height: '100%' }} data-testid="card-services">
              <CardTitle>{t('dash.services')}</CardTitle>
              <CardBody>
                <List isPlain>
                  {apiRow(t('provider.networkApi'), networks.isLoading ? undefined : networks.isSuccess)}
                  {apiRow(t('provider.lbApi'), caps.isLoading ? undefined : caps.data?.lb, t('provider.reachable'), t('provider.disabled'))}
                  {apiRow(t('provider.engineApi'), vms.isLoading ? undefined : vms.isSuccess)}
                </List>
                {caps.data && (
                  <List isPlain className="ovn-app-version" data-testid="app-version">
                    <ListItem>
                      <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                        <FlexItem style={{ minWidth: 190 }}>{t('dash.uiVersion')}</FlexItem>
                        <FlexItem className="ovn-mono">{caps.data.version}</FlexItem>
                      </Flex>
                    </ListItem>
                    <ListItem>
                      <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                        <FlexItem style={{ minWidth: 190 }}>{t('dash.uiBuild')}</FlexItem>
                        <FlexItem className="ovn-mono">{buildText(caps.data.build)}</FlexItem>
                      </Flex>
                    </ListItem>
                  </List>
                )}
                <p style={{ marginTop: 8 }}>
                  <Link to="/provider">{t('nav.providerInfo')}</Link>
                </p>
              </CardBody>
            </Card>
          </GridItem>
          <GridItem lg={6}>
            <Card className="ovn-card-accent" style={{ height: '100%' }} data-testid="card-lb-status">
              <CardTitle>{t('dash.lbStatus')}</CardTitle>
              <CardBody>
                {!lbOn ? (
                  <span className="ovn-muted">{t('dash.lbsDisabled')}</span>
                ) : (
                  <List isPlain>
                    {lbCounts.map(({ st, n }) => (
                      <ListItem key={st}>
                        <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                          <FlexItem style={{ minWidth: 120 }}>
                            <OpStatus status={st} />
                          </FlexItem>
                          <FlexItem>
                            <b>{n}</b>
                          </FlexItem>
                        </Flex>
                      </ListItem>
                    ))}
                  </List>
                )}
              </CardBody>
            </Card>
          </GridItem>
          <GridItem span={12}>
            <Card className="ovn-card-accent" data-testid="card-topology">
              <CardTitle>
                <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }}>
                  <span>{t('dash.topology')}</span>
                  <Link to="/topology" style={{ fontSize: 13, fontWeight: 400 }}>
                    {t('dash.openTopology')}
                  </Link>
                </Flex>
              </CardTitle>
              <CardBody>
                <p className="ovn-muted" style={{ fontSize: 12, marginBottom: 4 }}>
                  {t('topo.mini')}
                </p>
                {topology && <TopologyGraph topology={topology} compact height={340} onSelect={(id) => id && navigate(`/topology?focus=${encodeURIComponent(id)}`)} />}
              </CardBody>
            </Card>
          </GridItem>
        </Grid>
      </PageSection>
    </>
  );
}

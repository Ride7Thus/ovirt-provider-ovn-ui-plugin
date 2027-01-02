// Seed scenarios. Built through the same handlers the API uses, so the
// seeded state obeys the same rules as anything the UI creates.
//
// Default: two external (physical) networks, four overlay networks with a
// subnet and "staging" without one, security groups with rules, three routers,
// VMs with their NICs (ports as the engine creates them: name = NIC name,
// device_id = vNIC id; the vNIC ids derive from the VM id, so that the other
// seeded ids stay as they were), the port "reserved-vip" without VM, floating IPs and the
// load balancers of lb.ts.
//
// The others are the default one with a difference: "no-lb" without the load
// balancer API, "no-gateway-chassis" without a gateway chassis, "provider-1.5"
// without extraroute-atomic (routes only through PUT /routers/{id}).
// "dns": the default with the dns-integration extension; web-tier has the
// domain prod.example.org., and the engine gives the VM ports the VM name as
// dns_name (in all networks, named in DNS only in web-tier).
import { networkHandlers as N } from './network';
import { seedLoadBalancers } from './lb';
import type { Session } from './state';

export const SCENARIOS = ['default', 'empty', 'no-lb', 'no-gateway-chassis', 'provider-1.5', 'dns'] as const;
export type Scenario = (typeof SCENARIOS)[number];

 
function call(s: Session, op: string, body: any = {}, params: Record<string, string> = {}): any {
  const res = N[op](s, { params, query: {}, body });
  return res.body;
}

export function seed(s: Session, scenario: string): void {
  if (scenario === 'empty') return;
  if (scenario === 'no-lb') s.lbEnabled = false;
  if (scenario === 'no-gateway-chassis') s.gatewayChassis = false;
  if (scenario === 'provider-1.5') s.atomicRoutes = false;
  if (scenario === 'dns') s.dnsEnabled = true;
  seedDefault(s);
}

function net(s: Session, name: string, extra: Record<string, unknown> = {}) {
  return call(s, 'createNetwork', { network: { name, ...extra } }).network;
}

function subnet(s: Session, network_id: string, name: string, cidr: string, gateway_ip?: string, extra: Record<string, unknown> = {}) {
  const ip_version = cidr.includes(':') ? 6 : 4;
  return call(s, 'createSubnet', { subnet: { network_id, name, cidr, ip_version, ...(gateway_ip ? { gateway_ip } : {}), ...extra } }).subnet;
}

function seedDefault(s: Session) {
  const ext1 = net(s, 'external-flat', { 'provider:network_type': 'flat', 'provider:physical_network': 'physnet-ext', mtu: 1500 });
  const ext1s = subnet(s, ext1.id, 'external-flat-subnet', '203.0.113.0/24', '203.0.113.1', { dns_nameservers: ['203.0.113.53'] });
  const ext2 = net(s, 'public-vlan100', { 'provider:network_type': 'vlan', 'provider:physical_network': 'physnet-dc', 'provider:segmentation_id': 100, mtu: 1500 });
  const ext2s = subnet(s, ext2.id, 'public-vlan100-subnet', '198.51.100.0/24', '198.51.100.1');

  const web = net(s, 'web-tier', { port_security_enabled: true, ...(s.dnsEnabled ? { dns_domain: 'prod.example.org.' } : {}) });
  const webS = subnet(s, web.id, 'web-subnet', '10.10.1.0/24', '10.10.1.1', { dns_nameservers: ['10.10.0.53', '1.1.1.1'] });
  const app = net(s, 'app-tier', { port_security_enabled: true });
  const appS = subnet(s, app.id, 'app-subnet', '10.10.2.0/24', '10.10.2.1', { dns_nameservers: ['10.10.0.53'] });
  const db = net(s, 'db-tier', { port_security_enabled: true, mtu: 1400 });
  const dbS = subnet(s, db.id, 'db-subnet', '10.10.3.0/24', '10.10.3.1');
  const lab = net(s, 'dev-lab');
  const labS = subnet(s, lab.id, 'dev-lab-v6', 'fd00:5::/64', 'fd00:5::1', { ipv6_address_mode: 'dhcpv6-stateless' });
  net(s, 'staging');

  const sgs = [...s.securityGroups.values()];
  const sgWeb = call(s, 'createSecurityGroup', { security_group: { name: 'web-sg', description: 'HTTP/HTTPS and SSH from anywhere' } }).security_group;
  const sgApp = call(s, 'createSecurityGroup', { security_group: { name: 'app-sg', description: 'App port from the web tier' } }).security_group;
  const sgDb = call(s, 'createSecurityGroup', { security_group: { name: 'db-sg', description: 'PostgreSQL from the app tier' } }).security_group;
  const rule = (security_group_id: string, b: Record<string, unknown>) =>
    call(s, 'createSecurityGroupRule', { security_group_rule: { security_group_id, direction: 'ingress', ethertype: 'IPv4', ...b } });
  for (const port of [80, 443]) rule(sgWeb.id, { protocol: 'tcp', port_range_min: port, port_range_max: port, remote_ip_prefix: '0.0.0.0/0', description: port === 80 ? 'HTTP' : 'HTTPS' });
  rule(sgWeb.id, { protocol: 'tcp', port_range_min: 22, port_range_max: 22, remote_ip_prefix: '192.0.2.0/24', description: 'SSH from the office' });
  rule(sgWeb.id, { protocol: 'icmp', remote_ip_prefix: '0.0.0.0/0', description: 'Ping' });
  rule(sgApp.id, { protocol: 'tcp', port_range_min: 8080, port_range_max: 8080, remote_group_id: sgWeb.id, description: 'App from web' });
  rule(sgDb.id, { protocol: 'tcp', port_range_min: 5432, port_range_max: 5432, remote_group_id: sgApp.id, description: 'PostgreSQL from app' });
  rule(sgDb.id, { protocol: 'tcp', port_range_min: 5432, port_range_max: 5432, ethertype: 'IPv6', remote_ip_prefix: 'fd00:5::/64', description: 'PostgreSQL from the lab' });
  void sgs;

  const edge = call(s, 'createRouter', {
    router: { name: 'edge-router', external_gateway_info: { network_id: ext1.id, enable_snat: true, external_fixed_ips: [{ subnet_id: ext1s.id, ip_address: '203.0.113.10' }] } },
  }).router;
  call(s, 'addRouterInterface', { subnet_id: webS.id }, { router_id: edge.id });
  call(s, 'addRouterInterface', { subnet_id: appS.id }, { router_id: edge.id });
  const core = call(s, 'createRouter', {
    router: {
      name: 'core-router',
      external_gateway_info: { network_id: ext2.id, enable_snat: false, external_fixed_ips: [{ subnet_id: ext2s.id, ip_address: '198.51.100.2' }] },
      routes: [{ destination: '192.168.100.0/24', nexthop: '10.10.3.254' }],
    },
  }).router;
  call(s, 'addRouterInterface', { subnet_id: dbS.id }, { router_id: core.id });
  const labR = call(s, 'createRouter', { router: { name: 'lab-router', admin_state_up: false } }).router;
  call(s, 'addRouterInterface', { subnet_id: labS.id }, { router_id: labR.id });

  const hosts = ['host-01.lab.local', 'host-02.lab.local', 'host-03.lab.local'];
  const vm = (name: string, status: 'up' | 'down', cluster: string, nics: [string, string[]][]) => {
    const id = s.uuid();
    const host = status === 'up' ? hosts[s.vms.size % hosts.length] : undefined;
    const nicIds = nics.map((_n, i) => `${id.slice(0, 24)}${String(i + 1).padStart(12, '0')}`);
    s.vms.set(id, { id, name, status, cluster, host, nics: nicIds });
    const ports = nics.map(([networkId, sg], i) => {
      const port = call(s, 'createPort', {
        port: {
          network_id: networkId,
          name: `nic${i + 1}`,
          device_id: nicIds[i],
          device_owner: 'oVirt',
          admin_state_up: true,
          ...(sg.length ? { security_groups: sg } : {}),
          ...(host ? { 'binding:host_id': host } : {}),
          ...(s.dnsEnabled ? { dns_name: name } : {}),
        },
      }).port;
      s.ports.get(port.id)!.up = status === 'up';
      return port;
    });
    return { id, ports };
  };
  const web1 = vm('web-01', 'up', 'Production', [[web.id, [sgWeb.id]]]);
  const web2 = vm('web-02', 'up', 'Production', [[web.id, [sgWeb.id]]]);
  vm('web-03', 'up', 'Production', [[web.id, [sgWeb.id]]]);
  vm('web-04', 'up', 'Production', [[web.id, [sgWeb.id]]]);
  vm('app-01', 'up', 'Production', [[app.id, [sgApp.id]], [db.id, [sgDb.id]]]);
  vm('app-02', 'up', 'Production', [[app.id, [sgApp.id]]]);
  vm('app-03', 'up', 'Production', [[app.id, [sgApp.id]]]);
  const db1 = vm('db-01', 'up', 'Production', [[db.id, [sgDb.id]]]);
  vm('db-02', 'up', 'Production', [[db.id, [sgDb.id]]]);
  vm('lab-01', 'up', 'Lab', [[lab.id, []]]);
  vm('lab-02', 'down', 'Lab', [[lab.id, []]]);
  const bastion = vm('bastion', 'up', 'Production', [[web.id, [sgWeb.id]]]);
  call(s, 'createPort', { port: { network_id: app.id, name: 'reserved-vip', fixed_ips: [{ ip_address: '10.10.2.250' }] } });

  const fip = (network: string, port_id: string | null, description: string, floating_ip_address?: string) =>
    call(s, 'createFloatingIp', { floatingip: { floating_network_id: network, description, ...(port_id ? { port_id } : {}), ...(floating_ip_address ? { floating_ip_address } : {}) } });
  if (s.gatewayChassis) {
    fip(ext1.id, web1.ports[0].id, 'web-01 public', '203.0.113.21');
    fip(ext1.id, web2.ports[0].id, 'web-02 public', '203.0.113.22');
    fip(ext1.id, bastion.ports[0].id, 'SSH bastion', '203.0.113.30');
    fip(ext2.id, db1.ports[0].id, 'DB replication endpoint', '198.51.100.40');
  }
  fip(ext1.id, null, 'reserved', '203.0.113.99');

  if (s.lbEnabled) seedLoadBalancers(s, { webS, appS, dbS, ext2 });
  call(s, 'updateNetwork', { network: { ovn_metadata_enabled: true } }, { network_id: app.id });
}

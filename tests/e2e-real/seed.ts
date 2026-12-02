// globalSetup of e2e-real: a small but complete installation in the real
// provider, created through the contract proxy (so the seed traffic is
// validated as well). The OVN databases start empty with every compose run.
// Dynamic port addresses are assigned by ovn-northd shortly after a port is
// created, so the seed waits for them.
import { VMS } from './vms';

const BASE = 'http://127.0.0.1:9000';
const TOKEN = 'e2e-real-seed';

async function call(api: string, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`${BASE}/${api}/${api === 'lb' ? 'v2' : 'v2.0'}${path}`, {
    method,
    headers: { 'x-auth-token': TOKEN, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`seed: ${method} ${path} -> ${r.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}

const vnic = (name: string) => VMS.find((v) => v.name === name)!.nic;

export default async function seed() {
  const existing = (await call('network', 'GET', '/networks')).networks;
  if (existing.length) {
    console.log(`seed: provider already has ${existing.length} networks, skipping`);
    return;
  }
  const net = async (name: string, extra: object = {}) => (await call('network', 'POST', '/networks', { network: { name, ...extra } })).network;
  const subnet = async (network_id: string, name: string, cidr: string, gateway_ip: string) =>
    (await call('network', 'POST', '/subnets', { subnet: { network_id, name, cidr, ip_version: 4, gateway_ip, dns_nameservers: ['10.10.0.53'] } })).subnet;

  const ext = await net('external-flat', { 'provider:network_type': 'flat', 'provider:physical_network': 'physnet-ext', mtu: 1500 });
  const extS = await subnet(ext.id, 'external-flat-subnet', '203.0.113.0/24', '203.0.113.1');
  const web = await net('web-tier', { port_security_enabled: true });
  const webS = await subnet(web.id, 'web-subnet', '10.10.1.0/24', '10.10.1.1');
  const app = await net('app-tier');
  const appS = await subnet(app.id, 'app-subnet', '10.10.2.0/24', '10.10.2.1');
  await net('staging');

  const router = (
    await call('network', 'POST', '/routers', {
      router: { name: 'edge-router', admin_state_up: true, external_gateway_info: { network_id: ext.id, enable_snat: true, external_fixed_ips: [{ subnet_id: extS.id, ip_address: '203.0.113.10' }] } },
    })
  ).router;
  await call('network', 'PUT', `/routers/${router.id}/add_router_interface`, { subnet_id: webS.id });
  await call('network', 'PUT', `/routers/${router.id}/add_router_interface`, { subnet_id: appS.id });

  const sg = (await call('network', 'POST', '/security-groups', { security_group: { name: 'web-sg', description: 'HTTP from anywhere' } })).security_group;
  await call('network', 'POST', '/security-group-rules', {
    security_group_rule: { security_group_id: sg.id, direction: 'ingress', ethertype: 'IPv4', protocol: 'tcp', port_range_min: 80, port_range_max: 80, remote_ip_prefix: '0.0.0.0/0', description: 'HTTP' },
  });

  const withAddress = async (id: string) => {
    for (let i = 0; i < 50; i++) {
      const p = (await call('network', 'GET', `/ports/${id}`)).port;
      if (p.fixed_ips[0]?.ip_address) return p;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`seed: port ${id} got no address`);
  };
  const port = async (network_id: string, vmName: string, extra: object = {}) =>
    withAddress(
      (await call('network', 'POST', '/ports', { port: { network_id, name: 'nic1', device_id: vnic(vmName), device_owner: 'oVirt', admin_state_up: true, ...extra } })).port.id,
    );
  const web01 = await port(web.id, 'web-01', { security_groups: [sg.id] });
  const web02 = await port(web.id, 'web-02', { security_groups: [sg.id] });
  await port(app.id, 'app-01');
  await port(app.id, 'app-02');

  await call('network', 'POST', '/floatingips', { floatingip: { floating_network_id: ext.id, floating_ip_address: '203.0.113.21', port_id: web01.id, description: 'web-01 public' } });
  await call('network', 'POST', '/floatingips', { floatingip: { floating_network_id: ext.id, floating_ip_address: '203.0.113.99', description: 'reserved' } });

  await call('lb', 'POST', '/lbaas/loadbalancers', {
    loadbalancer: {
      name: 'web-lb',
      description: 'Web frontend',
      vip_subnet_id: webS.id,
      listeners: [
        {
          name: 'http',
          protocol: 'TCP',
          protocol_port: 80,
          default_pool: {
            name: 'web-http',
            protocol: 'TCP',
            lb_algorithm: 'SOURCE_IP_PORT',
            members: [web01, web02].map((p, i) => ({ name: `web-0${i + 1}`, address: p.fixed_ips[0].ip_address, protocol_port: 80 })),
            healthmonitor: { type: 'TCP', delay: 5, timeout: 3, max_retries: 3 },
          },
        },
      ],
    },
  });
  console.log('seed: done');
}

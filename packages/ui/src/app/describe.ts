import type { EngineVm, FloatingIp, Network, Port, Router } from '@ovn-ui/shared';
import type { T } from '../i18n';
import { FLOATING_IP, isLocalnetPort, LB_HM_PREFIX, LB_VIP, ROUTER_GATEWAY, ROUTER_INTERFACE } from './data';

export function networkType(n: Network, t: T): string {
  const type = n['provider:network_type'];
  if (type === 'vlan') return `${t('net.typeVlan', { id: n['provider:segmentation_id'] ?? '?' })} · ${n['provider:physical_network']}`;
  if (type === 'flat') return `${t('net.typeFlat')} · ${n['provider:physical_network']}`;
  return t('net.typeOverlay');
}

export function isPhysical(n: Network): boolean {
  return !!n['provider:network_type'];
}

export interface OwnerCtx {
  vms: Map<string, EngineVm>;
  routers: Map<string, Router>;
  fips: Map<string, FloatingIp>;
  networks?: Map<string, Network>;
}

/** Human readable owner of a port: VM name, router, floating IP, load balancer. */
export function portOwner(p: Port, ctx: OwnerCtx, t: T): { kind: 'vm' | 'router' | 'gateway' | 'fip' | 'lb' | 'lbhm' | 'localnet' | 'other' | 'none'; label: string; link?: string } {
  const owner = p.device_owner ?? '';
  if (isLocalnetPort(p)) {
    const n = ctx.networks?.get(p.network_id);
    return { kind: 'localnet', label: t('port.ownerLocalnet', { physnet: n?.['provider:physical_network'] ?? '' }), link: `/networks/${p.network_id}` };
  }
  const id = p.device_id ?? '';
  if (owner === ROUTER_INTERFACE || owner === ROUTER_GATEWAY) {
    const r = ctx.routers.get(id);
    const name = r?.name || id.slice(0, 8);
    return { kind: owner === ROUTER_GATEWAY ? 'gateway' : 'router', label: t(owner === ROUTER_GATEWAY ? 'port.ownerGateway' : 'port.ownerRouter', { name }), link: r ? `/routers/${r.id}` : undefined };
  }
  if (owner === FLOATING_IP) {
    const f = ctx.fips.get(id);
    return { kind: 'fip', label: t('port.ownerFip', { ip: f?.floating_ip_address ?? p.fixed_ips[0]?.ip_address ?? '' }), link: f ? `/floating-ips/${f.id}` : undefined };
  }
  if (owner === LB_VIP) return { kind: 'lb', label: t('port.ownerLb'), link: id.startsWith('lb-') ? `/load-balancers/${id.slice(3)}` : undefined };
  if (owner.startsWith(LB_HM_PREFIX)) return { kind: 'lbhm', label: t('port.ownerLbHm') };
  const vm = ctx.vms.get(id);
  if (vm) return { kind: 'vm', label: vm.name };
  if (id) return { kind: 'other', label: id };
  return { kind: 'none', label: '' };
}

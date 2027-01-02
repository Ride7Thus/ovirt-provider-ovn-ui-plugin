// Data hooks: one query per provider collection, shared by all pages.
// Lists are small (no paging in the provider), so pages filter on the client.
// The contract documents list filters in prose only, so filtered queries are
// not typed.
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { DNS_EXTENSION, nextFreeIp, parseCidr, type EngineVm, type FloatingIp, type HealthMonitor, type Listener, type LoadBalancer, type Network, type Pool, type Port, type Router, type SecurityGroup, type Subnet } from '@ovn-ui/shared';
import { useApi, useAuth } from './auth';
import { useAutoRefresh } from './refresh';
import { useNotify } from '../components/Notifications';

export const keys = {
  networks: ['network', 'networks'] as const,
  subnets: ['network', 'subnets'] as const,
  ports: ['network', 'ports'] as const,
  routers: ['network', 'routers'] as const,
  floatingips: ['network', 'floatingips'] as const,
  securityGroups: ['network', 'security-groups'] as const,
  vms: ['engine', 'vms'] as const,
};

function useList<T>(key: QueryKey, fn: () => Promise<T[]>) {
  const { interval } = useAutoRefresh();
  return useQuery({ queryKey: key, queryFn: fn, refetchInterval: interval });
}

export function useNetworks() {
  const api = useApi();
  return useList<Network>(keys.networks, async () => (await api.network.GET('/networks')).data!.networks);
}
export function useSubnets() {
  const api = useApi();
  return useList<Subnet>(keys.subnets, async () => (await api.network.GET('/subnets')).data!.subnets);
}
export function usePorts() {
  const api = useApi();
  return useList<Port>(keys.ports, async () => (await api.network.GET('/ports')).data!.ports);
}
export function useRouters() {
  const api = useApi();
  return useList<Router>(keys.routers, async () => (await api.network.GET('/routers')).data!.routers);
}
export function useFloatingIps() {
  const api = useApi();
  return useList<FloatingIp>(keys.floatingips, async () => (await api.network.GET('/floatingips')).data!.floatingips);
}
/** GET /extensions, once: what the provider supports does not change while the page is open. */
export function useExtensions() {
  const api = useApi();
  return useQuery({ queryKey: ['network', 'extensions'], queryFn: async () => (await api.network.GET('/extensions')).data!.extensions, staleTime: Infinity });
}

/**
 * Whether routes can be added and removed on the server (extraroute-atomic,
 * provider 1.6.0). Without it a change reads the router and PUTs all routes.
 */
export function useAtomicRoutes(): boolean {
  return useExtensions().data?.some((x) => x.alias === 'extraroute-atomic') ?? false;
}

/** Whether networks and ports have DNS names (dns-integration, provider 1.6.0 with [NETWORK] ovn-dns-enabled). */
export function useDnsAvailable(): boolean {
  return useExtensions().data?.some((x) => x.alias === DNS_EXTENSION) ?? false;
}

export function useSecurityGroups() {
  const api = useApi();
  return useList<SecurityGroup>(keys.securityGroups, async () => (await api.network.GET('/security-groups')).data!.security_groups);
}

/**
 * VMs from the engine (names for ports' device_id). byId has each VM under
 * its own id and under the ids of its vNICs: ports the engine creates carry
 * the vNIC id, ports made in this UI the VM id. Optional: errors leave the
 * map empty.
 */
export function useVms() {
  const { state } = useAuth();
  const token = state.status === 'ready' ? state.token : '';
  const { interval } = useAutoRefresh();
  const q = useQuery({
    queryKey: [...keys.vms, token],
    queryFn: async (): Promise<EngineVm[]> => {
      const r = await fetch('./api/engine/vms', { headers: { 'X-Auth-Token': token } });
      if (!r.ok) throw new Error(`engine: HTTP ${r.status}`);
      return (await r.json()).vms;
    },
    retry: false,
    refetchInterval: interval ? interval * 3 : false,
  });
  const byId = new Map<string, EngineVm>((q.data ?? []).flatMap((v) => [v.id, ...(v.nics ?? [])].map((id) => [id, v] as const)));
  return { ...q, byId };
}

/**
 * Mutation with toast on success, invalidating the given collections.
 * Errors are returned to the caller (dialogs show them inline).
 */
export function useApiMutation<A, R>(
  fn: (args: A) => Promise<R>,
  opts: { invalidate: QueryKey[]; success?: (args: A, result: R) => string },
) {
  const qc = useQueryClient();
  const notify = useNotify();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result, args) => {
      await Promise.all(opts.invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      if (opts.success) notify.success(opts.success(args, result));
    },
  });
}

/** Lookup helpers used by several pages. */
export function indexBy<T extends { id: string }>(items: T[] | undefined): Map<string, T> {
  return new Map((items ?? []).map((i) => [i.id, i]));
}

export const ROUTER_INTERFACE = 'network:router_interface';
export const ROUTER_GATEWAY = 'network:router_gateway';
export const FLOATING_IP = 'network:floatingip';
export const LB_VIP = 'Octavia';
export const LB_HM_PREFIX = 'ovn-lb-hm';

/** Any spelling of "default" (case, _ - . and spaces ignored): reserved for the Default security group (provider 1.3.1). */
export function isDefaultSgName(name: string): boolean {
  return name.replace(/[\s_.-]/g, '').toLowerCase() === 'default';
}

/** The localnet port the provider creates on a physical network (no owner, MAC "unknown"). */
export function isLocalnetPort(p: Port): boolean {
  return p.name === 'localnet_port' && !p.device_owner;
}

/** Ports the provider creates for itself (router, gateway, floating IP, load balancer). */
export function isServicePort(p: Port): boolean {
  const o = p.device_owner ?? '';
  return o === ROUTER_INTERFACE || o === ROUTER_GATEWAY || o === FLOATING_IP || o === LB_VIP || o.startsWith(LB_HM_PREFIX) || isLocalnetPort(p);
}

/** Router id -> subnets attached as interfaces, derived from router_interface ports. */
export function routerInterfaces(ports: Port[] | undefined) {
  return (ports ?? [])
    .filter((p) => p.device_owner === ROUTER_INTERFACE && p.device_id)
    .map((p) => ({ routerId: p.device_id!, port: p, subnetId: p.fixed_ips[0]?.subnet_id ?? null, ip: p.fixed_ips[0]?.ip_address ?? null, networkId: p.network_id }));
}

/**
 * One resource by id (GET /<collection>/{id}) for details pages; the list
 * entry is used as placeholder so the page renders at once.
 */
function useOne<T extends { id: string }>(
  key: readonly string[],
  id: string | undefined,
  list: T[] | undefined,
  fn: (id: string) => Promise<T>,
): { data: T | undefined; isLoading: boolean; error: unknown } {
  const { interval } = useAutoRefresh();
  const placeholder: T | undefined = list?.find((x) => x.id === id);
  const q = useQuery<T>({
    queryKey: [...key, 'one', id],
    queryFn: () => fn(id!),
    enabled: !!id,
    placeholderData: placeholder as never,
    refetchInterval: interval,
    retry: false,
  });
  return { data: q.data as T | undefined, isLoading: q.isLoading, error: q.error };
}

export function useNetwork(id: string | undefined) {
  const api = useApi();
  const list = useQueryClient().getQueryData<Network[]>(keys.networks);
  return useOne(keys.networks, id, list, async (network_id) => (await api.network.GET('/networks/{network_id}', { params: { path: { network_id } } })).data!.network);
}
export function useSubnet(id: string | undefined) {
  const api = useApi();
  const list = useQueryClient().getQueryData<Subnet[]>(keys.subnets);
  return useOne(keys.subnets, id, list, async (subnet_id) => (await api.network.GET('/subnets/{subnet_id}', { params: { path: { subnet_id } } })).data!.subnet);
}
export function usePort(id: string | undefined) {
  const api = useApi();
  const list = useQueryClient().getQueryData<Port[]>(keys.ports);
  return useOne(keys.ports, id, list, async (port_id) => (await api.network.GET('/ports/{port_id}', { params: { path: { port_id } } })).data!.port);
}
export function useRouter(id: string | undefined) {
  const api = useApi();
  const list = useQueryClient().getQueryData<Router[]>(keys.routers);
  return useOne(keys.routers, id, list, async (router_id) => (await api.network.GET('/routers/{router_id}', { params: { path: { router_id } } })).data!.router);
}

/** Next free address of a subnet for the UI's pre-filled values (gateway IPs, static IPs). */
export function freeIpIn(subnet: Subnet | undefined, ports: Port[] | undefined, taken: Iterable<string> = []): string {
  if (!subnet) return '';
  const c = parseCidr(subnet.cidr);
  if (!c) return '';
  const used = (ports ?? []).flatMap((p) => p.fixed_ips.map((f) => f.ip_address ?? '')).concat(subnet.gateway_ip ? [subnet.gateway_ip] : [], [...taken]);
  return nextFreeIp(c, used) ?? '';
}
export function useSecurityGroup(id: string | undefined) {
  const api = useApi();
  const list = useQueryClient().getQueryData<SecurityGroup[]>(keys.securityGroups);
  return useOne(keys.securityGroups, id, list, async (security_group_id) => (await api.network.GET('/security-groups/{security_group_id}', { params: { path: { security_group_id } } })).data!.security_group);
}
/** Rules of one group via GET /security-group-rules?security_group_id=<id> (the list filter). */
export function useSgRules(sgId: string | undefined) {
  const api = useApi();
  const { interval } = useAutoRefresh();
  return useQuery({
    queryKey: [...keys.securityGroups, 'rules', sgId],
    enabled: !!sgId,
    refetchInterval: interval,
    queryFn: async () =>
      (await api.network.GET('/security-group-rules', { params: { query: { security_group_id: sgId } } } as { params: object })).data!.security_group_rules,
  });
}
export function useFloatingIp(id: string | undefined) {
  const api = useApi();
  const list = useQueryClient().getQueryData<FloatingIp[]>(keys.floatingips);
  return useOne(keys.floatingips, id, list, async (floatingip_id) => (await api.network.GET('/floatingips/{floatingip_id}', { params: { path: { floatingip_id } } })).data!.floatingip);
}

export const lbKeys = {
  all: ['lb'] as const,
  loadbalancers: ['lb', 'loadbalancers'] as const,
  listeners: ['lb', 'listeners'] as const,
  pools: ['lb', 'pools'] as const,
  healthmonitors: ['lb', 'healthmonitors'] as const,
};

export function useLoadBalancers() {
  const api = useApi();
  return useList<LoadBalancer>(lbKeys.loadbalancers, async () => (await api.lb.GET('/lbaas/loadbalancers')).data!.loadbalancers);
}
export function useListeners() {
  const api = useApi();
  return useList<Listener>(lbKeys.listeners, async () => (await api.lb.GET('/lbaas/listeners')).data!.listeners);
}
export function usePools() {
  const api = useApi();
  return useList<Pool>(lbKeys.pools, async () => (await api.lb.GET('/lbaas/pools')).data!.pools);
}
export function useHealthMonitors() {
  const api = useApi();
  return useList<HealthMonitor>(lbKeys.healthmonitors, async () => (await api.lb.GET('/lbaas/healthmonitors')).data!.healthmonitors);
}
export function useLoadBalancer(id: string | undefined) {
  const api = useApi();
  const list = useQueryClient().getQueryData<LoadBalancer[]>(lbKeys.loadbalancers);
  return useOne(lbKeys.loadbalancers, id, list, async (loadbalancer_id) => (await api.lb.GET('/lbaas/loadbalancers/{loadbalancer_id}', { params: { path: { loadbalancer_id } } })).data!.loadbalancer as LoadBalancer);
}
export function useMembers(poolId: string | undefined) {
  const api = useApi();
  const { interval } = useAutoRefresh();
  return useQuery({
    queryKey: [...lbKeys.pools, poolId, 'members'],
    enabled: !!poolId,
    refetchInterval: interval,
    queryFn: async () => (await api.lb.GET('/lbaas/pools/{pool_id}/members', { params: { path: { pool_id: poolId! } } })).data!.members,
  });
}
export function useLbStatus(id: string | undefined) {
  const api = useApi();
  const { interval } = useAutoRefresh();
  return useQuery({
    queryKey: [...lbKeys.loadbalancers, id, 'status'],
    enabled: !!id,
    refetchInterval: interval,
    queryFn: async () => (await api.lb.GET('/lbaas/loadbalancers/{loadbalancer_id}/status', { params: { path: { loadbalancer_id: id! } } })).data!,
  });
}

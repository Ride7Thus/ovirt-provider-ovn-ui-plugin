// Fake engine REST API in the engine JSON format: GET /ovirt-engine/api/vms,
// /clusters and /hosts. Like the engine without ?follow, a VM refers to its
// cluster and host by id and href only.
import type { Session } from './state';

const API = '/ovirt-engine/api';
const ref = (kind: string, id: string) => ({ id, href: `${API}/${kind}/${id}` });

export function engineVms(s: Session) {
  return {
    vm: [...s.vms.values()].map((v) => ({
      id: v.id,
      href: `${API}/vms/${v.id}`,
      name: v.name,
      status: v.status,
      cluster: ref('clusters', `cluster-${v.cluster}`),
      ...(v.host ? { host: ref('hosts', `host-${v.host}`) } : {}),
    })),
  };
}

export function engineClusters(s: Session) {
  const names = [...new Set([...s.vms.values()].map((v) => v.cluster))].sort();
  return { cluster: names.map((n) => ({ ...ref('clusters', `cluster-${n}`), name: n })) };
}

export function engineHosts(s: Session) {
  const names = [...new Set([...s.vms.values()].flatMap((v) => (v.host ? [v.host] : [])))].sort();
  return { host: names.map((n) => ({ ...ref('hosts', `host-${n}`), name: n })) };
}

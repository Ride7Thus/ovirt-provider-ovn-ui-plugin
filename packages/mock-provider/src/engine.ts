// Fake engine REST API: GET /ovirt-engine/api/vms in the engine JSON format.
import type { Session } from './state';

export function engineVms(s: Session) {
  return {
    vm: [...s.vms.values()].map((v) => ({
      id: v.id,
      name: v.name,
      status: v.status,
      cluster: { id: `cluster-${v.cluster}`, name: v.cluster },
      ...(v.host ? { host: { id: `host-${v.host}`, name: v.host } } : {}),
    })),
  };
}

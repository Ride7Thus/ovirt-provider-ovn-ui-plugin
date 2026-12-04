// Addresses the provider reported as taken although no listed port has them,
// such as the IP of a network's metadata port (provider 1.3.0, not in GET
// /ports). Learned from "already in use" errors, kept per network for the
// session, so the address fields flag them before the next request.
import { useSyncExternalStore } from 'react';

const taken = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();

export function rememberTakenIp(networkId: string, ip: string) {
  const cur = taken.get(networkId) ?? EMPTY;
  if (cur.has(ip)) return;
  taken.set(networkId, new Set([...cur, ip]));
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useTakenIps(networkId: string | undefined): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => (networkId && taken.get(networkId)) || EMPTY);
}

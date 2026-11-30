import { useQuery } from '@tanstack/react-query';
import type { Capabilities } from '@ovn-ui/shared';
import { useAuth } from './auth';

export function useCapabilities() {
  const { state } = useAuth();
  const token = state.status === 'ready' ? state.token : '';
  return useQuery({
    queryKey: ['capabilities', token],
    queryFn: async (): Promise<Capabilities> => {
      const r = await fetch('./api/capabilities', { headers: token ? { 'X-Auth-Token': token } : {} });
      if (!r.ok) throw new Error(`capabilities: HTTP ${r.status}`);
      return r.json();
    },
    staleTime: 60_000,
  });
}

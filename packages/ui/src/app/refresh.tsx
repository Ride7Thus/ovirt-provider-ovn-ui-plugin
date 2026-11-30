// Auto refresh of the lists (10 s), switchable in the toolbar and remembered.
// ?autorefresh=0 disables it (screenshots).
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

const KEY = 'ovn-ui.autorefresh';
const INTERVAL_MS = 10_000;

const Ctx = createContext<{ enabled: boolean; setEnabled(v: boolean): void; interval: number | false }>({
  enabled: false,
  setEnabled: () => {},
  interval: false,
});

export function AutoRefreshProvider({ children }: { children: ReactNode }) {
  const forcedOff = new URLSearchParams(window.location.search).get('autorefresh') === '0';
  const [enabled, setEnabledState] = useState(() => !forcedOff && localStorage.getItem(KEY) !== '0');
  const value = useMemo(
    () => ({
      enabled,
      setEnabled: (v: boolean) => {
        localStorage.setItem(KEY, v ? '1' : '0');
        setEnabledState(v);
      },
      interval: enabled ? INTERVAL_MS : (false as const),
    }),
    [enabled],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAutoRefresh() {
  return useContext(Ctx);
}

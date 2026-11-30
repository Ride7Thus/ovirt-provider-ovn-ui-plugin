import { Alert, AlertActionCloseButton, AlertGroup } from '@patternfly/react-core';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface Toast {
  id: number;
  variant: 'success' | 'danger' | 'info' | 'warning';
  title: string;
}

const Ctx = createContext<{ success(t: string): void; error(t: string): void; info(t: string): void }>({
  success: () => {},
  error: () => {},
  info: () => {},
});

let nextId = 1;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((variant: Toast['variant'], title: string) => {
    const id = nextId++;
    setToasts((t) => [...t, { id, variant, title }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);
  const api = useMemo(
    () => ({ success: (t: string) => push('success', t), error: (t: string) => push('danger', t), info: (t: string) => push('info', t) }),
    [push],
  );
  return (
    <Ctx.Provider value={api}>
      {children}
      <AlertGroup isToast isLiveRegion data-testid="toasts">
        {toasts.map((t) => (
          <Alert
            key={t.id}
            variant={t.variant}
            title={t.title}
            actionClose={<AlertActionCloseButton onClose={() => setToasts((x) => x.filter((y) => y.id !== t.id))} />}
          />
        ))}
      </AlertGroup>
    </Ctx.Provider>
  );
}

export function useNotify() {
  return useContext(Ctx);
}

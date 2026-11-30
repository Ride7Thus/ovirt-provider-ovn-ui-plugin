// Authentication.
//  - Embedded (iframe in WebAdmin, ?embedded=1): asks the OvnPlugin UI plugin
//    for the SSO token of the WebAdmin session via postMessage.
//  - Standalone: logs in through the Identity API (POST /tokens) and keeps the
//    token in sessionStorage.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createApi, type Api, type Access } from '@ovn-ui/shared';

const STORAGE_KEY = 'ovn-ui.token';
const HANDSHAKE_TIMEOUT_MS = 8000;

export type AuthState =
  | { status: 'waiting' }
  | { status: 'ready'; token: string }
  | { status: 'login' }
  | { status: 'error'; reason: 'no-token' };

interface AuthCtx {
  state: AuthState;
  embedded: boolean;
  api: Api;
  login(username: string, password: string): Promise<void>;
  logout(): void;
  retry(): void;
  /** Locale reported by WebAdmin (e.g. "ru_RU"), if any. */
  engineLocale: string | null;
}

const Ctx = createContext<AuthCtx | null>(null);

// The current token, read by the API client on every request. Module state
// (one AuthProvider per page) so that request middleware can read it outside
// of React rendering.
const tokenStore: { current: string | null } = { current: null };

export function isEmbedded(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (params.get('embedded') === '1') return true;
  try {
    return window.parent !== window;
  } catch {
    return true;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const embedded = useMemo(() => isEmbedded(), []);
  const [state, setState] = useState<AuthState>(() => {
    if (embedded) return { status: 'waiting' };
    const t = sessionStorage.getItem(STORAGE_KEY);
    return t ? { status: 'ready', token: t } : { status: 'login' };
  });
  const [engineLocale, setEngineLocale] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const setToken = useCallback((token: string | null) => {
    tokenStore.current = token;
    setState(token ? { status: 'ready', token } : embedded ? { status: 'error', reason: 'no-token' } : { status: 'login' });
  }, [embedded]);

  const requestToken = useCallback((type: 'ovn-ui:ready' | 'ovn-ui:token-request') => {
    // no secret in this message; the reply is accepted from the parent only
    window.parent.postMessage({ type }, '*');
  }, []);

  // embedded handshake
  useEffect(() => {
    if (!embedded) return;
    const onMessage = (ev: MessageEvent) => {
      // The OvnPlugin code runs in its own (hidden) iframe of WebAdmin, so the
      // reply comes from a sibling frame: accept same-origin frames of our parent.
      if (ev.origin !== window.location.origin) return;
      const src = ev.source as Window | null;
      let fromWebAdmin: boolean;
      try {
        fromWebAdmin = !!src && (src === window.parent || src.parent === window.parent);
      } catch {
        fromWebAdmin = false;
      }
      if (!fromWebAdmin) return;
      const msg = ev.data as { type?: string; token?: string; locale?: string } | null;
      if (msg?.type !== 'ovn-ui:token' || typeof msg.token !== 'string' || !msg.token) return;
      if (msg.locale) setEngineLocale(msg.locale);
      setToken(msg.token);
    };
    window.addEventListener('message', onMessage);
    requestToken('ovn-ui:ready');
    const timer = window.setTimeout(() => {
      if (!tokenStore.current) setState({ status: 'error', reason: 'no-token' });
    }, HANDSHAKE_TIMEOUT_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
  }, [embedded, attempt, requestToken, setToken]);

  const api = useMemo(
    () =>
      createApi({
        baseUrl: './',
        getToken: () => tokenStore.current ?? (embedded ? null : sessionStorage.getItem(STORAGE_KEY)),
        onUnauthorized: (status) => {
          if (status !== 403 && status !== 401) return;
          // the SSO token may have been renewed by WebAdmin
          if (embedded) requestToken('ovn-ui:token-request');
        },
      }),
    [embedded, requestToken],
  );

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await api.identity.POST('/tokens', { body: { auth: { passwordCredentials: { username, password } } } });
      const token = (res.data as Access | undefined)?.access.token.id;
      if (!token) throw new Error('No token in the response');
      sessionStorage.setItem(STORAGE_KEY, token);
      setToken(token);
    },
    [api, setToken],
  );

  const logout = useCallback(() => {
    sessionStorage.removeItem(STORAGE_KEY);
    setToken(null);
  }, [setToken]);

  const retry = useCallback(() => {
    setState({ status: 'waiting' });
    setAttempt((a) => a + 1);
  }, []);

  const value = useMemo(() => ({ state, embedded, api, login, logout, retry, engineLocale }), [state, embedded, api, login, logout, retry, engineLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

export function useApi(): Api {
  return useAuth().api;
}

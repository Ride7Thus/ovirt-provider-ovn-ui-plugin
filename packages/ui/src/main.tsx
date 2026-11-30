import '@patternfly/react-core/dist/styles/base.css';
import '@fontsource/open-sans/300.css';
import '@fontsource/open-sans/400.css';
import '@fontsource/open-sans/600.css';
import '@fontsource/open-sans/700.css';
import './styles/ovirt-theme.css';

import { StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@ovn-ui/shared';
import { App } from './app/App';
import { AuthProvider, useAuth } from './app/auth';
import { I18nProvider, normalizeLocale } from './i18n';
import { AutoRefreshProvider } from './app/refresh';
import { NotificationsProvider } from './components/Notifications';

const params = new URLSearchParams(window.location.search);
if (params.get('noanim') === '1') document.documentElement.classList.add('ovn-no-anim');

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 1,
      refetchOnWindowFocus: false,
      staleTime: 5_000,
    },
  },
});

function WithLocale({ children }: { children: ReactNode }) {
  const { engineLocale } = useAuth();
  const locale = normalizeLocale(params.get('locale') ?? engineLocale ?? navigator.language);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <I18nProvider locale={locale}>{children}</I18nProvider>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <WithLocale>
          <AutoRefreshProvider>
            <NotificationsProvider>
              <HashRouter>
                <App />
              </HashRouter>
            </NotificationsProvider>
          </AutoRefreshProvider>
        </WithLocale>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);

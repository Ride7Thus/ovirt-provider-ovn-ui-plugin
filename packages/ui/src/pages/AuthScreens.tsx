import { Bullseye, Button, EmptyState, EmptyStateActions, EmptyStateBody, EmptyStateFooter, EmptyStateHeader, EmptyStateIcon, Spinner } from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import { useAuth } from '../app/auth';
import { useT } from '../i18n';

export function WaitingForToken() {
  const { t } = useT();
  return (
    <Bullseye style={{ minHeight: '100vh' }} data-testid="auth-waiting">
      <EmptyState>
        <EmptyStateHeader titleText={t('auth.waiting')} headingLevel="h2" icon={<EmptyStateIcon icon={Spinner} />} />
      </EmptyState>
    </Bullseye>
  );
}

export function NoToken() {
  const { t } = useT();
  const { retry } = useAuth();
  return (
    <Bullseye style={{ minHeight: '100vh' }} data-testid="auth-error">
      <EmptyState>
        <EmptyStateHeader
          titleText={t('auth.noToken')}
          headingLevel="h2"
          icon={<EmptyStateIcon icon={ExclamationCircleIcon} color="var(--ovirt-red)" />}
        />
        <EmptyStateBody>{t('auth.noTokenHelp')}</EmptyStateBody>
        <EmptyStateFooter>
          <EmptyStateActions>
            <Button variant="primary" onClick={retry}>
              {t('auth.retry')}
            </Button>
          </EmptyStateActions>
        </EmptyStateFooter>
      </EmptyState>
    </Bullseye>
  );
}

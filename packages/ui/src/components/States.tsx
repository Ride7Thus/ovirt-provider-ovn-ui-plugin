import { Alert, AlertActionLink, Bullseye, EmptyState, EmptyStateBody, EmptyStateHeader, EmptyStateIcon, Spinner } from '@patternfly/react-core';
import { CubesIcon } from '@patternfly/react-icons';
import { ApiError, errorMessage } from '@ovn-ui/shared';
import { useT } from '../i18n';

export function Loading() {
  const { t } = useT();
  return (
    <Bullseye style={{ minHeight: 160 }}>
      <Spinner size="lg" aria-label={t('common.loading')} />
    </Bullseye>
  );
}

/** Provider error as a PatternFly alert: "<title> (<code>): <message>". */
export function ErrorAlert({ error, onRetry, title }: { error: unknown; onRetry?: () => void; title?: string }) {
  const { t } = useT();
  const status = error instanceof ApiError ? error.status : undefined;
  const heading = title ?? (status ? `${t('common.error')} ${status}${error instanceof ApiError && error.title ? ` — ${error.title}` : ''}` : t('common.error'));
  return (
    <Alert
      variant="danger"
      isInline
      title={heading}
      data-testid="error-alert"
      actionLinks={onRetry ? <AlertActionLink onClick={onRetry}>{t('common.retry')}</AlertActionLink> : undefined}
    >
      {errorMessage(error)}
    </Alert>
  );
}

export function ComingSoon({ title }: { title: string }) {
  const { t } = useT();
  return (
    <EmptyState>
      <EmptyStateHeader titleText={title} headingLevel="h2" icon={<EmptyStateIcon icon={CubesIcon} />} />
      <EmptyStateBody>{t('common.comingSoon')}</EmptyStateBody>
    </EmptyState>
  );
}

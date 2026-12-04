import { Alert, Button, Form, List, ListItem, Modal, ModalVariant } from '@patternfly/react-core';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, errorMessage } from '@ovn-ui/shared';
import { useT } from '../i18n';

function ProviderError({ error }: { error: unknown }) {
  const { t } = useT();
  if (error == null) return null;
  const title = error instanceof ApiError ? `${t('common.providerError')} (${error.status}${error.title ? ` ${error.title}` : ''})` : t('common.error');
  return (
    <Alert variant="danger" isInline title={title} style={{ marginBottom: 16 }} data-testid="dialog-error">
      {errorMessage(error)}
    </Alert>
  );
}

/** Thrown by an `onSubmit` that shows the provider error at its field: the dialog stays open without the alert. */
export class ShownInField extends Error {}

/**
 * WebAdmin-like dialog with a form. `onSubmit` runs the API calls; a thrown
 * provider error is shown inside the dialog and the dialog stays open.
 */
export function FormModal({
  id,
  title,
  isOpen,
  onClose,
  onSubmit,
  canSubmit = true,
  submitLabel,
  variant = 'medium',
  children,
}: {
  id: string;
  title: string;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: () => Promise<unknown>;
  canSubmit?: boolean;
  submitLabel?: string;
  variant?: 'small' | 'medium' | 'large';
  children: ReactNode;
}) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSubmit || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
      onClose();
    } catch (err) {
      if (!(err instanceof ShownInField)) setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      variant={variant === 'small' ? ModalVariant.small : variant === 'large' ? ModalVariant.large : ModalVariant.medium}
      title={title}
      isOpen={isOpen}
      onClose={onClose}
      data-testid={`dialog-${id}`}
      actions={[
        <Button key="ok" variant="primary" onClick={() => submit()} isDisabled={!canSubmit || busy} isLoading={busy} data-testid="dialog-ok">
          {submitLabel ?? t('common.ok')}
        </Button>,
        <Button key="cancel" variant="secondary" onClick={onClose} isDisabled={busy} data-testid="dialog-cancel">
          {t('common.cancel')}
        </Button>,
      ]}
    >
      <ProviderError error={error} />
      <Form isHorizontal onSubmit={submit} id={`form-${id}`}>
        {children}
        <button type="submit" hidden />
      </Form>
    </Modal>
  );
}

/** "Remove X" confirmation listing the items and what blocks the removal. */
export function ConfirmRemove({
  id,
  title,
  isOpen,
  onClose,
  onConfirm,
  items,
  warning,
  blocked,
  children,
}: {
  id: string;
  title: string;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<unknown>;
  items: string[];
  warning?: ReactNode;
  /** When set, the removal is not possible and OK is disabled. */
  blocked?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      variant={ModalVariant.small}
      title={title}
      titleIconVariant="warning"
      isOpen={isOpen}
      onClose={onClose}
      data-testid={`dialog-${id}`}
      actions={[
        <Button key="ok" variant="danger" onClick={go} isDisabled={busy || !!blocked} isLoading={busy} data-testid="dialog-ok">
          {t('common.remove')}
        </Button>,
        <Button key="cancel" variant="secondary" onClick={onClose} isDisabled={busy} data-testid="dialog-cancel">
          {t('common.cancel')}
        </Button>,
      ]}
    >
      <ProviderError error={error} />
      {blocked && (
        <Alert variant="warning" isInline title={t('common.cannotRemove')} style={{ marginBottom: 12 }} data-testid="remove-blocked">
          {blocked}
        </Alert>
      )}
      <p>{t('common.confirmRemove')}</p>
      <List style={{ margin: '8px 0 8px 20px' }}>
        {items.map((i) => (
          <ListItem key={i}>
            <b>{i}</b>
          </ListItem>
        ))}
      </List>
      {warning && (
        <Alert variant="info" isInline isPlain title={warning} style={{ marginTop: 8 }} />
      )}
      {children}
    </Modal>
  );
}

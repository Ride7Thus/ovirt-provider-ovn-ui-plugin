import { ActionGroup, Alert, Button, Card, CardBody, CardTitle, Form, FormGroup, TextInput, Bullseye } from '@patternfly/react-core';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '@ovn-ui/shared';
import { useAuth } from '../app/auth';
import { useT } from '../i18n';

export function Login() {
  const { t } = useT();
  const { login } = useAuth();
  const [username, setUsername] = useState('admin@internal');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ovn-login-bg">
      <Bullseye style={{ minHeight: '100vh' }}>
        <Card style={{ width: 420 }} className="ovn-card-accent" data-testid="login-card">
          <CardTitle>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 18, fontWeight: 400 }}>
              <img src="./favicon.svg" width={28} height={28} alt="" />
              {t('auth.title')}
            </span>
          </CardTitle>
          <CardBody>
            {error != null && (
              <Alert variant="danger" isInline title={t('auth.failed')} style={{ marginBottom: 12 }} data-testid="login-error">
                {errorMessage(error)}
              </Alert>
            )}
            <Form onSubmit={submit}>
              <FormGroup label={t('auth.username')} fieldId="username" isRequired>
                <TextInput id="username" value={username} onChange={(_e, v) => setUsername(v)} isRequired autoComplete="username" />
              </FormGroup>
              <FormGroup label={t('auth.password')} fieldId="password" isRequired>
                <TextInput id="password" type="password" value={password} onChange={(_e, v) => setPassword(v)} isRequired autoComplete="current-password" />
              </FormGroup>
              <ActionGroup>
                <Button type="submit" variant="primary" isLoading={busy} isDisabled={busy || !username || !password} data-testid="login-submit">
                  {t('auth.login')}
                </Button>
              </ActionGroup>
            </Form>
          </CardBody>
        </Card>
      </Bullseye>
    </div>
  );
}

import {
  Alert,
  Button,
  Card,
  CardBody,
  CardTitle,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Label,
  PageSection,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { CheckCircleIcon, ExclamationCircleIcon, MinusCircleIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useApi } from '../app/auth';
import { useCapabilities } from '../app/capabilities';
import { PageHeader } from '../components/PageHeader';
import { ErrorAlert, Loading } from '../components/States';
import { useT } from '../i18n';
import { ProviderLb } from './ProviderLb';

type ApiState = 'ok' | 'down' | 'disabled' | 'loading';

function StateLabel({ state }: { state: ApiState }) {
  const { t } = useT();
  if (state === 'loading') return <Label>{t('common.loading')}</Label>;
  if (state === 'ok')
    return (
      <Label color="green" icon={<CheckCircleIcon />}>
        {t('provider.reachable')}
      </Label>
    );
  if (state === 'disabled')
    return (
      <Label color="grey" icon={<MinusCircleIcon />}>
        {t('provider.disabled')}
      </Label>
    );
  return (
    <Label color="red" icon={<ExclamationCircleIcon />}>
      {t('provider.unreachable')}
    </Label>
  );
}

export function ProviderInfo() {
  const { t } = useT();
  const api = useApi();
  const caps = useCapabilities();

  const netVersions = useQuery({ queryKey: ['network', 'versions'], queryFn: async () => (await api.network.GET('/')).data! });
  const idVersions = useQuery({ queryKey: ['identity', 'versions'], queryFn: async () => (await api.identity.GET('/')).data! });
  const lbVersions = useQuery({
    queryKey: ['lb', 'versions'],
    enabled: caps.data?.lb === true,
    queryFn: async () => (await api.lb.GET('/')).data!,
  });
  const extensions = useQuery({ queryKey: ['network', 'extensions'], queryFn: async () => (await api.network.GET('/extensions')).data!.extensions });

  const [checked, setChecked] = useState<{ alias: string; ok: boolean } | null>(null);
  const check = useMutation({
    mutationFn: async (alias: string) => {
      try {
        await api.network.GET('/extensions/{alias}', { params: { path: { alias } } });
        return { alias, ok: true };
      } catch {
        return { alias, ok: false };
      }
    },
    onSuccess: setChecked,
  });

  const st = (q: { isLoading: boolean; isError: boolean; isSuccess: boolean }, disabled = false): ApiState =>
    disabled ? 'disabled' : q.isLoading ? 'loading' : q.isSuccess ? 'ok' : 'down';

  const apis = [
    { name: t('provider.networkApi'), state: st(netVersions), version: netVersions.data?.versions.map((v) => `${v.id} (${v.status})`).join(', ') },
    { name: t('provider.identityApi'), state: st(idVersions), version: idVersions.data?.versions.map((v) => `${v.id} (${v.status})`).join(', ') },
    {
      name: t('provider.lbApi'),
      state: caps.isLoading ? 'loading' : st(lbVersions, caps.data?.lb === false),
      version: lbVersions.data?.versions.map((v) => `${v.id} (${v.status})`).join(', '),
    },
    { name: t('provider.engineApi'), state: (caps.isLoading ? 'loading' : caps.data?.engine ? 'ok' : 'disabled') as ApiState, version: '' },
  ];

  return (
    <>
      <PageHeader title={t('provider.title')} crumbs={[{ label: t('provider.title') }]} />
      <PageSection>
        <Stack hasGutter>
          <StackItem>
              <Card className="ovn-card-accent" data-testid="card-versions">
                <CardTitle>{t('provider.versions')}</CardTitle>
                <CardBody>
                  <Table variant="compact" className="ovn-table" aria-label={t('provider.versions')}>
                    <Thead>
                      <Tr>
                        <Th>{t('provider.api')}</Th>
                        <Th>{t('provider.version')}</Th>
                        <Th>{t('provider.status')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {apis.map((a) => (
                        <Tr key={a.name}>
                          <Td>{a.name}</Td>
                          <Td>{a.version || '—'}</Td>
                          <Td>
                            <StateLabel state={a.state} />
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                  <DescriptionList isHorizontal isCompact style={{ marginTop: 12 }}>
                    <DescriptionListGroup>
                      <DescriptionListTerm>{t('provider.uiVersion')}</DescriptionListTerm>
                      <DescriptionListDescription>{caps.data?.version ?? '—'}</DescriptionListDescription>
                    </DescriptionListGroup>
                  </DescriptionList>
                </CardBody>
              </Card>

          </StackItem>

          <StackItem>
            <Card className="ovn-card-accent" data-testid="card-extensions">
              <CardTitle>{t('provider.extensions')}</CardTitle>
              <CardBody>
                {extensions.isLoading && <Loading />}
                {extensions.isError && <ErrorAlert error={extensions.error} onRetry={() => extensions.refetch()} />}
                {checked && (
                  <Alert
                    isInline
                    isPlain
                    variant={checked.ok ? 'success' : 'warning'}
                    title={t(checked.ok ? 'provider.extensionSupported' : 'provider.extensionNotSupported', { alias: checked.alias })}
                    style={{ marginBottom: 8 }}
                    data-testid="extension-check-result"
                  />
                )}
                {extensions.data && (
                  <Table variant="compact" className="ovn-table" aria-label={t('provider.extensions')}>
                    <Thead>
                      <Tr>
                        <Th>{t('provider.alias')}</Th>
                        <Th>{t('provider.name')}</Th>
                        <Th>{t('provider.description')}</Th>
                        <Th>{t('provider.updated')}</Th>
                        <Th screenReaderText="actions" />
                      </Tr>
                    </Thead>
                    <Tbody>
                      {extensions.data.map((x) => (
                        <Tr key={x.alias}>
                          <Td className="ovn-mono">{x.alias}</Td>
                          <Td>{x.name}</Td>
                          <Td>{x.description}</Td>
                          <Td>{x.updated}</Td>
                          <Td isActionCell>
                            <Button variant="secondary" size="sm" onClick={() => check.mutate(x.alias)} data-testid={`check-${x.alias}`}>
                              {t('provider.checkExtension')}
                            </Button>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                )}
              </CardBody>
            </Card>
          </StackItem>
          {caps.data?.lb && (
            <StackItem>
              <ProviderLb />
            </StackItem>
          )}

        </Stack>
      </PageSection>
    </>
  );
}

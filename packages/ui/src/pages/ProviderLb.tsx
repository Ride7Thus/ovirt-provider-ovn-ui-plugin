// Load Balancer service part of Provider Info: providers and their
// capabilities, quotas, and the Octavia collections the ovn provider leaves empty.
import { Card, CardBody, CardTitle, Grid, GridItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useQuery } from '@tanstack/react-query';
import type { Quota } from '@ovn-ui/shared';
import { useApi } from '../app/auth';
import { Muted } from '../components/Bits';
import { ErrorAlert, Loading } from '../components/States';
import { useT } from '../i18n';

const QUOTA_KEYS = ['loadbalancer', 'listener', 'pool', 'member', 'healthmonitor', 'l7policy', 'l7rule'] as const;

export function ProviderLb() {
  const { t } = useT();
  const api = useApi();
  const providers = useQuery({
    queryKey: ['lb', 'providers'],
    queryFn: async () => {
      const list = (await api.lb.GET('/lbaas/providers')).data!.providers;
      return Promise.all(
        list.map(async (p) => {
          const provider = p.name ?? 'ovn';
          const [fc, az] = await Promise.all([
            api.lb.GET('/lbaas/providers/{provider}/flavor_capabilities', { params: { path: { provider } } }),
            api.lb.GET('/lbaas/providers/{provider}/availability_zone_capabilities', { params: { path: { provider } } }),
          ]);
          return { ...p, flavor: fc.data!.flavor_capabilities.length, az: az.data!.availability_zone_capabilities.length };
        }),
      );
    },
  });
  const quotas = useQuery({
    queryKey: ['lb', 'quotas'],
    queryFn: async () => {
      const list = (await api.lb.GET('/lbaas/quotas')).data!.quotas;
      const def = (await api.lb.GET('/lbaas/quotas/defaults')).data!.quota;
      const projectId = (list[0] as { project_id?: string } | undefined)?.project_id;
      const project = projectId ? (await api.lb.GET('/lbaas/quotas/{project_id}', { params: { path: { project_id: projectId } } })).data!.quota : undefined;
      return { def, project, projectId };
    },
  });
  const unsupported = useQuery({
    queryKey: ['lb', 'unsupported'],
    queryFn: async () => {
      const [f, fp, az, azp, l7] = await Promise.all([
        api.lb.GET('/lbaas/flavors'),
        api.lb.GET('/lbaas/flavorprofiles'),
        api.lb.GET('/lbaas/availabilityzones'),
        api.lb.GET('/lbaas/availabilityzoneprofiles'),
        api.lb.GET('/lbaas/l7policies'),
      ]);
      return [
        ['pi.flavors', f.data!.flavors.length],
        ['pi.flavorProfiles', fp.data!.flavorprofiles.length],
        ['pi.azs', az.data!.availability_zones.length],
        ['pi.azProfiles', azp.data!.availability_zone_profiles.length],
        ['pi.l7', l7.data!.l7policies.length],
      ] as const;
    },
  });
  const q = (v: number | undefined) => (v === undefined ? '—' : v < 0 ? t('pi.unlimited') : String(v));

  return (
    <Grid hasGutter>
      <GridItem span={12}>
          <Card className="ovn-card-accent" data-testid="card-lb-providers">
            <CardTitle>{`${t('pi.lbService')}: ${t('pi.providers')}`}</CardTitle>
            <CardBody>
              {providers.isLoading && <Loading />}
              {providers.isError && <ErrorAlert error={providers.error} onRetry={() => providers.refetch()} />}
              {providers.data && (
                <Table variant="compact" className="ovn-table" aria-label={t('pi.providers')}>
                  <Thead>
                    <Tr>
                      <Th>{t('provider.name')}</Th>
                      <Th>{t('provider.description')}</Th>
                      <Th modifier="nowrap">{t('pi.flavorCaps')}</Th>
                      <Th modifier="nowrap">{t('pi.azCaps')}</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {providers.data.map((p) => (
                      <Tr key={p.name}>
                        <Td className="ovn-mono">{p.name}</Td>
                        <Td>{p.description}</Td>
                        <Td>{p.flavor || <Muted>{t('pi.none')}</Muted>}</Td>
                        <Td>{p.az || <Muted>{t('pi.none')}</Muted>}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              )}
            </CardBody>
          </Card>
      </GridItem>
      <GridItem lg={6}>
          <Card className="ovn-card-accent" style={{ height: '100%' }} data-testid="card-lb-quotas">
            <CardTitle>{t('pi.quotas')}</CardTitle>
            <CardBody>
              {quotas.isLoading && <Loading />}
              {quotas.isError && <ErrorAlert error={quotas.error} onRetry={() => quotas.refetch()} />}
              {quotas.data && (
                <Table variant="compact" className="ovn-table" aria-label={t('pi.quotas')}>
                  <Thead>
                    <Tr>
                      <Th>{t('pi.resource')}</Th>
                      <Th modifier="nowrap">{t('pi.project', { id: (quotas.data.projectId ?? '').slice(0, 8) })}</Th>
                      <Th>{t('pi.default')}</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {QUOTA_KEYS.map((k) => (
                      <Tr key={k}>
                        <Td className="ovn-mono">{k}</Td>
                        <Td>{q((quotas.data.project as Quota | undefined)?.[k])}</Td>
                        <Td>{q((quotas.data.def as Quota)[k])}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              )}
            </CardBody>
          </Card>
      </GridItem>
      <GridItem lg={6}>
          <Card className="ovn-card-accent" style={{ height: '100%' }} data-testid="card-lb-unsupported">
            <CardTitle>{t('pi.unsupported')}</CardTitle>
            <CardBody>
              {unsupported.isLoading && <Loading />}
              {unsupported.isError && <ErrorAlert error={unsupported.error} onRetry={() => unsupported.refetch()} />}
              {unsupported.data && (
                <>
                  <Table variant="compact" className="ovn-table" aria-label={t('pi.unsupported')}>
                    <Thead>
                      <Tr>
                        <Th>{t('pi.resource')}</Th>
                        <Th>{t('pi.count')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {unsupported.data.map(([k, n]) => (
                        <Tr key={k}>
                          <Td>{t(k)}</Td>
                          <Td>{n}</Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                  <p className="ovn-muted" style={{ marginTop: 8, fontSize: 12 }}>
                    {t('pi.unsupportedHelp')}
                  </p>
                </>
              )}
            </CardBody>
          </Card>
      </GridItem>
    </Grid>
  );
}

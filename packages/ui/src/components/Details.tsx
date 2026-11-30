import {
  Button,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  PageSection,
  Tab,
  TabTitleText,
  Tabs,
} from '@patternfly/react-core';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useT } from '../i18n';
import { PageHeader, type Crumb } from './PageHeader';
import { ErrorAlert, Loading } from './States';

export interface DetailTab {
  key: string;
  title: string;
  content: ReactNode;
}

/** Details view of one resource: header with actions + WebAdmin-like sub-tabs (tab in the URL). */
export function DetailsPage({
  basePath,
  title,
  crumbs,
  actions,
  tabs,
  isLoading,
  error,
  notFound,
}: {
  basePath: string;
  title: ReactNode;
  crumbs: Crumb[];
  actions?: ReactNode;
  tabs: DetailTab[];
  isLoading?: boolean;
  error?: unknown;
  notFound?: boolean;
}) {
  const { t } = useT();
  const { tab } = useParams();
  const navigate = useNavigate();
  const active = tabs.find((x) => x.key === tab)?.key ?? tabs[0]?.key;
  return (
    <>
      <PageHeader title={title} crumbs={crumbs} actions={actions} />
      {error != null ? (
        <PageSection>
          <ErrorAlert error={error} />
        </PageSection>
      ) : isLoading ? (
        <Loading />
      ) : notFound ? (
        <PageSection>
          <ErrorAlert error={new Error(t('common.notFound'))} title={t('common.notFoundTitle')} />
        </PageSection>
      ) : (
        <>
          <PageSection variant="light" padding={{ default: 'noPadding' }} style={{ paddingLeft: 20, borderBottom: '1px solid var(--ovirt-border)' }}>
            <Tabs
              className="ovn-tabs"
              activeKey={active}
              onSelect={(_e, k) => navigate(`${basePath}/${k}`)}
              mountOnEnter
              unmountOnExit
              data-testid="detail-tabs"
            >
              {tabs.map((x) => (
                <Tab key={x.key} eventKey={x.key} title={<TabTitleText>{x.title}</TabTitleText>} data-testid={`tab-${x.key}`} />
              ))}
            </Tabs>
          </PageSection>
          <PageSection data-testid={`tab-content-${active}`}>{tabs.find((x) => x.key === active)?.content}</PageSection>
        </>
      )}
    </>
  );
}

/** General tab: label/value pairs in two columns like WebAdmin. */
export function Fields({ items, columns = 2 }: { items: [string, ReactNode][]; columns?: 1 | 2 | 3 }) {
  const per = Math.ceil(items.length / columns);
  const groups = Array.from({ length: columns }, (_, i) => items.slice(i * per, (i + 1) * per));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: 24, background: '#fff', border: '1px solid var(--ovirt-border)', padding: 16 }} data-testid="fields">
      {groups.map((g, i) => (
        <DescriptionList key={i} isHorizontal isCompact horizontalTermWidthModifier={{ default: '16ch' }}>
          {g.map(([k, v]) => (
            <DescriptionListGroup key={k}>
              <DescriptionListTerm>{k}</DescriptionListTerm>
              <DescriptionListDescription>{v ?? '—'}</DescriptionListDescription>
            </DescriptionListGroup>
          ))}
        </DescriptionList>
      ))}
    </div>
  );
}

export function ActionButton({ children, onClick, isDisabled, testId, variant = 'secondary' }: { children: ReactNode; onClick: () => void; isDisabled?: boolean; testId?: string; variant?: 'primary' | 'secondary' | 'danger' }) {
  return (
    <Button variant={variant === 'danger' ? 'secondary' : variant} isDanger={variant === 'danger'} onClick={onClick} isDisabled={isDisabled} data-testid={testId}>
      {children}
    </Button>
  );
}

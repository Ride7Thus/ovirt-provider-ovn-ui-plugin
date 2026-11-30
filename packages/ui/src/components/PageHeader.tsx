import { Breadcrumb, BreadcrumbItem, PageSection, Split, SplitItem } from '@patternfly/react-core';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../i18n';

export interface Crumb {
  label: string;
  to?: string;
}

export function PageHeader({ title, crumbs = [], actions }: { title: ReactNode; crumbs?: Crumb[]; actions?: ReactNode }) {
  const { t } = useT();
  return (
    <PageSection variant="light" className="ovn-page-header">
      <Breadcrumb>
        <BreadcrumbItem>{t('app.breadcrumbRoot')}</BreadcrumbItem>
        <BreadcrumbItem>
          <Link to="/dashboard">{t('app.title')}</Link>
        </BreadcrumbItem>
        {crumbs.map((c, i) => (
          <BreadcrumbItem key={i} isActive={!c.to}>
            {c.to ? <Link to={c.to}>{c.label}</Link> : c.label}
          </BreadcrumbItem>
        ))}
      </Breadcrumb>
      <Split hasGutter>
        <SplitItem isFilled>
          <h1 data-testid="page-title">{title}</h1>
        </SplitItem>
        {actions && <SplitItem>{actions}</SplitItem>}
      </Split>
    </PageSection>
  );
}

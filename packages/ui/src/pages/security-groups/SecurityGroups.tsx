import { Button, PageSection } from '@patternfly/react-core';
import { useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import type { Port, SecurityGroup } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, usePorts, useSecurityGroups } from '../../app/data';
import { Muted, NameLink, Tag } from '../../components/Bits';
import { ConfirmRemove } from '../../components/Dialogs';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { SecurityGroupDetails } from './SecurityGroupDetails';
import { SecurityGroupDialog } from './SecurityGroupDialog';

export function SecurityGroupsSection() {
  return (
    <Routes>
      <Route index element={<SecurityGroupsList />} />
      <Route path=":id/:tab?" element={<SecurityGroupDetails />} />
    </Routes>
  );
}

export const portsOfGroup = (ports: Port[] | undefined, id: string) => (ports ?? []).filter((p) => p.security_groups.includes(id));

export function RemoveSecurityGroupDialog({ group, onClose, onDone }: { group: SecurityGroup; onClose: () => void; onDone?: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ports = usePorts();
  const groups = useSecurityGroups();
  const used = portsOfGroup(ports.data, group.id).length;
  const referring = (groups.data ?? []).filter((g) => g.id !== group.id && g.security_group_rules.some((r) => r.remote_group_id === group.id));
  const remove = useApiMutation(
    async (g: SecurityGroup) => {
      await api.network.DELETE('/security-groups/{security_group_id}', { params: { path: { security_group_id: g.id } } });
      onDone?.();
    },
    { invalidate: [keys.securityGroups, keys.ports], success: (g) => t('common.removed', { kind: t('kind.sg'), name: g.name }) },
  );
  return (
    <ConfirmRemove
      id="remove-sg"
      title={t('sg.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(group)}
      items={[group.name]}
      blocked={group.name === 'Default' ? t('sg.defaultCannotRemove') : used ? t('sg.inUse', { n: used }) : undefined}
      warning={referring.length ? t('sg.usedAsRemote', { names: referring.map((g) => g.name).join(', ') }) : undefined}
    />
  );
}

function SecurityGroupsList() {
  const { t } = useT();
  const navigate = useNavigate();
  const groups = useSecurityGroups();
  const ports = usePorts();
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'edit' | 'remove'; group: SecurityGroup } | null>(null);
  const count = (g: SecurityGroup, d: string) => g.security_group_rules.filter((r) => r.direction === d).length;

  const columns: Column<SecurityGroup>[] = [
    {
      key: 'name',
      title: t('common.name'),
      render: (g) => (
        <span style={{ whiteSpace: 'nowrap' }}>
          <NameLink to={`/security-groups/${g.id}`} testId={`link-${g.name}`}>
            {g.name}
          </NameLink>
          {g.name === 'Default' && (
            <>
              {' '}
              <Tag>{t('sg.default')}</Tag>
            </>
          )}
        </span>
      ),
      sort: (g) => g.name,
    },
    { key: 'description', title: t('sg.description'), render: (g) => g.description || <Muted>—</Muted> },
    { key: 'in', title: `${t('sg.rules')}: ${t('sg.ingress')}`, render: (g) => count(g, 'ingress'), sort: (g) => count(g, 'ingress') },
    { key: 'out', title: `${t('sg.rules')}: ${t('sg.egress')}`, render: (g) => count(g, 'egress'), sort: (g) => count(g, 'egress') },
    { key: 'ports', title: t('sg.ports'), render: (g) => portsOfGroup(ports.data, g.id).length, sort: (g) => portsOfGroup(ports.data, g.id).length },
    { key: 'rev', title: t('sg.revision'), render: (g) => g.revision_number, sort: (g) => g.revision_number },
    { key: 'updated', title: t('sg.updated'), render: (g) => g.updated_at?.replace('T', ' ').replace('Z', ' UTC') ?? '—', sort: (g) => g.updated_at },
  ];

  return (
    <>
      <PageHeader title={t('nav.securityGroups')} crumbs={[{ label: t('nav.securityGroups') }]} />
      <PageSection>
        <ResourceList
          id="security-groups"
          rows={groups.data}
          rowId={(g) => g.id}
          columns={columns}
          isLoading={groups.isLoading}
          error={groups.error}
          onRetry={() => groups.refetch()}
          onRefresh={() => {
            groups.refetch();
            ports.refetch();
          }}
          searchText={(g) => `${g.name} ${g.id} ${g.description ?? ''}`}
          emptyTitle={t('sg.empty')}
          emptyBody={t('sg.emptyBody')}
          defaultSort={{ key: 'name', dir: 'asc' }}
          actions={(sel) => (
            <>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'new' })} data-testid="action-new">
                {t('common.new')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', group: sel })} data-testid="action-edit">
                {t('common.edit')}
              </Button>
              <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'remove', group: sel })} data-testid="action-remove">
                {t('common.remove')}
              </Button>
            </>
          )}
        />
      </PageSection>
      {dialog?.kind === 'new' && <SecurityGroupDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <SecurityGroupDialog group={dialog.group} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveSecurityGroupDialog group={dialog.group} onClose={() => setDialog(null)} onDone={() => navigate('/security-groups')} />}
    </>
  );
}

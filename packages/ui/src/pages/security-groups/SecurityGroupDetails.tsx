import { Alert, Button, Modal, ModalVariant, Stack, StackItem } from '@patternfly/react-core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { SecurityGroupRule } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { indexBy, keys, useApiMutation, usePorts, useSecurityGroup, useSecurityGroups, useSgRules } from '../../app/data';
import { Mono, Muted, NameLink, Tag } from '../../components/Bits';
import { ConfirmRemove } from '../../components/Dialogs';
import { DetailsPage, Fields } from '../../components/Details';
import { ResourceList, type Column } from '../../components/ResourceList';
import { Loading } from '../../components/States';
import { useT } from '../../i18n';
import { portColumns, portSearchText } from '../ports/portColumns';
import { usePortContext } from '../ports/usePortContext';
import { RuleDialog } from './RuleDialog';
import { portsLabel, protocolLabel, remoteLabel } from './rules';
import { portsOfGroup, RemoveSecurityGroupDialog } from './SecurityGroups';
import { SecurityGroupDialog } from './SecurityGroupDialog';

function RuleDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const groups = useSecurityGroups();
  const q = useQuery({
    queryKey: [...keys.securityGroups, 'rule', id],
    queryFn: async () =>
      (await api.network.GET('/security-group-rules/{security_group_rule_id}', { params: { path: { security_group_rule_id: id } } })).data!.security_group_rule,
  });
  const r = q.data;
  return (
    <Modal variant={ModalVariant.small} title={t('sg.ruleDetails')} isOpen onClose={onClose} data-testid="dialog-rule-details">
      {!r ? (
        <Loading />
      ) : (
        <Stack hasGutter>
          <StackItem>
            <Fields
              columns={1}
              items={[
                [t('common.id'), <Mono key="id">{r.id}</Mono>],
                [t('sg.direction'), r.direction],
                [t('sg.ethertype'), r.ethertype],
                [t('sg.protocol'), protocolLabel(r, t)],
                [t('sg.ports.range'), portsLabel(r, t) || <Muted>—</Muted>],
                [t('sg.remote'), remoteLabel(r, indexBy(groups.data), t)],
                [t('sg.description'), r.description || <Muted>—</Muted>],
              ]}
            />
          </StackItem>
          <StackItem>
            <Alert variant="info" isInline isPlain title={t('sg.ruleImmutable')} />
          </StackItem>
        </Stack>
      )}
    </Modal>
  );
}

export function SecurityGroupDetails() {
  const { t } = useT();
  const api = useApi();
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useSecurityGroup(id);
  const rules = useSgRules(id);
  const groups = useSecurityGroups();
  const ports = usePorts();
  const ctx = usePortContext();
  const [dialog, setDialog] = useState<'edit' | 'remove' | 'add-rule' | { remove: SecurityGroupRule } | { show: string } | null>(null);
  const g = q.data;
  const groupMap = indexBy(groups.data);
  const title = g?.name ?? id;

  const removeRule = useApiMutation(
    async (r: SecurityGroupRule) => {
      await api.network.DELETE('/security-group-rules/{security_group_rule_id}', { params: { path: { security_group_rule_id: r.id } } });
    },
    { invalidate: [keys.securityGroups], success: () => t('sg.ruleRemoved', { name: g?.name ?? '' }) },
  );

  const ruleColumns: Column<SecurityGroupRule>[] = [
    {
      key: 'direction',
      title: t('sg.direction'),
      render: (r) => <Tag color={r.direction === 'ingress' ? 'blue' : 'orange'}>{r.direction === 'ingress' ? t('sg.ingressLong') : t('sg.egressLong')}</Tag>,
      sort: (r) => r.direction,
      nowrap: true,
    },
    { key: 'ethertype', title: t('sg.ethertype'), render: (r) => r.ethertype, sort: (r) => r.ethertype },
    { key: 'protocol', title: t('sg.protocol'), render: (r) => protocolLabel(r, t), sort: (r) => r.protocol ?? '' },
    { key: 'ports', title: t('sg.ports.range'), render: (r) => <Mono>{portsLabel(r, t) || '—'}</Mono>, sort: (r) => r.port_range_min ?? -1 },
    {
      key: 'remote',
      title: t('sg.remote'),
      render: (r) =>
        r.remote_group_id ? (
          <NameLink to={`/security-groups/${r.remote_group_id}`}>{remoteLabel(r, groupMap, t)}</NameLink>
        ) : r.remote_ip_prefix ? (
          <Mono>{r.remote_ip_prefix}</Mono>
        ) : (
          <Muted>{t('sg.remoteAny')}</Muted>
        ),
      sort: (r) => remoteLabel(r, groupMap, t),
    },
    { key: 'description', title: t('sg.description'), render: (r) => r.description || <Muted>—</Muted>, sort: (r) => r.description ?? '' },
  ];

  if (!g) {
    return <DetailsPage basePath={`/security-groups/${id}`} title={title} crumbs={[{ label: t('nav.securityGroups'), to: '/security-groups' }, { label: String(title) }]} isLoading={q.isLoading} notFound={!q.isLoading} tabs={[]} />;
  }
  const used = portsOfGroup(ports.data, g.id);

  return (
    <>
      <DetailsPage
        basePath={`/security-groups/${id}`}
        title={title}
        crumbs={[{ label: t('nav.securityGroups'), to: '/security-groups' }, { label: String(title) }]}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog('edit')} data-testid="action-edit">
              {t('common.edit')}
            </Button>{' '}
            <Button variant="secondary" onClick={() => setDialog('remove')} data-testid="action-remove">
              {t('common.remove')}
            </Button>
          </>
        }
        tabs={[
          {
            key: 'general',
            title: t('common.general'),
            content: (
              <Fields
                items={[
                  [t('common.name'), g.name],
                  [t('common.id'), <Mono key="id">{g.id}</Mono>],
                  [t('sg.description'), g.description || <Muted>—</Muted>],
                  [t('sg.rules'), `${g.security_group_rules.length} (${t('sg.ingress')} ${g.security_group_rules.filter((r) => r.direction === 'ingress').length} / ${t('sg.egress')} ${g.security_group_rules.filter((r) => r.direction === 'egress').length})`],
                  [t('sg.ports'), used.length],
                  [t('sg.revision'), g.revision_number],
                  [t('sg.created'), g.created_at ?? <Muted>—</Muted>],
                  [t('sg.updated'), g.updated_at ?? <Muted>—</Muted>],
                ]}
              />
            ),
          },
          {
            key: 'rules',
            title: `${t('sg.tabRules')} (${rules.data?.length ?? g.security_group_rules.length})`,
            content: (
              <ResourceList
                id="sg-rules"
                compact
                rows={rules.data}
                rowId={(r) => r.id}
                columns={ruleColumns}
                isLoading={rules.isLoading}
                error={rules.error}
                searchText={(r) => `${r.direction} ${r.protocol ?? ''} ${r.port_range_min ?? ''} ${r.remote_ip_prefix ?? ''} ${r.description ?? ''}`}
                emptyTitle={t('sg.noRules')}
                defaultSort={{ key: 'direction', dir: 'desc' }}
                actions={(sel) => (
                  <>
                    <Button variant="secondary" onClick={() => setDialog('add-rule')} data-testid="add-rule">
                      {t('sg.addRule')}
                    </Button>
                    <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ show: sel.id })} data-testid="show-rule">
                      {t('sg.ruleDetails')}
                    </Button>
                    <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ remove: sel })} data-testid="remove-rule">
                      {t('sg.removeRule')}
                    </Button>
                  </>
                )}
              />
            ),
          },
          {
            key: 'ports',
            title: `${t('sg.tabPorts')} (${used.length})`,
            content: used.length ? (
              <ResourceList
                id="sg-ports"
                compact
                rows={used}
                rowId={(p) => p.id}
                columns={portColumns(ctx, t, ['status', 'name', 'owner', 'network', 'ip', 'mac'])}
                searchText={(p) => portSearchText(p, ctx, t)}
                emptyTitle={t('sg.noPorts')}
                defaultSort={{ key: 'owner', dir: 'asc' }}
              />
            ) : (
              <Alert variant="info" isInline isPlain title={t('sg.noPorts')} />
            ),
          },
        ]}
      />
      {dialog === 'edit' && <SecurityGroupDialog group={g} onClose={() => setDialog(null)} />}
      {dialog === 'remove' && <RemoveSecurityGroupDialog group={g} onClose={() => setDialog(null)} onDone={() => navigate('/security-groups')} />}
      {dialog === 'add-rule' && <RuleDialog group={g} onClose={() => setDialog(null)} />}
      {typeof dialog === 'object' && dialog && 'show' in dialog && <RuleDetails id={dialog.show} onClose={() => setDialog(null)} />}
      {typeof dialog === 'object' && dialog && 'remove' in dialog && (
        <ConfirmRemove
          id="remove-rule"
          title={t('sg.removeRule')}
          isOpen
          onClose={() => setDialog(null)}
          onConfirm={() => removeRule.mutateAsync(dialog.remove)}
          items={[`${dialog.remove.direction} ${dialog.remove.ethertype} ${protocolLabel(dialog.remove, t)} ${portsLabel(dialog.remove, t)} ${remoteLabel(dialog.remove, groupMap, t)}`]}
        />
      )}
    </>
  );
}

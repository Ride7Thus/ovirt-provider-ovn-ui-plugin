import { Button, Checkbox, PageSection, ToolbarItem, Tooltip } from '@patternfly/react-core';
import { useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { portIps, type Port } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { isServicePort, keys, useApiMutation, usePorts } from '../../app/data';
import { portOwner } from '../../app/describe';
import { ConfirmRemove } from '../../components/Dialogs';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { PortDetails } from './PortDetails';
import { PortDialog } from './PortDialog';
import { portColumns, portSearchText } from './portColumns';
import { usePortContext } from './usePortContext';

export function PortsSection() {
  return (
    <Routes>
      <Route index element={<PortsList />} />
      <Route path=":id/:tab?" element={<PortDetails />} />
    </Routes>
  );
}

export function RemovePortDialog({ port, onClose, onDone }: { port: Port; onClose: () => void; onDone?: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = usePortContext();
  const fips = ctx.fipsByPort.get(port.id) ?? [];
  const ips = portIps(port);
  const remove = useApiMutation(
    async (p: Port) => {
      await api.network.DELETE('/ports/{port_id}', { params: { path: { port_id: p.id } } });
      onDone?.();
    },
    { invalidate: [keys.ports, keys.floatingips], success: (p) => t('common.removed', { kind: t('kind.port'), name: p.name || p.id.slice(0, 8) }) },
  );
  const service = isServicePort(port);
  return (
    <ConfirmRemove
      id="remove-port"
      title={t('port.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(port)}
      items={[`${port.name || port.id} ${ips.length ? `(${ips.join(', ')})` : ''}`.trim()]}
      blocked={service ? t('port.servicePort', { owner: portOwner(port, ctx.owner, t).label }) : undefined}
      warning={fips.length ? t(fips.length > 1 ? 'port.fipsDisassociated' : 'port.fipDisassociated', { ip: fips.map((f) => f.floating_ip_address).join(', ') }) : undefined}
    />
  );
}

/** Edit/Remove of ports the provider manages itself are not offered. */
export function serviceTooltip(p: Port | undefined, t: ReturnType<typeof useT>['t'], label: string) {
  return p && isServicePort(p) ? t('port.servicePortShort', { owner: label }) : '';
}

function PortsList() {
  const { t } = useT();
  const navigate = useNavigate();
  const ports = usePorts();
  const ctx = usePortContext();
  const [showService, setShowService] = useState(false);
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'edit' | 'remove'; port: Port } | null>(null);
  const rows = (ports.data ?? []).filter((p) => showService || !isServicePort(p));

  const actionBtn = (sel: Port | undefined, kind: 'edit' | 'remove', label: string) => {
    const tip = sel ? serviceTooltip(sel, t, portOwner(sel, ctx.owner, t).label) : '';
    const btn = (
      <Button variant="secondary" isAriaDisabled={!sel || !!tip} onClick={() => sel && setDialog({ kind, port: sel })} data-testid={`action-${kind}`}>
        {label}
      </Button>
    );
    return tip ? <Tooltip content={tip}>{btn}</Tooltip> : btn;
  };

  return (
    <>
      <PageHeader title={t('nav.ports')} crumbs={[{ label: t('nav.ports') }]} />
      <PageSection>
        <ResourceList
          id="ports"
          rows={ports.data ? rows : undefined}
          rowId={(p) => p.id}
          columns={portColumns(ctx, t, ['status', 'name', 'owner', 'network', 'ip', 'mac', 'fip', 'sg', 'host'])}
          isLoading={ports.isLoading}
          error={ports.error}
          onRetry={() => ports.refetch()}
          onRefresh={() => ports.refetch()}
          searchText={(p) => portSearchText(p, ctx, t)}
          emptyTitle={t('port.empty')}
          emptyBody={t('port.emptyBody')}
          defaultSort={{ key: 'owner', dir: 'asc' }}
          filters={
            <ToolbarItem alignSelf="center">
              <Checkbox id="show-service" label={t('port.showService')} isChecked={showService} onChange={(_e, v) => setShowService(v)} />
            </ToolbarItem>
          }
          actions={(sel) => (
            <>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'new' })} data-testid="action-new">
                {t('common.new')}
              </Button>
              {actionBtn(sel, 'edit', t('common.edit'))}
              {actionBtn(sel, 'remove', t('common.remove'))}
            </>
          )}
        />
      </PageSection>
      {dialog?.kind === 'new' && <PortDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <PortDialog port={dialog.port} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemovePortDialog port={dialog.port} onClose={() => setDialog(null)} onDone={() => navigate('/ports')} />}
    </>
  );
}

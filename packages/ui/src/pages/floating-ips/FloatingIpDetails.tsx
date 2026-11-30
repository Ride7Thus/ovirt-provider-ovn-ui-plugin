import { Button } from '@patternfly/react-core';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useFloatingIp } from '../../app/data';
import { Mono, Muted, NameLink, Tag, UpDown, VmName } from '../../components/Bits';
import { DetailsPage, Fields } from '../../components/Details';
import { useT } from '../../i18n';
import { useFipCandidates } from './fipCtx';
import { FipDialogs, type FipDialog } from './FloatingIps';

export function FloatingIpDetails() {
  const { t } = useT();
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useFloatingIp(id);
  const c = useFipCandidates();
  const [dialog, setDialog] = useState<FipDialog>(null);
  const f = q.data;
  const title = f?.floating_ip_address ?? id;
  const r = c.routerInfo;
  return (
    <>
      <DetailsPage
        basePath={`/floating-ips/${id}`}
        title={title}
        crumbs={[{ label: t('nav.floatingIps'), to: '/floating-ips' }, { label: String(title) }]}
        isLoading={q.isLoading}
        notFound={!f && !q.isLoading}
        actions={
          f && (
            <>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'associate', fip: f })} data-testid="action-associate">
                {t('fip.associate')}
              </Button>{' '}
              <Button variant="secondary" isDisabled={!f.port_id} onClick={() => setDialog({ kind: 'disassociate', fip: f })} data-testid="action-disassociate">
                {t('fip.disassociate')}
              </Button>{' '}
              <Button variant="secondary" onClick={() => setDialog({ kind: 'edit', fip: f })} data-testid="action-edit">
                {t('common.edit')}
              </Button>{' '}
              <Button variant="secondary" onClick={() => setDialog({ kind: 'release', fip: f })} data-testid="action-release">
                {t('fip.release')}
              </Button>
            </>
          )
        }
        tabs={
          f
            ? [
                {
                  key: 'general',
                  title: t('common.general'),
                  content: (
                    <Fields
                      items={[
                        [t('fip.address'), <Tag key="a" color="cyan">{f.floating_ip_address}</Tag>],
                        [t('common.id'), <Mono key="id">{f.id}</Mono>],
                        [t('fip.status'), <span key="st"><UpDown up={f.status === 'ACTIVE'} label={f.status} /> {f.status}</span>],
                        [t('fip.network'), <NameLink key="n" to={`/networks/${f.floating_network_id}`}>{r.nets.get(f.floating_network_id)?.name ?? f.floating_network_id}</NameLink>],
                        [t('fip.description'), f.description || <Muted>—</Muted>],
                        [t('sg.created'), f.created_at ?? <Muted>—</Muted>],
                        [t('sg.updated'), f.updated_at ?? <Muted>—</Muted>],
                        [t('port.vm'), f.port_id ? <VmName key="vm" vm={c.vms.byId.get(f.port_details.device_id ?? '')} id={f.port_details.device_id} /> : <Muted>{t('fip.noTarget')}</Muted>],
                        [t('fip.port'), f.port_id ? <NameLink key="p" to={`/ports/${f.port_id}`}>{f.port_details.name || f.port_id}</NameLink> : <Muted>—</Muted>],
                        [t('fip.fixedIp'), f.fixed_ip_address ? <Mono key="fx">{f.fixed_ip_address}</Mono> : <Muted>—</Muted>],
                        [t('port.mac'), f.port_details.mac_address ? <Mono key="mac">{f.port_details.mac_address}</Mono> : <Muted>—</Muted>],
                        [t('fip.router'), f.router_id ? <NameLink key="r" to={`/routers/${f.router_id}`}>{r.routers.data?.find((x) => x.id === f.router_id)?.name ?? f.router_id}</NameLink> : <Muted>—</Muted>],
                      ]}
                    />
                  ),
                },
              ]
            : []
        }
      />
      <FipDialogs dialog={dialog} onClose={() => setDialog(null)} onReleased={() => navigate('/floating-ips')} />
    </>
  );
}

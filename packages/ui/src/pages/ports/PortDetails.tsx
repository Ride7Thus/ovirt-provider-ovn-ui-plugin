import { Alert, Button, Stack, StackItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { portIps, portIpv4s } from '@ovn-ui/shared';
import { isServicePort, usePort } from '../../app/data';
import { portOwner } from '../../app/describe';
import { Mono, Muted, NameLink, Tag, UpDown, VmName, YesNo } from '../../components/Bits';
import { DetailsPage, Fields } from '../../components/Details';
import { useT } from '../../i18n';
import { PortDialog } from './PortDialog';
import { RemovePortDialog } from './Ports';
import { usePortContext } from './usePortContext';

export function PortDetails() {
  const { t } = useT();
  const { id } = useParams();
  const navigate = useNavigate();
  const port = usePort(id);
  const ctx = usePortContext();
  const [dialog, setDialog] = useState<'edit' | 'remove' | null>(null);
  const p = port.data;
  const title = p ? p.name || p.id : id;
  const service = p ? isServicePort(p) : false;
  const owner = p ? portOwner(p, ctx.owner, t) : null;
  const net = p ? ctx.networks.get(p.network_id) : undefined;
  const fixed = p?.fixed_ips[0];
  const subnet = fixed?.subnet_id ? ctx.subnets.get(fixed.subnet_id) : undefined;
  const ips = p ? portIps(p) : [];
  const fips = p ? (ctx.fipsByPort.get(p.id) ?? []) : [];
  const severalV4 = p ? portIpv4s(p).length > 1 : false;

  return (
    <>
      <DetailsPage
        basePath={`/ports/${id}`}
        title={title}
        crumbs={[{ label: t('nav.ports'), to: '/ports' }, { label: String(title) }]}
        isLoading={port.isLoading}
        error={port.error && !(port.error as { status?: number }).status ? port.error : undefined}
        notFound={!p}
        actions={
          !service && (
            <>
              <Button variant="secondary" onClick={() => setDialog('edit')} data-testid="action-edit">
                {t('common.edit')}
              </Button>{' '}
              <Button variant="secondary" onClick={() => setDialog('remove')} data-testid="action-remove">
                {t('common.remove')}
              </Button>
            </>
          )
        }
        tabs={
          p
            ? [
                {
                  key: 'general',
                  title: t('common.general'),
                  content: (
                    <Stack hasGutter>
                      {service && owner && (
                        <StackItem>
                          <Alert variant="info" isInline isPlain title={t('port.servicePort', { owner: owner.label })} />
                        </StackItem>
                      )}
                      <StackItem>
                        <Fields
                          items={[
                            [t('common.name'), p.name || <Muted>—</Muted>],
                            [t('common.id'), <Mono key="id">{p.id}</Mono>],
                            [t('port.state'), <span key="st"><UpDown up={p.status === 'ACTIVE'} label={p.status} /> {p.status}</span>],
                            [t('port.adminState'), <YesNo key="en" value={p.admin_state_up} />],
                            [t('port.network'), net ? <NameLink to={`/networks/${net.id}`}>{net.name}</NameLink> : p.network_id],
                            [
                              t(ips.length > 1 ? 'port.ips' : 'port.ip'),
                              ips.length ? (
                                <span key="ip" data-testid="port-ips">
                                  {ips.map((ip, i) => (
                                    <div key={ip}>
                                      <Mono>{ip}</Mono>
                                      {i === 0 && ips.length > 1 ? <Muted> {t('port.ipDhcp')}</Muted> : null}
                                    </div>
                                  ))}
                                </span>
                              ) : (
                                <Muted>—</Muted>
                              ),
                            ],
                            [t('net.subnet'), subnet ? <NameLink to={`/subnets/${subnet.id}`}>{`${subnet.name || subnet.id} (${subnet.cidr})`}</NameLink> : <Muted>—</Muted>],
                            [t('port.mac'), p.mac_address ? <Mono key="mac">{p.mac_address}</Mono> : <Muted>—</Muted>],
                            ...((p.dns_assignment
                              ? [
                                  [
                                    t('port.dnsName'),
                                    p.dns_name ? (
                                      <span key="dns" data-testid="port-dns">
                                        <Mono>{p.dns_name}</Mono>
                                        {!net?.dns_domain ? <Muted> — {t('port.dnsNameNoDomain')}</Muted> : null}
                                        {net?.dns_domain &&
                                          p.dns_assignment.map((a) => (
                                            <div key={a.ip_address}>
                                              <Mono>{a.fqdn}</Mono>
                                              <Muted> → {a.ip_address}</Muted>
                                            </div>
                                          ))}
                                      </span>
                                    ) : (
                                      <Muted>—</Muted>
                                    ),
                                  ],
                                ]
                              : []) as [string, ReactNode][]),
                            [
                              t('port.floatingIp'),
                              fips.length ? (
                                <span key="fip" data-testid="port-fips">
                                  {fips.map((f) => (
                                    <div key={f.id}>
                                      <Tag color="cyan">{f.floating_ip_address}</Tag>
                                      {severalV4 && f.fixed_ip_address ? <Muted> → {f.fixed_ip_address}</Muted> : null}
                                    </div>
                                  ))}
                                </span>
                              ) : (
                                <Muted>—</Muted>
                              ),
                            ],
                            [
                              t('port.owner'),
                              owner?.kind === 'vm' ? (
                                <VmName key="vm" vm={ctx.owner.vms.get(p.device_id!)} />
                              ) : owner && owner.kind !== 'none' ? (
                                owner.link ? <Link to={owner.link}>{owner.label}</Link> : owner.label
                              ) : (
                                <Muted>—</Muted>
                              ),
                            ],
                            [t('port.deviceId'), p.device_id ? <Mono key="d">{p.device_id}</Mono> : <Muted>—</Muted>],
                            [t('port.deviceOwner'), p.device_owner || <Muted>—</Muted>],
                            [t('port.host'), p['binding:host_id'] || <Muted>—</Muted>],
                            [t('net.portSecurity'), <YesNo key="ps" value={p.port_security_enabled} />],
                          ]}
                        />
                      </StackItem>
                    </Stack>
                  ),
                },
                {
                  key: 'security',
                  title: t('port.tabSecurity'),
                  content: !p.port_security_enabled ? (
                    <Alert variant="info" isInline isPlain title={t('port.noPortSecurity')} />
                  ) : (
                    <div className="ovn-table-wrap">
                      <Table variant="compact" className="ovn-table" aria-label="security groups" data-testid="port-sg-table">
                        <Thead>
                          <Tr>
                            <Th>{t('common.name')}</Th>
                            <Th>{t('provider.description')}</Th>
                            <Th>{t('port.rules')}</Th>
                          </Tr>
                        </Thead>
                        <Tbody>
                          {p.security_groups.map((gid) => {
                            const g = ctx.sgs.get(gid);
                            return (
                              <Tr key={gid}>
                                <Td>
                                  <NameLink to={`/security-groups/${gid}`}>{g?.name ?? gid}</NameLink>
                                </Td>
                                <Td>{g?.description || <Muted>—</Muted>}</Td>
                                <Td>{g?.security_group_rules.length ?? 0}</Td>
                              </Tr>
                            );
                          })}
                        </Tbody>
                      </Table>
                    </div>
                  ),
                },
              ]
            : []
        }
      />
      {p && dialog === 'edit' && <PortDialog port={p} onClose={() => setDialog(null)} />}
      {p && dialog === 'remove' && <RemovePortDialog port={p} onClose={() => setDialog(null)} onDone={() => navigate('/ports')} />}
    </>
  );
}

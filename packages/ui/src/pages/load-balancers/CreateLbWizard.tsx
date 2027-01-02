// Create Load Balancer: one POST with the listener, pool, members and health
// monitor. A DNS name (dns-integration) is not an attribute of a load
// balancer: it is the dns_name of the VIP port, set by a PUT of that port
// after the load balancer is created. If that PUT fails, the load balancer
// stays and the error is reported; the name can be set again in Edit.
import {
  Alert,
  Checkbox,
  CodeBlock,
  CodeBlockCode,
  Form,
  FormGroup,
  FormSelect,
  FormSelectOption,
  Modal,
  ModalVariant,
  Radio,
  TextInput,
  ToggleGroup,
  ToggleGroupItem,
  Wizard,
  WizardHeader,
  WizardStep,
} from '@patternfly/react-core';
import { useState } from 'react';
import { cidrContains, parseCidr, takenIpOf, type LoadBalancer, type LoadBalancerCreate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { freeIpIn, useApiMutation, useDnsAvailable } from '../../app/data';
import { rememberTakenIp, useTakenIps } from '../../app/takenIps';
import { useNotify } from '../../components/Notifications';
import { useT } from '../../i18n';
import { DnsNameField, dnsNameInputError, normalizeDnsName } from '../ports/DnsName';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';
import { NumField } from './LbDialogs';
import { LbDraftScheme } from './LbDraftScheme';
import { hmTypeFor, LB_INVALIDATE, useLbCtx } from './lbCtx';
import { errorMessage } from '@ovn-ui/shared';

export function CreateLbWizard({ onClose, onCreated }: { onClose: () => void; onCreated?: (lb: LoadBalancer) => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useLbCtx();
  const subnets = [...(ctx.subnets.data ?? [])].sort((a, b) => (a.name ?? a.cidr).localeCompare(b.name ?? b.cidr));
  const [d, setD] = useState({ name: '', description: '', subnetId: subnets[0]?.id ?? '', vipMode: 'auto' as 'auto' | 'static', vip: '', dnsName: '' });
  const [l, setL] = useState({ enabled: true, name: '', protocol: 'TCP', port: '80' });
  const [p, setP] = useState({ enabled: true, name: '', memberPort: '80', members: [] as string[] });
  const [h, setH] = useState({ enabled: true, delay: '5', timeout: '3', retries: '3', retriesDown: '3' });
  const [error, setError] = useState<unknown>(null);
  const [review, setReview] = useState<'json' | 'scheme'>('json');

  const subnet = ctx.subnetMap.get(d.subnetId);
  const fakeLb = { vip_subnet_id: d.subnetId } as LoadBalancer;
  const cands = subnet ? ctx.memberCandidates(fakeLb) : [];
  const hmType = hmTypeFor(l.protocol, subnet?.ip_version);
  const poolOn = l.enabled && p.enabled;
  const hmOn = poolOn && h.enabled && !!hmType.type;
  const used = new Set((ctx.ports.data ?? []).flatMap((x) => x.fixed_ips.map((f) => f.ip_address)).concat(subnet?.gateway_ip ? [subnet.gateway_ip] : []));
  const taken = useTakenIps(subnet?.network_id);
  const vip = d.vip.trim();
  const dnsAvailable = useDnsAvailable();
  const domain = subnet ? ctx.networks.get(subnet.network_id)?.dns_domain : undefined;
  const dnsName = dnsAvailable ? normalizeDnsName(d.dnsName) : '';
  const notify = useNotify();

  const errs = {
    dnsName: dnsAvailable ? dnsNameInputError(d.dnsName, domain) : undefined,
    vip:
      d.vipMode === 'static'
        ? !subnet || !cidrContains(parseCidr(subnet.cidr)!, d.vip)
          ? t('fip.errIp', { cidr: subnet?.cidr ?? '' })
          : used.has(vip)
            ? t('fip.errIpUsed', { ip: vip })
            : taken.has(vip)
              ? t('port.errIpReserved', { ip: vip })
              : undefined
        : undefined,
    port: l.enabled && (!l.port || Number(l.port) < 1 || Number(l.port) > 65535) ? t('lb.errPort') : undefined,
    memberPort: poolOn && (!p.memberPort || Number(p.memberPort) < 1 || Number(p.memberPort) > 65535) ? t('lb.errPort') : undefined,
    timeout: hmOn && Number(h.timeout) > Number(h.delay) ? t('lb.errTimeout') : undefined,
    retries: hmOn && !(Number(h.retries) >= 1 && Number(h.retries) <= 10 && Number(h.retriesDown) >= 1 && Number(h.retriesDown) <= 10) ? '1 – 10' : undefined,
  };

  const body = (): LoadBalancerCreate => {
    const lb: LoadBalancerCreate = { name: d.name.trim(), description: d.description.trim(), vip_subnet_id: d.subnetId };
    if (d.vipMode === 'static') lb.vip_address = d.vip.trim();
    if (l.enabled) {
      const pool = poolOn
        ? {
            name: p.name.trim() || `${d.name.trim() || 'lb'}-pool`,
            protocol: l.protocol as 'TCP',
            lb_algorithm: 'SOURCE_IP_PORT' as const,
            members: p.members.map((id) => {
              const port = cands.find((c) => c.id === id)!;
              const vm = ctx.vms.byId.get(port.device_id ?? '');
              return { name: vm?.name ?? port.name, address: port.fixed_ips[0].ip_address!, protocol_port: Number(p.memberPort) };
            }),
            ...(hmOn
              ? { healthmonitor: { type: hmType.type!, delay: Number(h.delay), timeout: Number(h.timeout), max_retries: Number(h.retries), max_retries_down: Number(h.retriesDown) } }
              : {}),
          }
        : undefined;
      lb.listeners = [{ name: l.name.trim() || `${l.protocol.toLowerCase()}-${l.port}`, protocol: l.protocol as 'TCP', protocol_port: Number(l.port), ...(pool ? { default_pool: pool } : {}) }];
    }
    return lb;
  };

  const create = useApiMutation(async () => (await api.lb.POST('/lbaas/loadbalancers', { body: { loadbalancer: body() } })).data!.loadbalancer, {
    invalidate: LB_INVALIDATE,
    success: (_a, lb) => t('lb.created', { name: lb.name }),
  });
  const nameVip = useApiMutation(
    async (lb: LoadBalancer) => api.network.PUT('/ports/{port_id}', { params: { path: { port_id: lb.vip_port_id } }, body: { port: { dns_name: dnsName } } }),
    { invalidate: LB_INVALIDATE },
  );

  const submit = async () => {
    setError(null);
    let lb: LoadBalancer;
    try {
      lb = await create.mutateAsync(undefined);
    } catch (e) {
      const ip = takenIpOf(e);
      if (ip && subnet && d.vipMode === 'static' && ip === vip) rememberTakenIp(subnet.network_id, ip);
      setError(e);
      return;
    }
    if (dnsName) {
      try {
        await nameVip.mutateAsync(lb);
      } catch (e) {
        notify.error(t('lb.dnsNameFailed', { name: dnsName, error: errorMessage(e) }));
      }
    }
    onClose();
    onCreated?.(lb);
  };

  const toggleMember = (id: string, on: boolean) => setP((x) => ({ ...x, members: on ? [...x.members, id] : x.members.filter((m) => m !== id) }));

  return (
    <Modal variant={ModalVariant.large} isOpen onClose={onClose} hasNoBodyWrapper showClose={false} aria-label={t('lb.create')} data-testid="dialog-lb-create">
      <Wizard
        header={<WizardHeader title={t('lb.create')} onClose={onClose} closeButtonAriaLabel={t('common.close')} />}
        onClose={onClose}
        onSave={submit}
        height={560}
        data-testid="lb-wizard"
      >
        <WizardStep name={t('lb.wizDetails')} id="wiz-details" footer={{ isNextDisabled: !d.subnetId || !!errs.vip || !!errs.dnsName, nextButtonText: t('lb.wizNext'), backButtonText: t('lb.wizBack'), cancelButtonText: t('common.cancel') }}>
          <Form isHorizontal>
            <FormGroup label={t('common.name')} fieldId="wiz-name">
              <TextInput id="wiz-name" value={d.name} onChange={(_e, v) => setD({ ...d, name: v })} />
            </FormGroup>
            <FormGroup label={t('sg.description')} fieldId="wiz-description">
              <TextInput id="wiz-description" value={d.description} onChange={(_e, v) => setD({ ...d, description: v })} />
            </FormGroup>
            <FormGroup label={t('lb.vipSubnet')} fieldId="wiz-subnet" isRequired>
              <FormSelect id="wiz-subnet" value={d.subnetId} onChange={(_e, v) => { setD({ ...d, subnetId: v }); setP({ ...p, members: [] }); }}>
                {subnets.map((s) => (
                  <FormSelectOption key={s.id} value={s.id} label={`${s.name || s.id.slice(0, 8)} — ${s.cidr} (${ctx.networks.get(s.network_id)?.name ?? ''})`} />
                ))}
              </FormSelect>
            </FormGroup>
            <FormGroup label={t('lb.vipAddress')} fieldId="wiz-vip-mode" role="radiogroup">
              <Radio id="wiz-vip-auto" name="wiz-vip" label={t('lb.vipAuto')} description={<span className="ovn-mono">{freeIpIn(subnet, ctx.ports.data, taken)}</span>} isChecked={d.vipMode === 'auto'} onChange={() => setD({ ...d, vipMode: 'auto' })} />
              <Radio id="wiz-vip-static" name="wiz-vip" label={t('lb.vipStatic')} isChecked={d.vipMode === 'static'} onChange={() => setD({ ...d, vipMode: 'static' })} />
              {d.vipMode === 'static' && (
                <div style={{ marginLeft: 24 }}>
                  <TextInput id="wiz-vip" aria-label={t('lb.vipAddress')} value={d.vip} onChange={(_e, v) => setD({ ...d, vip: v })} style={{ maxWidth: 260 }} validated={errs.vip && d.vip ? 'error' : 'default'} />
                  {d.vip ? fieldError(errs.vip) : null}
                </div>
              )}
            </FormGroup>
            {dnsAvailable && <DnsNameField id="wiz-dns-name" value={d.dnsName} onChange={(v) => setD({ ...d, dnsName: v })} domain={domain} help={t('lb.dnsNameHelp')} placeholder="web" />}
          </Form>
        </WizardStep>
        <WizardStep name={t('lb.wizListener')} id="wiz-listener" footer={{ isNextDisabled: !!errs.port, nextButtonText: t('lb.wizNext'), backButtonText: t('lb.wizBack'), cancelButtonText: t('common.cancel') }}>
          <Form isHorizontal>
            <FormGroup fieldId="wiz-l-enabled">
              <Checkbox id="wiz-l-enabled" label={t('lb.wizAddListener')} isChecked={l.enabled} onChange={(_e, v) => setL({ ...l, enabled: v })} />
            </FormGroup>
            {l.enabled && (
              <>
                <FormGroup label={t('lb.protocol')} fieldId="wiz-l-protocol" role="radiogroup" isInline>
                  {['TCP', 'UDP', 'SCTP'].map((x) => (
                    <Radio key={x} id={`wiz-l-${x}`} name="wiz-l-protocol" label={x} isChecked={l.protocol === x} onChange={() => setL({ ...l, protocol: x })} />
                  ))}
                </FormGroup>
                <NumField id="wiz-l-port" label={t('lb.port')} value={l.port} onChange={(v) => { setL({ ...l, port: v }); setP({ ...p, memberPort: v }); }} error={errs.port} isRequired />
                <FormGroup label={t('common.name')} fieldId="wiz-l-name">
                  <TextInput id="wiz-l-name" value={l.name} onChange={(_e, v) => setL({ ...l, name: v })} placeholder={`${l.protocol.toLowerCase()}-${l.port}`} />
                </FormGroup>
              </>
            )}
          </Form>
        </WizardStep>
        <WizardStep name={t('lb.wizPool')} id="wiz-pool" isDisabled={!l.enabled} footer={{ isNextDisabled: !!errs.memberPort, nextButtonText: t('lb.wizNext'), backButtonText: t('lb.wizBack'), cancelButtonText: t('common.cancel') }}>
          <Form isHorizontal>
            <FormGroup fieldId="wiz-p-enabled">
              <Checkbox id="wiz-p-enabled" label={t('lb.wizAddPool')} isChecked={p.enabled} onChange={(_e, v) => setP({ ...p, enabled: v })} />
            </FormGroup>
            {p.enabled && (
              <>
                <FormGroup label={t('common.name')} fieldId="wiz-p-name">
                  <TextInput id="wiz-p-name" value={p.name} onChange={(_e, v) => setP({ ...p, name: v })} placeholder={`${d.name || 'lb'}-pool`} />
                </FormGroup>
                <NumField id="wiz-p-port" label={t('lb.wizMemberPort')} value={p.memberPort} onChange={(v) => setP({ ...p, memberPort: v })} error={errs.memberPort} isRequired />
                <FormGroup label={`${t('lb.members')} (${t('lb.wizSelected', { n: p.members.length })})`} fieldId="wiz-members" role="group">
                  {cands.length ? (
                    <div style={{ border: '1px solid var(--ovirt-border)', padding: '6px 10px', maxHeight: 220, overflow: 'auto', background: '#fff' }} data-testid="wiz-members">
                      {cands.map((c) => (
                        <Checkbox key={c.id} id={`wiz-m-${c.id}`} label={ctx.portLabel(c)} isChecked={p.members.includes(c.id)} onChange={(_e, v) => toggleMember(c.id, v)} />
                      ))}
                    </div>
                  ) : (
                    <Alert variant="info" isInline isPlain title={t('lb.wizNoCandidates')} />
                  )}
                  {fieldHelp(t('lb.wizMembersHelp'))}
                </FormGroup>
              </>
            )}
          </Form>
        </WizardStep>
        <WizardStep name={t('lb.wizHm')} id="wiz-hm" isDisabled={!poolOn} footer={{ isNextDisabled: !!errs.timeout || !!errs.retries, nextButtonText: t('lb.wizNext'), backButtonText: t('lb.wizBack'), cancelButtonText: t('common.cancel') }}>
          <Form isHorizontal>
            {hmType.type ? (
              <>
                <FormGroup fieldId="wiz-h-enabled">
                  <Checkbox id="wiz-h-enabled" label={`${t('lb.wizAddHm')} (${hmType.type})`} isChecked={h.enabled} onChange={(_e, v) => setH({ ...h, enabled: v })} />
                </FormGroup>
                {h.enabled && (
                  <>
                    <NumField id="wiz-h-delay" label={t('lb.hmDelay')} value={h.delay} onChange={(v) => setH({ ...h, delay: v })} isRequired />
                    <NumField id="wiz-h-timeout" label={t('lb.hmTimeout')} value={h.timeout} onChange={(v) => setH({ ...h, timeout: v })} error={errs.timeout} isRequired />
                    <NumField id="wiz-h-retries" label={t('lb.hmRetries')} value={h.retries} onChange={(v) => setH({ ...h, retries: v })} error={errs.retries} isRequired />
                    <NumField id="wiz-h-retries-down" label={t('lb.hmRetriesDown')} value={h.retriesDown} onChange={(v) => setH({ ...h, retriesDown: v })} />
                  </>
                )}
              </>
            ) : (
              <Alert variant="info" isInline isPlain title={t('lb.hmNotSupported', { reason: t(hmType.reason!) })} />
            )}
          </Form>
        </WizardStep>
        <WizardStep name={t('lb.wizReview')} id="wiz-review" footer={{ nextButtonText: t('lb.wizCreate'), backButtonText: t('lb.wizBack'), cancelButtonText: t('common.cancel') }}>
          {error != null && (
            <Alert variant="danger" isInline title={t('common.providerError')} style={{ marginBottom: 12 }} data-testid="dialog-error">
              {errorMessage(error)}
            </Alert>
          )}
          <div className="ovn-wiz-review-bar">
            <Alert variant="info" isInline isPlain title={t('lb.wizReviewBody')} />
            <ToggleGroup isCompact aria-label={t('lb.wizReview')}>
              <ToggleGroupItem text="JSON" isSelected={review === 'json'} onChange={() => setReview('json')} data-testid="wiz-view-json" />
              <ToggleGroupItem text={t('lb.wizScheme')} isSelected={review === 'scheme'} onChange={() => setReview('scheme')} data-testid="wiz-view-scheme" />
            </ToggleGroup>
          </div>
          {review === 'json' ? (
            <>
              <CodeBlock>
                <CodeBlockCode data-testid="wiz-review-json">{JSON.stringify({ loadbalancer: body() }, null, 2)}</CodeBlockCode>
              </CodeBlock>
              {dnsName && (
                <CodeBlock style={{ marginTop: 12 }}>
                  <CodeBlockCode data-testid="wiz-review-dns">{`PUT /v2.0/ports/{vip_port_id}\n${JSON.stringify({ port: { dns_name: dnsName } }, null, 2)}`}</CodeBlockCode>
                </CodeBlock>
              )}
            </>
          ) : (
            <LbDraftScheme body={body()} ctx={ctx} />
          )}
        </WizardStep>
      </Wizard>
    </Modal>
  );
}

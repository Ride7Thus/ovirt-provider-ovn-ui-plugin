import { FormGroup, FormSelect, FormSelectOption, List, ListItem, Radio, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { parseCidr, type SecurityGroup, type SecurityGroupRuleCreate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useSecurityGroups } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldError } from '../subnets/SubnetFields';
import { TEMPLATES } from './rules';

type Proto = 'any' | 'tcp' | 'udp' | 'icmp' | 'sctp' | 'other';

interface State {
  template: string;
  direction: 'ingress' | 'egress';
  ethertype: 'IPv4' | 'IPv6';
  proto: Proto;
  protoNum: string;
  portMin: string;
  portMax: string;
  icmpType: string;
  icmpCode: string;
  remote: 'any' | 'cidr' | 'group';
  cidr: string;
  groupId: string;
  description: string;
}

const initial: State = {
  template: 'custom',
  direction: 'ingress',
  ethertype: 'IPv4',
  proto: 'tcp',
  protoNum: '',
  portMin: '',
  portMax: '',
  icmpType: '',
  icmpCode: '',
  remote: 'any',
  cidr: '',
  groupId: '',
  description: '',
};

const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
const inRange = (s: string, lo: number, hi: number) => s.trim() === '' || (/^\d+$/.test(s.trim()) && Number(s) >= lo && Number(s) <= hi);

export function RuleDialog({ group, onClose }: { group: SecurityGroup; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const groups = useSecurityGroups();
  const [s, setS] = useState<State>(initial);
  const set = <K extends keyof State>(k: K, v: State[K]) => setS((x) => ({ ...x, [k]: v }));
  const tpl = TEMPLATES.find((x) => x.key === s.template)!;
  const multi = tpl.rules.length > 1;

  const applyTemplate = (key: string) => {
    const t1 = TEMPLATES.find((x) => x.key === key)!;
    if (t1.rules.length !== 1) return setS((x) => ({ ...x, template: key }));
    const r = t1.rules[0];
    const proto = (r.protocol ?? 'any') as Proto;
    setS((x) => ({
      ...x,
      template: key,
      direction: r.direction,
      proto,
      portMin: proto !== 'icmp' && r.port_range_min != null ? String(r.port_range_min) : '',
      portMax: proto !== 'icmp' && r.port_range_max != null ? String(r.port_range_max) : '',
      icmpType: '',
      icmpCode: '',
      description: r.description ?? '',
    }));
  };

  const ports = s.proto === 'tcp' || s.proto === 'udp' || s.proto === 'sctp';
  const cidr = parseCidr(s.cidr);
  const errors = {
    portMin: ports && !inRange(s.portMin, 1, 65535) ? t('sg.errPort') : undefined,
    portMax: ports && !inRange(s.portMax, 1, 65535) ? t('sg.errPort') : ports && s.portMin && s.portMax && Number(s.portMin) > Number(s.portMax) ? t('sg.errRange') : undefined,
    protoNum: s.proto === 'other' && (!s.protoNum.trim() || !inRange(s.protoNum, 0, 255)) ? t('sg.errProto') : undefined,
    icmpType: s.proto === 'icmp' && !inRange(s.icmpType, 0, 255) ? t('sg.errIcmp') : undefined,
    icmpCode: s.proto === 'icmp' && (!inRange(s.icmpCode, 0, 255) || (s.icmpCode.trim() !== '' && s.icmpType.trim() === '')) ? t('sg.errIcmp') : undefined,
    cidr: s.remote === 'cidr' && (!cidr || (cidr.version === 4) !== (s.ethertype === 'IPv4')) ? t('sg.errCidr', { ethertype: s.ethertype }) : undefined,
    group: s.remote === 'group' && !s.groupId ? 'required' : undefined,
  };
  const valid = multi || !Object.values(errors).some(Boolean);

  const body = (): SecurityGroupRuleCreate[] => {
    if (s.template !== 'custom' && multi) return tpl.rules.map((r) => ({ ...r, ethertype: r.ethertype ?? 'IPv4', security_group_id: group.id }));
    const r: SecurityGroupRuleCreate = { security_group_id: group.id, direction: s.direction, ethertype: s.ethertype };
    if (s.proto === 'other') r.protocol = s.protoNum.trim();
    else if (s.proto === 'icmp') r.protocol = s.ethertype === 'IPv6' ? 'ipv6-icmp' : 'icmp';
    else if (s.proto !== 'any') r.protocol = s.proto;
    if (ports) {
      if (num(s.portMin) !== undefined) r.port_range_min = num(s.portMin);
      if (num(s.portMax) !== undefined || num(s.portMin) !== undefined) r.port_range_max = num(s.portMax) ?? num(s.portMin);
    }
    if (s.proto === 'icmp') {
      if (num(s.icmpType) !== undefined) r.port_range_min = num(s.icmpType);
      if (num(s.icmpCode) !== undefined) r.port_range_max = num(s.icmpCode);
    }
    if (s.remote === 'cidr') r.remote_ip_prefix = s.cidr.trim();
    if (s.remote === 'group') r.remote_group_id = s.groupId;
    if (s.description.trim()) r.description = s.description.trim();
    return [r];
  };

  const save = useApiMutation(
    async () => {
      const rules = body();
      for (const rule of rules) await api.network.POST('/security-group-rules', { body: { security_group_rule: rule } });
      return rules.length;
    },
    { invalidate: [keys.securityGroups], success: (_a, n) => t('sg.rulesAdded', { n, name: group.name }) },
  );

  return (
    <FormModal id="rule" title={t('sg.addRule')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={valid}>
      <FormGroup label={t('sg.template')} fieldId="rule-template">
        <FormSelect id="rule-template" value={s.template} onChange={(_e, v) => applyTemplate(v)}>
          {TEMPLATES.map((x) => (
            <FormSelectOption key={x.key} value={x.key} label={t(x.label)} />
          ))}
        </FormSelect>
      </FormGroup>
      {multi ? (
        <FormGroup label={t('sg.rules')} fieldId="rule-list">
          <List data-testid="template-rules">
            {tpl.rules.map((r, i) => (
              <ListItem key={i} className="ovn-mono">{`${r.direction} ${r.ethertype ?? 'IPv4'} ${r.protocol ?? t('sg.any')} ${r.port_range_min ?? ''} ${r.description ?? ''}`}</ListItem>
            ))}
          </List>
        </FormGroup>
      ) : (
        <>
          <FormGroup label={t('sg.direction')} fieldId="rule-direction" role="radiogroup" isInline>
            <Radio id="rule-ingress" name="rule-direction" label={t('sg.ingressLong')} isChecked={s.direction === 'ingress'} onChange={() => set('direction', 'ingress')} />
            <Radio id="rule-egress" name="rule-direction" label={t('sg.egressLong')} isChecked={s.direction === 'egress'} onChange={() => set('direction', 'egress')} />
          </FormGroup>
          <FormGroup label={t('sg.ethertype')} fieldId="rule-ethertype" role="radiogroup" isInline>
            <Radio id="rule-ipv4" name="rule-ethertype" label="IPv4" isChecked={s.ethertype === 'IPv4'} onChange={() => set('ethertype', 'IPv4')} />
            <Radio id="rule-ipv6" name="rule-ethertype" label="IPv6" isChecked={s.ethertype === 'IPv6'} onChange={() => set('ethertype', 'IPv6')} />
          </FormGroup>
          <FormGroup label={t('sg.protocol')} fieldId="rule-protocol">
            <FormSelect id="rule-protocol" value={s.proto} onChange={(_e, v) => set('proto', v as Proto)} style={{ maxWidth: 260 }}>
              <FormSelectOption value="any" label={t('sg.protocolAny')} />
              <FormSelectOption value="tcp" label="TCP" />
              <FormSelectOption value="udp" label="UDP" />
              <FormSelectOption value="icmp" label={s.ethertype === 'IPv6' ? 'ICMPv6' : 'ICMP'} />
              <FormSelectOption value="sctp" label="SCTP" />
              <FormSelectOption value="other" label={t('sg.protocolOther')} />
            </FormSelect>
          </FormGroup>
          {s.proto === 'other' && (
            <FormGroup label={t('sg.protocolNumber')} fieldId="rule-proto-num" isRequired>
              <TextInput id="rule-proto-num" value={s.protoNum} onChange={(_e, v) => set('protoNum', v)} style={{ maxWidth: 120 }} validated={errors.protoNum && s.protoNum ? 'error' : 'default'} />
              {s.protoNum ? fieldError(errors.protoNum) : null}
            </FormGroup>
          )}
          {ports && (
            <FormGroup label={t('sg.ports.range')} fieldId="rule-port-min">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <TextInput id="rule-port-min" aria-label={t('sg.portMin')} placeholder={t('sg.portMin')} value={s.portMin} onChange={(_e, v) => set('portMin', v)} style={{ width: 120 }} validated={errors.portMin ? 'error' : 'default'} />
                <span>–</span>
                <TextInput id="rule-port-max" aria-label={t('sg.portMax')} placeholder={t('sg.portMax')} value={s.portMax} onChange={(_e, v) => set('portMax', v)} style={{ width: 120 }} validated={errors.portMax ? 'error' : 'default'} />
              </div>
              {fieldError(errors.portMin ?? errors.portMax)}
            </FormGroup>
          )}
          {s.proto === 'icmp' && (
            <FormGroup label={`${t('sg.icmpType')} / ${t('sg.icmpCode')}`} fieldId="rule-icmp-type">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <TextInput id="rule-icmp-type" aria-label={t('sg.icmpType')} placeholder={t('sg.icmpAny')} value={s.icmpType} onChange={(_e, v) => set('icmpType', v)} style={{ width: 120 }} validated={errors.icmpType ? 'error' : 'default'} />
                <span>/</span>
                <TextInput id="rule-icmp-code" aria-label={t('sg.icmpCode')} placeholder={t('sg.icmpAny')} value={s.icmpCode} onChange={(_e, v) => set('icmpCode', v)} style={{ width: 120 }} validated={errors.icmpCode ? 'error' : 'default'} />
              </div>
              {fieldError(errors.icmpType ?? errors.icmpCode)}
            </FormGroup>
          )}
          <FormGroup label={t('sg.remote')} fieldId="rule-remote" role="radiogroup">
            <Radio id="rule-remote-any" name="rule-remote" label={t('sg.remoteAny')} isChecked={s.remote === 'any'} onChange={() => set('remote', 'any')} />
            <Radio id="rule-remote-cidr" name="rule-remote" label={t('sg.remoteCidr')} isChecked={s.remote === 'cidr'} onChange={() => set('remote', 'cidr')} />
            {s.remote === 'cidr' && (
              <div style={{ marginLeft: 24 }}>
                <TextInput id="rule-cidr" aria-label={t('sg.remoteCidr')} value={s.cidr} onChange={(_e, v) => set('cidr', v)} placeholder={s.ethertype === 'IPv4' ? '192.0.2.0/24' : '2001:db8::/32'} style={{ maxWidth: 260 }} validated={errors.cidr && s.cidr ? 'error' : 'default'} />
                {s.cidr ? fieldError(errors.cidr) : null}
              </div>
            )}
            <Radio id="rule-remote-group" name="rule-remote" label={t('sg.remoteGroup')} isChecked={s.remote === 'group'} onChange={() => set('remote', 'group')} />
            {s.remote === 'group' && (
              <div style={{ marginLeft: 24 }}>
                <FormSelect id="rule-group" aria-label={t('sg.remoteGroup')} value={s.groupId} onChange={(_e, v) => set('groupId', v)} style={{ maxWidth: 260 }}>
                  <FormSelectOption value="" label="—" isPlaceholder />
                  {(groups.data ?? []).map((g) => (
                    <FormSelectOption key={g.id} value={g.id} label={g.id === group.id ? `${g.name} (this group)` : g.name} />
                  ))}
                </FormSelect>
              </div>
            )}
          </FormGroup>
          <FormGroup label={t('sg.description')} fieldId="rule-description">
            <TextInput id="rule-description" value={s.description} onChange={(_e, v) => set('description', v)} />
          </FormGroup>
        </>
      )}
    </FormModal>
  );
}

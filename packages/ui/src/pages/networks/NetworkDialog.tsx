// New / Edit Network. The provider fields of a physical network are sent on
// every update: left out, the provider removes the localnet port. The metadata
// service (ovn_metadata_enabled) is always sent as shown, so the provider's
// ovn-metadata-enabled-default does not apply to networks made here; it is not
// available with a physical network (the provider answers 400).
//
// DNS names (the dns-integration extension, shown only when the provider
// lists it): the switch with the domain sets dns_domain, '' turns it off.
// Without the extension the provider ignores dns_domain, so it is not sent.
import { Checkbox, FormGroup, FormSection, FormSelect, FormSelectOption, NumberInput, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { DNS_EXTENSION, dnsDomainError, normalizeDnsDomain, type Network, type NetworkCreate, type NetworkUpdate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useExtensions } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { emptySubnet, fieldError, fieldHelp, SubnetFields, subnetBody, validateSubnet, type SubnetFormState } from '../subnets/SubnetFields';

interface State {
  name: string;
  mtu: string;
  portSecurity: boolean;
  metadata: boolean;
  physical: boolean;
  type: 'flat' | 'vlan';
  physnet: string;
  vlan: string;
  withSubnet: boolean;
  subnet: SubnetFormState;
  dns: boolean;
  dnsDomain: string;
}

function fromNetwork(n?: Network): State {
  return {
    name: n?.name ?? '',
    mtu: n ? String(n.mtu) : '',
    portSecurity: n?.port_security_enabled ?? false,
    metadata: n?.ovn_metadata_enabled ?? false,
    physical: !!n?.['provider:network_type'],
    type: n?.['provider:network_type'] ?? 'flat',
    physnet: n?.['provider:physical_network'] ?? '',
    vlan: n?.['provider:segmentation_id'] != null ? String(n['provider:segmentation_id']) : '',
    withSubnet: false,
    subnet: emptySubnet(),
    dns: !!n?.dns_domain,
    dnsDomain: n?.dns_domain?.replace(/\.$/, '') ?? '',
  };
}

/** New / Edit Network. For "new", optionally creates the subnet right away. */
export function NetworkDialog({ network, onClose }: { network?: Network; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const [s, setS] = useState<State>(() => fromNetwork(network));
  const set = <K extends keyof State>(k: K, v: State[K]) => setS((x) => ({ ...x, [k]: v }));
  const isNew = !network;
  const extensions = useExtensions();
  const dnsAvailable = !!extensions.data?.some((e) => e.alias === DNS_EXTENSION);
  const dnsDomain = normalizeDnsDomain(s.dnsDomain);

  const vlanNum = Number(s.vlan);
  const errors = {
    dnsDomain: dnsAvailable && s.dns ? (dnsDomain ? dnsDomainError(dnsDomain) : 'required') : undefined,
    name: !s.name.trim() ? 'required' : undefined,
    mtu: s.mtu && (!/^\d+$/.test(s.mtu) || Number(s.mtu) < 68 || Number(s.mtu) > 65535) ? '68 – 65535' : undefined,
    physnet: s.physical && !s.physnet.trim() ? 'required' : undefined,
    vlan: s.physical && s.type === 'vlan' && (!/^\d+$/.test(s.vlan) || vlanNum < 0 || vlanNum > 4094) ? '0 – 4094' : undefined,
  };
  const subnetErrors = s.withSubnet ? validateSubnet(s.subnet, t) : {};
  const valid = !Object.values(errors).some(Boolean) && !Object.values(subnetErrors).some(Boolean);

  const save = useApiMutation(
    async () => {
      const body: NetworkUpdate = { name: s.name.trim(), port_security_enabled: s.portSecurity, ovn_metadata_enabled: s.metadata && !s.physical };
      if (s.mtu) body.mtu = Number(s.mtu);
      if (s.physical) {
        body['provider:network_type'] = s.type;
        body['provider:physical_network'] = s.physnet.trim();
        if (s.type === 'vlan') body['provider:segmentation_id'] = vlanNum;
      }
      if (dnsAvailable && (s.dns || !isNew)) body.dns_domain = s.dns ? dnsDomain : '';
      if (isNew) {
        const created = (await api.network.POST('/networks', { body: { network: body as NetworkCreate } })).data!.network;
        if (s.withSubnet) await api.network.POST('/subnets', { body: { subnet: subnetBody(s.subnet, created.id) } });
        return created;
      }
      return (await api.network.PUT('/networks/{network_id}', { params: { path: { network_id: network.id } }, body: { network: body } })).data!.network;
    },
    {
      invalidate: [keys.networks, keys.subnets],
      success: (_a, n) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.network'), name: n.name }),
    },
  );

  return (
    <FormModal
      id="network"
      title={t(isNew ? 'net.newTitle' : 'net.editTitle')}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined)}
      canSubmit={valid}
      variant="medium"
    >
      <FormGroup label={t('common.name')} fieldId="net-name" isRequired>
        <TextInput id="net-name" value={s.name} onChange={(_e, v) => set('name', v)} isRequired autoFocus />
      </FormGroup>
      <FormGroup label={t('net.mtu')} fieldId="net-mtu">
        <TextInput id="net-mtu" value={s.mtu} onChange={(_e, v) => set('mtu', v.replace(/\D/g, ''))} placeholder="1442" validated={errors.mtu ? 'error' : 'default'} style={{ maxWidth: 140 }} />
        {errors.mtu ? fieldError(errors.mtu) : fieldHelp(t('net.mtuHelp'))}
      </FormGroup>
      <FormGroup fieldId="net-ps">
        <Checkbox id="net-ps" label={t('net.portSecurity')} description={t('net.portSecurityHelp')} isChecked={s.portSecurity} onChange={(_e, v) => set('portSecurity', v)} />
      </FormGroup>
      <FormGroup fieldId="net-metadata">
        <Checkbox
          id="net-metadata"
          label={t('net.metadata')}
          description={t(s.physical ? 'net.metadataPhysical' : 'net.metadataHelp')}
          isChecked={s.metadata && !s.physical}
          isDisabled={s.physical}
          onChange={(_e, v) => set('metadata', v)}
        />
      </FormGroup>
      {dnsAvailable && (
        <>
          <FormGroup fieldId="net-dns">
            <Checkbox id="net-dns" label={t('net.dns')} description={t('net.dnsHelp')} isChecked={s.dns} onChange={(_e, v) => set('dns', v)} />
          </FormGroup>
          {s.dns && (
            <FormGroup label={t('net.dnsDomain')} fieldId="net-dns-domain" isRequired>
              <TextInput
                id="net-dns-domain"
                value={s.dnsDomain}
                onChange={(_e, v) => set('dnsDomain', v)}
                placeholder="prod.example.org"
                validated={errors.dnsDomain && s.dnsDomain.trim() ? 'error' : 'default'}
                style={{ maxWidth: 360 }}
              />
              {errors.dnsDomain && s.dnsDomain.trim() ? fieldError(errors.dnsDomain) : fieldHelp(t('net.dnsDomainHelp'))}
            </FormGroup>
          )}
        </>
      )}
      <FormGroup fieldId="net-physical">
        <Checkbox id="net-physical" label={t('net.physical')} isChecked={s.physical} onChange={(_e, v) => set('physical', v)} />
      </FormGroup>
      {s.physical && (
        <FormSection>
          <FormGroup label={t('net.networkType')} fieldId="net-type">
            <FormSelect id="net-type" value={s.type} onChange={(_e, v) => set('type', v as State['type'])} style={{ maxWidth: 200 }}>
              <FormSelectOption value="flat" label={t('net.typeFlat')} />
              <FormSelectOption value="vlan" label="VLAN" />
            </FormSelect>
          </FormGroup>
          <FormGroup label={t('net.physicalNetwork')} fieldId="net-physnet" isRequired>
            <TextInput id="net-physnet" value={s.physnet} onChange={(_e, v) => set('physnet', v)} placeholder="physnet1" />
            {fieldHelp(t('net.physicalHelp'))}
          </FormGroup>
          {s.type === 'vlan' && (
            <FormGroup label={t('net.vlanId')} fieldId="net-vlan" isRequired>
              <NumberInput
                id="net-vlan"
                value={s.vlan === '' ? '' : vlanNum}
                min={0}
                max={4094}
                onMinus={() => set('vlan', String(Math.max(0, (vlanNum || 0) - 1)))}
                onPlus={() => set('vlan', String(Math.min(4094, (vlanNum || 0) + 1)))}
                onChange={(e) => set('vlan', (e.target as HTMLInputElement).value.replace(/\D/g, ''))}
                inputName="net-vlan"
                inputAriaLabel={t('net.vlanId')}
                validated={errors.vlan && s.vlan ? 'error' : 'default'}
              />
              {errors.vlan && s.vlan ? fieldError(errors.vlan) : null}
            </FormGroup>
          )}
        </FormSection>
      )}
      {isNew && (
        <>
          <FormGroup fieldId="net-with-subnet">
            <Checkbox id="net-with-subnet" label={t('net.createSubnet')} isChecked={s.withSubnet} onChange={(_e, v) => set('withSubnet', v)} />
          </FormGroup>
          {s.withSubnet && (
            <FormSection>
              <SubnetFields value={s.subnet} onChange={(v) => set('subnet', v)} errors={subnetErrors} prefix="net-subnet" />
            </FormSection>
          )}
        </>
      )}
    </FormModal>
  );
}

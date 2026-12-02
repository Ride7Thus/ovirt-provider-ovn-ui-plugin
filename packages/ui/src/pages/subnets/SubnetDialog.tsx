// New / Edit Subnet. The provider cannot remove a gateway, so an emptied
// gateway field keeps it when editing.
import { FormGroup, FormSelect, FormSelectOption, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import type { Network, Subnet, SubnetUpdate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useNetworks, useSubnets } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { emptySubnet, dnsList, fieldHelp, SubnetFields, subnetBody, validateSubnet, type SubnetFormState } from './SubnetFields';

function fromSubnet(s: Subnet): SubnetFormState {
  return {
    name: s.name ?? '',
    ipVersion: s.ip_version as 4 | 6,
    cidr: s.cidr,
    gatewayMode: 'custom',
    gateway: s.gateway_ip ?? '',
    dns: s.dns_nameservers.join('\n'),
    ipv6Mode: s.ipv6_address_mode === 'dhcpv6-stateless' ? 'dhcpv6-stateless' : 'dhcpv6-stateful',
  };
}

/** New Subnet (network selectable, or fixed by `network`) / Edit Subnet (name, gateway, DNS). */
export function SubnetDialog({ subnet, network, onClose }: { subnet?: Subnet; network?: Network; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const networks = useNetworks();
  const subnets = useSubnets();
  const isNew = !subnet;
  const [f, setF] = useState<SubnetFormState>(() => (subnet ? fromSubnet(subnet) : emptySubnet()));
  const taken = new Set((subnets.data ?? []).map((s) => s.network_id));
  const free = (networks.data ?? []).filter((n) => !taken.has(n.id)).sort((a, b) => a.name.localeCompare(b.name));
  const [networkId, setNetworkId] = useState<string>(network?.id ?? subnet?.network_id ?? '');
  const effectiveNet = networkId || free[0]?.id || '';
  const errors = validateSubnet(f, t, isNew);
  if (!isNew && f.gatewayMode === 'custom' && !f.gateway.trim()) delete errors.gateway;
  const valid = !Object.values(errors).some(Boolean) && (!isNew || !!effectiveNet);

  const save = useApiMutation(
    async () => {
      if (isNew) {
        return (await api.network.POST('/subnets', { body: { subnet: subnetBody(f, effectiveNet) } })).data!.subnet;
      }
      const body: SubnetUpdate = { name: f.name.trim(), dns_nameservers: dnsList(f.dns) };
      if (f.gateway.trim() && f.gateway.trim() !== subnet.gateway_ip) body.gateway_ip = f.gateway.trim();
      return (await api.network.PUT('/subnets/{subnet_id}', { params: { path: { subnet_id: subnet.id } }, body: { subnet: body } })).data!.subnet;
    },
    {
      invalidate: [keys.subnets, keys.networks],
      success: (_a, s) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.subnet'), name: s.name || s.cidr }),
    },
  );

  const fixedNet = network ?? (subnet ? networks.data?.find((n) => n.id === subnet.network_id) : undefined);

  return (
    <FormModal id="subnet" title={t(isNew ? 'sub.newTitle' : 'sub.editTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={valid}>
      <FormGroup label={t('sub.network')} fieldId="subnet-network" isRequired>
        {fixedNet || !isNew ? (
          <TextInput id="subnet-network" value={fixedNet?.name ?? subnet?.network_id ?? ''} isDisabled />
        ) : (
          <>
            <FormSelect id="subnet-network" value={effectiveNet} onChange={(_e, v) => setNetworkId(v)} isDisabled={!free.length}>
              {free.map((n) => (
                <FormSelectOption key={n.id} value={n.id} label={n.name} />
              ))}
              {!free.length && <FormSelectOption value="" label={t('sub.noFreeNetworks')} />}
            </FormSelect>
            {fieldHelp(t('net.oneSubnet'))}
          </>
        )}
      </FormGroup>
      <SubnetFields value={f} onChange={setF} errors={errors} mode={isNew ? 'create' : 'edit'} />
    </FormModal>
  );
}

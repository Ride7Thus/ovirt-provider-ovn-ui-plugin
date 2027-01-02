import { FormGroup, FormSelect, FormSelectOption, Radio } from '@patternfly/react-core';
import { useState } from 'react';
import type { Router } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { isServicePort, useApiMutation } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldHelp } from '../subnets/SubnetFields';
import { ROUTER_INVALIDATE } from './RouterDialog';
import { useRouterInfo } from './routerCtx';

/**
 * add_router_interface by subnet (router takes the subnet's gateway IP) or by
 * an existing port. A port is offered when it has one address, belongs to no
 * VM or device (it would become the router's) and the router has no interface
 * on its subnet yet: another router may be there, as on a transit network.
 */
export function InterfaceDialog({ router, onClose }: { router: Router; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useRouterInfo();
  const routerName = (id: string) => ctx.routers.data?.find((r) => r.id === id)?.name ?? id.slice(0, 8);
  const gwSubnet = router.external_gateway_info?.external_fixed_ips[0]?.subnet_id;

  const subnets = [...(ctx.subnets.data ?? [])]
    .filter((s) => s.id !== gwSubnet)
    .sort((a, b) => (a.name ?? a.cidr).localeCompare(b.name ?? b.cidr))
    .map((s) => {
      const on = ctx.subnetRouter.get(s.id);
      const reason = !s.gateway_ip ? t('rt.ifNoGateway') : on ? t('rt.ifOnRouter', { name: routerName(on) }) : '';
      return { s, reason };
    });
  const own = new Set(ctx.byRouter.get(router.id)?.interfaces.map((i) => i.subnet?.id) ?? []);
  const ports = (ctx.ports.data ?? []).filter((p) => {
    const f = p.fixed_ips[0];
    if (p.fixed_ips.length > 1) return false;
    return !isServicePort(p) && !p.device_id && f?.ip_address && f.subnet_id && !own.has(f.subnet_id) && f.subnet_id !== gwSubnet;
  });
  const firstFree = subnets.find((x) => !x.reason)?.s.id ?? '';
  const [mode, setMode] = useState<'subnet' | 'port'>('subnet');
  const [subnetId, setSubnetId] = useState(firstFree);
  const [portId, setPortId] = useState(ports[0]?.id ?? '');
  const chosenSubnet = subnets.find((x) => x.s.id === subnetId);
  const valid = mode === 'subnet' ? !!chosenSubnet && !chosenSubnet.reason : !!portId;

  const add = useApiMutation(
    async () =>
      (
        await api.network.PUT('/routers/{router_id}/add_router_interface', {
          params: { path: { router_id: router.id } },
          body: mode === 'subnet' ? { subnet_id: subnetId } : { port_id: portId },
        })
      ).data!,
    {
      invalidate: ROUTER_INVALIDATE,
      success: () => {
        const ip = mode === 'subnet' ? chosenSubnet?.s.gateway_ip : ports.find((p) => p.id === portId)?.fixed_ips[0]?.ip_address;
        return t('rt.ifAdded', { ip: ip ?? '', name: router.name });
      },
    },
  );

  const netName = (id: string) => ctx.nets.get(id)?.name ?? id.slice(0, 8);

  return (
    <FormModal id="interface" title={t('rt.addInterface')} isOpen onClose={onClose} onSubmit={() => add.mutateAsync(undefined)} canSubmit={valid}>
      <FormGroup fieldId="if-mode" role="radiogroup" label={t('rt.interfaces')}>
        <Radio id="if-by-subnet" name="if-mode" label={t('rt.ifBySubnet')} isChecked={mode === 'subnet'} onChange={() => setMode('subnet')} />
        <Radio id="if-by-port" name="if-mode" label={t('rt.ifByPort')} isChecked={mode === 'port'} onChange={() => setMode('port')} isDisabled={!ports.length} />
      </FormGroup>
      {mode === 'subnet' ? (
        <FormGroup label={t('rt.ifSubnet')} fieldId="if-subnet" isRequired>
          <FormSelect id="if-subnet" value={subnetId} onChange={(_e, v) => setSubnetId(v)}>
            {subnets.map(({ s, reason }) => (
              <FormSelectOption
                key={s.id}
                value={s.id}
                isDisabled={!!reason}
                label={`${s.name || s.id.slice(0, 8)} — ${s.cidr} (${netName(s.network_id)})${reason ? ` · ${reason}` : s.gateway_ip ? ` → ${s.gateway_ip}` : ''}`}
              />
            ))}
          </FormSelect>
          {!firstFree && fieldHelp(t('rt.ifNoCandidates'))}
        </FormGroup>
      ) : (
        <FormGroup label={t('rt.ifPort')} fieldId="if-port" isRequired>
          <FormSelect id="if-port" value={portId} onChange={(_e, v) => setPortId(v)}>
            {ports.map((p) => (
              <FormSelectOption key={p.id} value={p.id} label={`${p.name || p.id.slice(0, 8)} — ${p.fixed_ips[0]?.ip_address} (${netName(p.network_id)})`} />
            ))}
          </FormSelect>
        </FormGroup>
      )}
    </FormModal>
  );
}

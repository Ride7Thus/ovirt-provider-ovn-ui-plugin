import { Checkbox, FormGroup, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import type { Router, RouterCreate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldHelp } from '../subnets/SubnetFields';
import { gatewayBody, gatewayCandidates, gatewayErrors, GatewayFields, gatewayFromInfo, type GatewayState } from './GatewayFields';
import { putRouter, ROUTER_RENAME_SUPPORTED, routerPut, useRouterInfo } from './routerCtx';

/** Gateway changed compared with the router's current one? */
export function gatewayChanged(r: Router | undefined, g: GatewayState): boolean {
  const cur = gatewayFromInfo(r?.external_gateway_info);
  return cur.enabled !== g.enabled || (g.enabled && (cur.networkId !== g.networkId || cur.ip !== g.ip.trim() || cur.snat !== g.snat));
}

export const ROUTER_INVALIDATE = [keys.routers, keys.ports, keys.floatingips];

/** New / Edit Router: name, enabled, external gateway (set, change, clear). */
export function RouterDialog({ router, onClose }: { router?: Router; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useRouterInfo();
  const isNew = !router;
  const info = router ? ctx.byRouter.get(router.id) : undefined;
  const [name, setName] = useState(router?.name ?? '');
  const [enabled, setEnabled] = useState(router?.admin_state_up ?? true);
  const [gw, setGw] = useState<GatewayState>(() => gatewayFromInfo(router?.external_gateway_info));
  const subnet = gatewayCandidates(ctx.networks.data, ctx.subnets.data).find((c) => c.network.id === gw.networkId)?.subnet;
  const errors = gatewayErrors(gw, subnet, ctx.ports.data, router?.external_gateway_info?.external_fixed_ips[0]?.ip_address ?? undefined, t);
  const fipCount = info?.fips.length ?? 0;
  const valid = !!name.trim() && !Object.values(errors).some(Boolean) && !(fipCount && !gw.enabled && router?.external_gateway_info);

  const save = useApiMutation(
    async () => {
      if (isNew) {
        const body: RouterCreate = { name: name.trim(), admin_state_up: enabled };
        if (gw.enabled && subnet) body.external_gateway_info = gatewayBody(gw, subnet);
        return (await api.network.POST('/routers', { body: { router: body } })).data!.router;
      }
      const change = gatewayChanged(router, gw);
      const body = routerPut(router, { name: name.trim(), admin_state_up: enabled });
      if (change && gw.enabled && subnet) body.external_gateway_info = gatewayBody(gw, subnet);
      const updated = await putRouter(api, router.id, body);
      // a PUT cannot remove the gateway: the gateway port is removed like an interface
      if (change && !gw.enabled && info?.gatewayPort) {
        await api.network.PUT('/routers/{router_id}/remove_router_interface', { params: { path: { router_id: router.id } }, body: { port_id: info.gatewayPort.id } });
      }
      return updated;
    },
    { invalidate: ROUTER_INVALIDATE, success: (_a, r) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.router'), name: r.name }) },
  );

  return (
    <FormModal id="router" title={t(isNew ? 'rt.newTitle' : 'rt.editTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={valid}>
      <FormGroup label={t('common.name')} fieldId="rt-name" isRequired>
        <TextInput id="rt-name" value={name} onChange={(_e, v) => setName(v)} isRequired isDisabled={!isNew && !ROUTER_RENAME_SUPPORTED} />
        {!isNew && !ROUTER_RENAME_SUPPORTED && fieldHelp(t('rt.renameUnsupported'))}
      </FormGroup>
      <FormGroup fieldId="rt-enabled">
        <Checkbox id="rt-enabled" label={t('rt.enabled')} description={t('rt.enabledHelp')} isChecked={enabled} onChange={(_e, v) => setEnabled(v)} />
      </FormGroup>
      <GatewayFields
        value={gw}
        onChange={setGw}
        networks={ctx.networks.data}
        subnets={ctx.subnets.data}
        ports={ctx.ports.data}
        errors={errors}
        lockNetwork={fipCount > 0}
      />
      {fipCount > 0 && !gw.enabled && router?.external_gateway_info && (
        <FormGroup fieldId="rt-fips">{t('rt.clearGatewayFips', { ips: info!.fips.map((f) => f.floating_ip_address).join(', ') })}</FormGroup>
      )}
    </FormModal>
  );
}

/** Set / change the gateway only (from the "External gateway" tab). */
export function GatewayDialog({ router, onClose }: { router: Router; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const ctx = useRouterInfo();
  const info = ctx.byRouter.get(router.id);
  const [gw, setGw] = useState<GatewayState>(() => {
    const g = gatewayFromInfo(router.external_gateway_info);
    if (g.enabled) return g;
    const c = gatewayCandidates(ctx.networks.data, ctx.subnets.data)[0];
    return { enabled: true, networkId: c?.network.id ?? '', ip: '', snat: true };
  });
  const subnet = gatewayCandidates(ctx.networks.data, ctx.subnets.data).find((c) => c.network.id === gw.networkId)?.subnet;
  const errors = gatewayErrors(gw, subnet, ctx.ports.data, router.external_gateway_info?.external_fixed_ips[0]?.ip_address ?? undefined, t);
  const save = useApiMutation(
    async () =>
      await putRouter(api, router.id, routerPut(router, { external_gateway_info: gatewayBody(gw, subnet!) })),
    { invalidate: ROUTER_INVALIDATE, success: (_a, r) => t('common.updated', { kind: t('kind.router'), name: r.name }) },
  );
  return (
    <FormModal
      id="gateway"
      title={t(router.external_gateway_info ? 'rt.changeGateway' : 'rt.setGateway')}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined)}
      canSubmit={!!subnet && !Object.values(errors).some(Boolean) && gatewayChanged(router, gw)}
    >
      <GatewayFields
        value={gw}
        onChange={setGw}
        networks={ctx.networks.data}
        subnets={ctx.subnets.data}
        ports={ctx.ports.data}
        errors={errors}
        showToggle={false}
        lockNetwork={(info?.fips.length ?? 0) > 0}
      />
    </FormModal>
  );
}

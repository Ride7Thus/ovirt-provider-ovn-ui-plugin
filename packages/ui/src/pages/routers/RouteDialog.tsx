import { Alert, FormGroup, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { cidrContains, isValidIp, parseCidr, type Route, type Router } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldError } from '../subnets/SubnetFields';
import { putRouter, routerPut, useRouterInfo } from './routerCtx';

export function useSaveRoutes(router: Router) {
  const { t } = useT();
  const api = useApi();
  return useApiMutation(
    async (routes: Route[]) =>
      await putRouter(api, router.id, routerPut(router, { routes })),
    { invalidate: [keys.routers], success: () => t('rt.routesSaved', { name: router.name }) },
  );
}

/** Adds one route (extraroute); the provider takes the whole list in PUT /routers/{id}. */
export function RouteDialog({ router, onClose }: { router: Router; onClose: () => void }) {
  const { t } = useT();
  const ctx = useRouterInfo();
  const info = ctx.byRouter.get(router.id);
  const save = useSaveRoutes(router);
  const [destination, setDestination] = useState('');
  const [nexthop, setNexthop] = useState('');
  const dst = parseCidr(destination);
  const errors = {
    destination: destination && !dst ? t('rt.errCidr') : dst && router.routes.some((r) => parseCidr(r.destination)?.network === dst.network && parseCidr(r.destination)?.prefix === dst.prefix) ? t('rt.routeDuplicate') : undefined,
    nexthop: nexthop && !isValidIp(nexthop) ? t('rt.errNexthop') : undefined,
  };
  const defaultConflict = !!dst && dst.prefix === 0 && !!router.external_gateway_info;
  const subnets = [...(info?.interfaces.map((i) => i.subnet) ?? []), info?.gatewaySubnet].filter(Boolean);
  const outside = isValidIp(nexthop) && !subnets.some((s) => cidrContains(parseCidr(s!.cidr)!, nexthop));
  const valid = !!dst && isValidIp(nexthop) && !errors.destination && !defaultConflict;
  return (
    <FormModal
      id="route"
      title={t('rt.addRoute')}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync([...router.routes, { destination: destination.trim(), nexthop: nexthop.trim() }])}
      canSubmit={valid}
      variant="small"
    >
      <FormGroup label={t('rt.destination')} fieldId="route-destination" isRequired>
        <TextInput id="route-destination" value={destination} onChange={(_e, v) => setDestination(v)} placeholder="192.168.100.0/24" validated={errors.destination ? 'error' : 'default'} />
        {fieldError(errors.destination)}
      </FormGroup>
      <FormGroup label={t('rt.nexthop')} fieldId="route-nexthop" isRequired>
        <TextInput id="route-nexthop" value={nexthop} onChange={(_e, v) => setNexthop(v)} placeholder="10.0.0.254" validated={errors.nexthop ? 'error' : 'default'} />
        {fieldError(errors.nexthop)}
      </FormGroup>
      {defaultConflict && <Alert variant="danger" isInline isPlain title={t('rt.routeDefaultConflict')} />}
      {outside && !defaultConflict && <Alert variant="warning" isInline isPlain title={t('rt.routeNexthopOutside')} data-testid="route-outside" />}
    </FormModal>
  );
}

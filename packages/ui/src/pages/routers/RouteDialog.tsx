// Add Route: a destination and a next hop. Routes are (destination, next hop)
// pairs: a second next hop for a destination makes ECMP routes. The next hops
// offered are the addresses of the routers this one shares a subnet with
// (transit networks), and the destinations offered are the subnets behind the
// chosen one.
import { Alert, FormGroup, Label, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { attachedSubnets, cidrContains, isValidIp, parseCidr, parseIp, routesVia, sameRoute, type Route, type Router } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useAtomicRoutes } from '../../app/data';
import { Muted } from '../../components/Bits';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldError, fieldHelp } from '../subnets/SubnetFields';
import { changeRoutes, useRouterInfo, useRouterLinks } from './routerCtx';

/** Adds or removes routes of a router, through extraroute-atomic when the provider has it. */
export function useRouteChange(router: Router) {
  const { t } = useT();
  const api = useApi();
  const atomic = useAtomicRoutes();
  return useApiMutation(async ({ change, routes }: { change: 'add' | 'remove'; routes: Route[] }) => await changeRoutes(api, router.id, change, routes, atomic), {
    invalidate: [keys.routers],
    success: () => t('rt.routesSaved', { name: router.name }),
  });
}

export function RouteDialog({ router, onClose }: { router: Router; onClose: () => void }) {
  const { t } = useT();
  const ctx = useRouterInfo();
  const info = ctx.byRouter.get(router.id);
  const links = useRouterLinks(router.id);
  const change = useRouteChange(router);
  const [destination, setDestination] = useState('');
  const [nexthop, setNexthop] = useState('');
  const dst = parseCidr(destination);
  const hop = parseIp(nexthop);
  const route = { destination: destination.trim(), nexthop: nexthop.trim() };
  const exists = !!dst && !!hop && router.routes.some((r) => sameRoute(r, route));
  const ecmp = !!dst && !!hop && !exists ? router.routes.filter((r) => sameRoute({ ...r, nexthop: route.nexthop }, route)) : [];
  const errors = {
    destination: destination && !dst ? t('rt.errCidr') : exists ? t('rt.routeExists') : undefined,
    nexthop: nexthop && !isValidIp(nexthop) ? t('rt.errNexthop') : dst && hop && dst.version !== hop.version ? t('rt.errVersion') : undefined,
  };
  const defaultConflict = !!dst && dst.prefix === 0 && !!router.external_gateway_info;
  const subnets = [...(info?.interfaces.map((i) => i.subnet) ?? []), info?.gatewaySubnet].filter(Boolean);
  const outside = isValidIp(nexthop) && !subnets.some((s) => cidrContains(parseCidr(s!.cidr)!, nexthop));
  const valid = !!dst && !!hop && !errors.destination && !errors.nexthop && !defaultConflict;

  const link = links.find((l) => hop && parseIp(l.peerIp)?.value === hop.value);
  const own = new Set(info?.interfaces.map((i) => i.subnet?.id) ?? []);
  const behind = link
    ? attachedSubnets(link.peer.id, { ports: ctx.ports.data ?? [], subnets: ctx.subnets.data ?? [] }).filter(
        (s) => !own.has(s.id) && parseCidr(s.cidr)?.version === hop?.version && !routesVia(router.routes, link.peerIp).some((r) => sameRoute(r, { destination: s.cidr, nexthop: link.peerIp })),
      )
    : [];

  return (
    <FormModal
      id="route"
      title={t('rt.addRoute')}
      isOpen
      onClose={onClose}
      onSubmit={() => change.mutateAsync({ change: 'add', routes: [route] })}
      canSubmit={valid}
      variant="small"
    >
      <FormGroup label={t('rt.nexthop')} fieldId="route-nexthop" isRequired>
        <TextInput id="route-nexthop" value={nexthop} onChange={(_e, v) => setNexthop(v)} placeholder="10.0.0.254" validated={errors.nexthop ? 'error' : 'default'} />
        {fieldError(errors.nexthop)}
        {links.length > 0 && (
          <div className="ovn-suggestions" data-testid="nexthop-suggestions">
            <Muted>{t('rt.linkedRouters')}:</Muted>
            {links.map((l) => (
              <Label key={l.peerPort.id} isCompact color={link === l ? 'blue' : 'grey'} onClick={() => setNexthop(l.peerIp)} data-testid={`nexthop-${l.peerIp}`}>
                {`${l.peerIp} — ${l.peer.name || l.peer.id.slice(0, 8)}`}
              </Label>
            ))}
          </div>
        )}
      </FormGroup>
      <FormGroup label={t('rt.destination')} fieldId="route-destination" isRequired>
        <TextInput id="route-destination" value={destination} onChange={(_e, v) => setDestination(v)} placeholder="192.168.100.0/24" validated={errors.destination ? 'error' : 'default'} />
        {fieldError(errors.destination)}
        {link && behind.length > 0 && (
          <div className="ovn-suggestions" data-testid="destination-suggestions">
            <Muted>{t('rt.behindRouter', { name: link.peer.name })}:</Muted>
            {behind.map((s) => (
              <Label key={s.id} isCompact color={destination === s.cidr ? 'blue' : 'grey'} onClick={() => setDestination(s.cidr)} data-testid={`destination-${s.cidr}`}>
                {`${s.cidr} — ${ctx.nets.get(s.network_id)?.name ?? s.name}`}
              </Label>
            ))}
          </div>
        )}
        {link && !behind.length && fieldHelp(t('rt.behindNone', { name: link.peer.name }))}
      </FormGroup>
      {defaultConflict && <Alert variant="danger" isInline isPlain title={t('rt.routeDefaultConflict')} />}
      {outside && !defaultConflict && <Alert variant="warning" isInline isPlain title={t('rt.routeNexthopOutside')} data-testid="route-outside" />}
      {ecmp.length > 0 && (
        <Alert variant="info" isInline isPlain title={t('rt.routeEcmp', { n: ecmp.length + 1, hops: [...ecmp.map((r) => r.nexthop), route.nexthop].join(', ') })} data-testid="route-ecmp" />
      )}
    </FormModal>
  );
}

import {
  Button,
  Masthead,
  MastheadBrand,
  MastheadContent,
  MastheadMain,
  Nav,
  NavGroup,
  NavItem,
  Page,
  PageSidebar,
  PageSidebarBody,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import {
  BalanceScaleIcon,
  CloudIcon,
  InfoCircleIcon,
  NetworkIcon,
  PlugIcon,
  RouteIcon,
  ShieldAltIcon,
  SitemapIcon,
  TachometerAltIcon,
  TopologyIcon,
} from '@patternfly/react-icons';
import type { ComponentType, ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from './auth';
import { useCapabilities } from './capabilities';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n/en';

interface Item {
  to: string;
  label: MessageKey;
  icon: ComponentType;
  lb?: boolean;
}

const GROUPS: { title: MessageKey; items: Item[] }[] = [
  {
    title: 'nav.groupOverview',
    items: [
      { to: '/dashboard', label: 'nav.dashboard', icon: TachometerAltIcon },
      { to: '/topology', label: 'nav.topology', icon: TopologyIcon },
    ],
  },
  {
    title: 'nav.groupNetworking',
    items: [
      { to: '/networks', label: 'nav.networks', icon: NetworkIcon },
      { to: '/subnets', label: 'nav.subnets', icon: SitemapIcon },
      { to: '/ports', label: 'nav.ports', icon: PlugIcon },
      { to: '/routers', label: 'nav.routers', icon: RouteIcon },
      { to: '/floating-ips', label: 'nav.floatingIps', icon: CloudIcon },
      { to: '/security-groups', label: 'nav.securityGroups', icon: ShieldAltIcon },
    ],
  },
  {
    title: 'nav.groupServices',
    items: [
      { to: '/load-balancers', label: 'nav.loadBalancers', icon: BalanceScaleIcon, lb: true },
      { to: '/provider', label: 'nav.providerInfo', icon: InfoCircleIcon },
    ],
  },
];

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useT();
  const { embedded, logout } = useAuth();
  const caps = useCapabilities();
  const lbEnabled = caps.data?.lb ?? true;

  const nav = (
    <Nav aria-label="OVN" data-testid="ovn-nav">
      {GROUPS.map((g) => (
        <NavGroup key={g.title} title={t(g.title)}>
          {g.items
            .filter((i) => !i.lb || lbEnabled)
            .map((i) => (
              <NavItem key={i.to}>
                <NavLink to={i.to} className={({ isActive }) => `pf-v5-c-nav__link${isActive ? ' active pf-m-current' : ''}`}>
                  <i.icon />
                  {t(i.label)}
                </NavLink>
              </NavItem>
            ))}
        </NavGroup>
      ))}
    </Nav>
  );

  const masthead = embedded ? undefined : (
    <Masthead className="ovirt-masthead" display={{ default: 'inline' }}>
      <MastheadMain>
        <MastheadBrand component="div">
          <span className="ovirt-brand">
            <img src="./favicon.svg" width={22} height={22} alt="" />
            <span>
              <b>oVirt</b> OVN
            </span>
          </span>
        </MastheadBrand>
      </MastheadMain>
      <MastheadContent>
        <Toolbar isFullHeight isStatic>
          <ToolbarContent>
            <ToolbarItem align={{ default: 'alignRight' }}>
              <Button variant="plain" style={{ color: '#d1d1d1' }} onClick={logout} data-testid="logout">
                {t('auth.logout')}
              </Button>
            </ToolbarItem>
          </ToolbarContent>
        </Toolbar>
      </MastheadContent>
    </Masthead>
  );

  return (
    <Page
      header={masthead}
      sidebar={
        <PageSidebar className="ovn-sidebar" isSidebarOpen>
          <PageSidebarBody>{nav}</PageSidebarBody>
        </PageSidebar>
      }
    >
      {children}
    </Page>
  );
}

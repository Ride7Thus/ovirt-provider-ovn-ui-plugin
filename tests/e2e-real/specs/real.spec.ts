// The UI against a real ovirt-provider-ovn + OVN. Every request and response
// goes through the contract proxy; the fixtures fail a test on violations.
// Tests run in order on shared state; names get a per-run suffix.
//
// Provider behavior checked on the way: removing a network removes its subnet;
// the gateway's default route is not listed among the static routes;
// disable/enable keeps the rest of a router (admin_state_up is always sent);
// rule descriptions are dropped (provider-issues #12), so rules are selected
// by port; a gateway without address gets the first free one; rename and
// disable work in one PUT (provider-issues #13, #14); the metadata port of a
// network takes the first free host address after the gateway (.2) and a port
// asking for it gets "already in use"; a second router joins a subnet by port
// (a transit network), and routes are added and removed one by one
// (extraroute-atomic, provider 1.6.0), one destination with two next hops;
// removing an interface deletes its port, also one added by port_id.
import type { Page } from '@playwright/test';
import { dialog, expect, selectByText, selectRow, shot, test } from '../../e2e/helpers/fixtures';
import { mockApi } from '../../e2e/helpers/mock';

test.describe.configure({ mode: 'serial' });
const id = Date.now().toString(36).slice(-4);
const n = (s: string) => `${s}-${id}`;

async function topologyReady(page: Page) {
  await expect(page.getByTestId('topology-canvas').first()).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
}

test('dashboard and provider info', async ({ page, openApp }) => {
  await openApp('/dashboard');
  await expect(page.getByTestId('tile-networks')).toContainText('4');
  await expect(page.getByTestId('tile-lbs')).toContainText('1');
  await topologyReady(page);
  await shot(page, '01-dashboard', '01-overview');
  await openApp('/provider');
  await expect(page.getByTestId('card-versions').getByText('Reachable')).toHaveCount(4);
  await page.getByTestId('check-extraroute').click();
  await expect(page.getByTestId('extension-check-result')).toContainText('is supported');
  await expect(page.getByTestId('card-lb-providers')).toContainText('ovn');
  await shot(page, '10-provider-info', '01-overview');
});

test('networks and subnets: create, details, remove', async ({ page, openApp }) => {
  await openApp('/networks');
  await expect(page.getByTestId('list-networks')).toContainText('external-flat');
  await shot(page, '02-networks', '01-list');
  await page.getByTestId('action-new').click();
  const d = dialog(page, 'network');
  await d.locator('#net-name').fill(n('ui-net'));
  await d.locator('#net-mtu').fill('1400');
  await d.locator('#net-with-subnet').check();
  await d.locator('#net-subnet-cidr').fill('10.77.0.0/24');
  await d.locator('#net-subnet-dns').fill('10.10.0.53');
  await d.getByTestId('dialog-ok').click();
  const row = page.getByTestId('list-networks').getByRole('row').filter({ hasText: n('ui-net') });
  await expect(row).toContainText('10.77.0.0/24');
  await page.getByTestId(`link-${n('ui-net')}`).click();
  await page.getByTestId('tab-subnet').click();
  await expect(page.getByTestId('fields')).toContainText('10.77.0.1');
  await shot(page, '02-networks', '02-details-subnet');

  await page.getByTestId('subnet-edit').click();
  await dialog(page, 'subnet').locator('#subnet-dns').fill('10.10.0.53\n10.10.0.54');
  await dialog(page, 'subnet').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('fields')).toContainText('10.10.0.54');
  await page.getByTestId('action-remove').click();
  await dialog(page, 'remove-network').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('page-title')).toHaveText('Networks');
  await expect(page.getByTestId('list-networks')).not.toContainText(n('ui-net'));

  await openApp('/subnets');
  await page.getByTestId('link-web-subnet').click();
  await page.getByTestId('tab-allocations').click();
  await expect(page.getByTestId('list-subnet-ports')).toContainText('web-01');
  await shot(page, '03-subnets', '01-details-allocations');
});

test('metadata service: network with it, the address of its metadata port is reserved', async ({ page, openApp }) => {
  await openApp('/networks');
  await page.getByTestId('action-new').click();
  const d = dialog(page, 'network');
  await d.locator('#net-name').fill(n('meta-net'));
  await d.locator('#net-metadata').check();
  await d.locator('#net-with-subnet').check();
  await d.locator('#net-subnet-cidr').fill('10.78.0.0/24');
  await d.getByTestId('dialog-ok').click();
  await page.getByTestId(`link-${n('meta-net')}`).click();
  await expect(page.getByTestId('fields')).toContainText(/Metadata service\s*Yes/);

  await openApp('/ports');
  await page.getByTestId('action-new').click();
  const p = dialog(page, 'port');
  await selectByText(p.locator('#port-network'), n('meta-net'));
  await p.locator('#port-ip-static').check();
  await p.locator('#port-ip-value').fill('10.78.0.2');
  await p.getByTestId('dialog-ok').click();
  await expect(p).toContainText('10.78.0.2 is reserved by the provider');
  await expect(p.getByTestId('dialog-error')).toHaveCount(0);
  await shot(page, '04-ports', '03-new-dialog-ip-reserved');
  await p.getByTestId('dialog-cancel').click();

  await openApp('/networks');
  await selectRow(page, 'networks', n('meta-net'));
  await page.getByTestId('action-remove').click();
  await dialog(page, 'remove-network').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-networks')).not.toContainText(n('meta-net'));
});

test('ports: VM names, create with a static IP, edit, remove', async ({ page, openApp }) => {
  await openApp('/ports');
  await expect(page.getByTestId('list-ports')).toContainText('web-01');
  await page.getByLabel('Router / FIP / LB ports').check();
  await expect(page.getByTestId('list-ports')).toContainText('Router edge-router');
  await shot(page, '04-ports', '01-list-with-service-ports');
  await page.getByLabel('Router / FIP / LB ports').uncheck();

  await page.getByTestId('action-new').click();
  const d = dialog(page, 'port');
  await selectByText(d.locator('#port-network'), 'app-tier');
  await d.locator('#port-name').fill(n('nic2'));
  await d.locator('#port-ip-static').check();
  await d.locator('#port-ip-value').fill('10.10.2.200');
  await selectByText(d.locator('#port-device'), 'spare-01');
  await d.getByTestId('dialog-ok').click();
  const row = page.getByTestId('list-ports').getByRole('row').filter({ hasText: n('nic2') });
  await expect(row).toContainText('10.10.2.200');
  await expect(row).toContainText('spare-01');

  await selectRow(page, 'ports', n('nic2'));
  await page.getByTestId('action-edit').click();
  await d.locator('#port-ip-value').fill('10.10.2.201');
  await d.getByTestId('dialog-ok').click();
  await expect(row).toContainText('10.10.2.201');
  await page.getByTestId('action-remove').click();
  await dialog(page, 'remove-port').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-ports')).not.toContainText(n('nic2'));

  await page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'web-01' }).getByRole('link').first().click();
  await expect(page.getByTestId('fields')).toContainText('203.0.113.21');
  await page.getByTestId('tab-security').click();
  await expect(page.getByTestId('port-sg-table')).toContainText('web-sg');
  await shot(page, '04-ports', '02-details-security-groups');
});

test('routers: interface, static route, gateway SNAT, disable', async ({ page, openApp }) => {
  await openApp('/networks');
  await page.getByTestId('action-new').click();
  const nd = dialog(page, 'network');
  await nd.locator('#net-name').fill(n('lab'));
  await nd.locator('#net-with-subnet').check();
  await nd.locator('#net-subnet-cidr').fill('10.78.0.0/24');
  await nd.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-networks')).toContainText(n('lab'));

  await openApp('/routers');
  await page.getByTestId('link-edge-router').click();
  await page.getByTestId('tab-interfaces').click();
  await page.getByTestId('add-interface').click();
  const add = dialog(page, 'interface');
  await selectByText(add.locator('#if-subnet'), '10.78.0.0/24');
  await add.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('router-interfaces')).toContainText('10.78.0.1');
  await shot(page, '05-routers', '01-details-interfaces');

  await page.getByTestId('tab-routes').click();
  await page.getByTestId('add-route').click();
  const rd = dialog(page, 'route');
  await rd.locator('#route-destination').fill('192.168.50.0/24');
  await rd.locator('#route-nexthop').fill('10.78.0.254');
  await rd.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('router-routes')).toContainText('192.168.50.0/24');
  await page.getByTestId('remove-route-192.168.50.0/24-10.78.0.254').click();
  await dialog(page, 'remove-route').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('tab-content-routes')).toContainText('No static routes');

  await page.getByTestId('tab-gateway').click();
  await page.getByTestId('set-gateway').click();
  const g = dialog(page, 'gateway');
  await g.locator('#gw-snat').uncheck();
  await g.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('fields')).toContainText('No');
  await shot(page, '05-routers', '02-details-gateway');

  await page.getByTestId('action-toggle').click();
  await expect(page.getByTestId('action-toggle')).toHaveText('Enable');
  await page.getByTestId('action-toggle').click();
  await expect(page.getByTestId('action-toggle')).toHaveText('Disable');

  await page.getByTestId('tab-interfaces').click();
  await page.getByTestId('remove-if-10.78.0.1').click();
  await dialog(page, 'remove-interface').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('router-interfaces')).not.toContainText('10.78.0.1');
});

test('router links: transit network, routes through it, ECMP, unlink', async ({ page, openApp }) => {
  const token = await openApp('/routers');
  const api = (method: string, path: string, body?: unknown) => mockApi(token, method, `/network/v2.0${path}`, body);
  const net = (await api('POST', '/networks', { network: { name: n('far') } })).network;
  const sub = (await api('POST', '/subnets', { subnet: { network_id: net.id, cidr: '10.79.0.0/24', ip_version: 4, gateway_ip: '10.79.0.1' } })).subnet;
  const far = (await api('POST', '/routers', { router: { name: n('far-r') } })).router;
  await api('PUT', `/routers/${far.id}/add_router_interface`, { subnet_id: sub.id });
  await page.reload();

  await page.getByTestId('link-edge-router').click();
  await page.getByTestId('tab-links').click();
  await page.getByTestId('link-router').click();
  const d = dialog(page, 'link-router');
  await selectByText(d.locator('#link-peer'), n('far-r'));
  await d.locator('#link-cidr').fill('10.255.0.0/29');
  await expect(d.getByTestId('link-route-edge-router-10.79.0.0/24')).toBeChecked();
  await expect(d.getByTestId(`link-route-${n('far-r')}-10.10.1.0/24`)).toBeChecked();
  await d.getByTestId('dialog-ok').click();
  const row = page.getByTestId(`link-${n('far-r')}`);
  await expect(row).toContainText('10.255.0.2');
  await expect(row).toContainText('10.79.0.0/24');
  await expect(row).toContainText('10.10.2.0/24');
  await shot(page, '05-routers', '03-details-links');

  await page.getByTestId('tab-routes').click();
  await page.getByTestId('add-route').click();
  const rd = dialog(page, 'route');
  await rd.getByTestId('nexthop-10.255.0.2').click();
  await rd.locator('#route-nexthop').fill('10.255.0.3');
  await rd.locator('#route-destination').fill('10.79.0.0/24');
  await expect(rd.getByTestId('route-ecmp')).toBeVisible();
  await rd.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('router-routes').getByRole('row').filter({ hasText: '10.255.0.3' })).toContainText('ECMP');
  await page.getByTestId('remove-route-10.79.0.0/24-10.255.0.3').click();
  await dialog(page, 'remove-route').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('router-routes')).not.toContainText('10.255.0.3');
  await expect(page.getByTestId('router-routes')).toContainText('10.255.0.2');

  await page.getByTestId('tab-links').click();
  await page.getByTestId(`unlink-${n('far-r')}`).click();
  await dialog(page, 'unlink-router').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('toasts')).toContainText('unlinked');
  await expect(page.getByTestId('tab-content-links')).toContainText('shares no subnet with another router');
  expect((await api('GET', `/routers/${far.id}`)).router.routes).toEqual([]);
  expect((await api('GET', '/networks')).networks.map((x: { name: string }) => x.name)).not.toContain(`transit-edge-router-${n('far-r')}`);

  await api('PUT', `/routers/${far.id}/remove_router_interface`, { subnet_id: sub.id });
  await api('DELETE', `/routers/${far.id}`);
  await api('DELETE', `/networks/${net.id}`);
});

test('security groups: create, rules from a template, remove', async ({ page, openApp }) => {
  await openApp('/security-groups');
  await page.getByTestId('action-new').click();
  await dialog(page, 'sg').locator('#sg-name').fill(n('mon-sg'));
  await dialog(page, 'sg').getByTestId('dialog-ok').click();
  await page.getByTestId(`link-${n('mon-sg')}`).click();
  await page.getByTestId('tab-rules').click();
  await page.getByTestId('add-rule').click();
  const d = dialog(page, 'rule');
  await selectByText(d.locator('#rule-template'), 'HTTP + HTTPS');
  await d.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-sg-rules')).toContainText('443');
  await selectRow(page, 'sg-rules', '443');
  await page.getByTestId('show-rule').click();
  await expect(page.getByTestId('dialog-rule-details')).toContainText('443');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await shot(page, '06-security-groups', '01-details-rules');
  await page.getByTestId('action-edit').click();
  await dialog(page, 'sg').locator('#sg-description').fill('monitoring');
  await dialog(page, 'sg').getByTestId('dialog-ok').click();
  await page.getByTestId('action-remove').click();
  await dialog(page, 'remove-sg').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('page-title')).toHaveText('Security Groups');
});

test('floating IPs: allocate and associate, disassociate, release', async ({ page, openApp }) => {
  await openApp('/floating-ips');
  await expect(page.getByTestId('list-floating-ips')).toContainText('203.0.113.21');
  await page.getByTestId('action-allocate').click();
  const d = dialog(page, 'fip-allocate');
  await d.locator('#fip-description').fill(n('web-02'));
  await d.locator('#fip-associate').check();
  await selectByText(d.locator('#fip-port'), 'web-02');
  await d.getByTestId('dialog-ok').click();
  const row = page.getByTestId('list-floating-ips').getByRole('row').filter({ hasText: n('web-02') });
  await expect(row).toContainText('web-02');
  await shot(page, '07-floating-ips', '01-list');
  await row.locator('td').last().click();
  await page.getByTestId('action-disassociate').click();
  await dialog(page, 'fip-disassociate').getByTestId('dialog-ok').click();
  await expect(row).toContainText('Not associated');
  await page.getByTestId('action-release').click();
  await dialog(page, 'fip-release').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-floating-ips')).not.toContainText(n('web-02'));
});

test('load balancers: seeded tree, wizard, members, cascade delete', async ({ page, openApp }) => {
  await openApp('/load-balancers');
  await page.getByTestId('link-web-lb').click();
  await page.getByTestId('tab-status').click();
  await expect(page.getByTestId('lb-status-tree')).toContainText('web-http');
  await shot(page, '08-load-balancers', '01-status-tree');

  await openApp('/load-balancers');
  await page.getByTestId('action-new').click();
  const w = page.getByTestId('lb-wizard');
  await w.locator('#wiz-name').fill(n('app-lb'));
  await selectByText(w.locator('#wiz-subnet'), 'app-subnet');
  await w.getByRole('button', { name: 'Next' }).click();
  await w.locator('#wiz-l-port').fill('8080');
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByTestId('wiz-members').getByText('app-01', { exact: false }).click();
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('page-title')).toHaveText(n('app-lb'));

  await page.getByTestId('tab-members').click();
  await expect(page.getByTestId('list-lb-members')).toContainText('app-01');
  await page.getByTestId('add-member').click();
  await selectByText(dialog(page, 'member').locator('#member-port'), 'app-02');
  await dialog(page, 'member').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-lb-members')).toContainText('app-02');
  await shot(page, '08-load-balancers', '02-members');

  await page.getByTestId('tab-listeners').click();
  await page.getByTestId('add-listener').click();
  await dialog(page, 'listener').locator('#ls-port').fill('8443');
  await dialog(page, 'listener').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-lb-detail-listeners')).toContainText('TCP:8443');

  await page.getByTestId('action-remove').click();
  const rm = dialog(page, 'remove-lb');
  await rm.locator('#lb-cascade').check();
  await rm.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-load-balancers')).not.toContainText(n('app-lb'));
});

test('login through the Identity API', async ({ page }) => {
  await page.goto('/ovirt-provider-ovn-ui/?noanim=1&autorefresh=0');
  await page.locator('#password').fill('any');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('page-title')).toHaveText('Dashboard');
});

test('more networking: edit network, subnet on its own, router lifecycle, FIP and rule edits', async ({ page, openApp }) => {
  await openApp('/networks');
  await selectRow(page, 'networks', 'staging');
  await page.getByTestId('action-edit').click();
  await dialog(page, 'network').locator('#net-mtu').fill('1300');
  await dialog(page, 'network').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-networks').getByRole('row').filter({ hasText: 'staging' })).toContainText('1300');

  await openApp('/subnets');
  await page.getByTestId('action-new').click();
  const sd = dialog(page, 'subnet');
  await selectByText(sd.locator('#subnet-network'), 'staging');
  await sd.locator('#subnet-name').fill(n('staging-subnet'));
  await sd.locator('#subnet-cidr').fill('10.79.0.0/24');
  await sd.getByTestId('dialog-ok').click();
  await selectRow(page, 'subnets', n('staging-subnet'));
  await page.getByTestId('action-remove').click();
  await dialog(page, 'remove-subnet').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-subnets')).not.toContainText(n('staging-subnet'));

  await openApp('/routers');
  await page.getByTestId('action-new').click();
  const rd = dialog(page, 'router');
  await rd.locator('#rt-name').fill(n('tmp-router'));
  await rd.locator('#gw-enabled').check();
  await expect(rd.locator('#gw-ip')).toHaveValue('');
  await rd.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-routers').getByRole('row').filter({ hasText: n('tmp-router') })).toContainText(/external-flat 203\.0\.113\.\d+/);
  await selectRow(page, 'routers', n('tmp-router'));
  await page.getByTestId('action-edit').click();
  await dialog(page, 'router').locator('#rt-name').fill(n('tmp-router2'));
  await dialog(page, 'router').locator('#rt-enabled').uncheck();
  await dialog(page, 'router').getByTestId('dialog-ok').click();
  const renamed = page.getByTestId('list-routers').getByRole('row').filter({ hasText: n('tmp-router2') });
  await expect(renamed.locator('[data-status="down"]')).toHaveCount(1);
  await page.getByTestId('action-remove').click();
  await dialog(page, 'remove-router').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-routers')).not.toContainText(n('tmp-router'));

  await openApp('/floating-ips');
  await selectRow(page, 'floating-ips', '203.0.113.99');
  await page.getByTestId('action-edit').click();
  await dialog(page, 'fip-edit').locator('#fip-description').fill(n('spare'));
  await dialog(page, 'fip-edit').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-floating-ips')).toContainText(n('spare'));
  await page.getByTestId('link-203.0.113.99').click();
  await expect(page.getByTestId('fields')).toContainText(n('spare'));

  await openApp('/security-groups');
  await page.getByTestId('link-web-sg').click();
  await page.getByTestId('tab-rules').click();
  await page.getByTestId('add-rule').click();
  await selectByText(dialog(page, 'rule').locator('#rule-template'), 'SSH');
  await dialog(page, 'rule').getByTestId('dialog-ok').click();
  await selectRow(page, 'sg-rules', '22');
  await page.getByTestId('remove-rule').click();
  await dialog(page, 'remove-rule').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-sg-rules')).not.toContainText(/^22$/);
});

test('load balancer details: listeners, pools, monitors, members, stats, failover', async ({ page, openApp }) => {
  await openApp('/load-balancers');
  await selectRow(page, 'load-balancers', 'web-lb');
  await page.getByTestId('action-edit').click();
  await dialog(page, 'lb-edit').locator('#lb-description').fill('Web frontend (e2e)');
  await dialog(page, 'lb-edit').getByTestId('dialog-ok').click();
  await page.getByTestId('link-web-lb').click();
  await page.getByTestId('tab-stats').click();
  await expect(page.getByTestId('lb-stats')).toContainText('http');
  await page.getByTestId('action-failover').click();
  await dialog(page, 'lb-failover').getByTestId('dialog-ok').click();

  await page.getByTestId('tab-listeners').click();
  await page.getByTestId('add-listener').click();
  await dialog(page, 'listener').locator('#ls-name').fill(n('alt'));
  await dialog(page, 'listener').locator('#ls-port').fill('8080');
  await dialog(page, 'listener').getByTestId('dialog-ok').click();
  await page.getByTestId('tab-pools').click();
  await page.getByTestId('add-pool').click();
  await dialog(page, 'pool').locator('#pool-name').fill(n('alt-pool'));
  await dialog(page, 'pool').getByTestId('dialog-ok').click();
  await selectRow(page, 'lb-detail-pools', n('alt-pool'));
  await page.getByTestId('edit-pool').click();
  await dialog(page, 'pool').locator('#pool-description').fill('alternative');
  await dialog(page, 'pool').getByTestId('dialog-ok').click();

  await page.getByTestId('tab-healthmonitors').click();
  await page.getByTestId('add-hm').click();
  await dialog(page, 'hm').getByTestId('dialog-ok').click();
  await selectRow(page, 'lb-detail-hms', n('alt-pool'));
  await page.getByTestId('edit-hm').click();
  await dialog(page, 'hm').locator('#hm-delay').fill('7');
  await dialog(page, 'hm').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-lb-detail-hms')).toContainText('7');
  await page.getByTestId('remove-hm').click();
  await dialog(page, 'remove-hm').getByTestId('dialog-ok').click();

  await page.getByTestId('tab-members').click();
  await selectByText(page.locator('#members-pool'), n('alt-pool'));
  await page.getByTestId('add-member').click();
  await selectByText(dialog(page, 'member').locator('#member-port'), 'web-01');
  await dialog(page, 'member').getByTestId('dialog-ok').click();
  const members = page.getByTestId('list-lb-members');
  await expect(members).toContainText('web-01');
  await members.getByRole('row').filter({ hasText: 'web-01' }).locator('.pf-v5-c-switch').click();
  await expect(page.getByTestId('toasts')).toContainText('updated');
  await selectRow(page, 'lb-members', 'web-01');
  await page.getByTestId('edit-member').click();
  await dialog(page, 'member').locator('#member-name').fill('web-01 (alt)');
  await dialog(page, 'member').getByTestId('dialog-ok').click();
  await page.getByTestId('replace-members').click();
  const r = dialog(page, 'replace-members');
  await r.getByTestId('rm-add-row').click();
  const last = (await r.locator('input[id^="rm-address-"]').count()) - 1;
  await r.locator(`#rm-address-${last}`).fill('10.10.1.3');
  await r.locator(`#rm-port-${last}`).fill('8080');
  await r.getByTestId('dialog-ok').click();
  await expect(members).toContainText('10.10.1.3');
  await selectRow(page, 'lb-members', '10.10.1.3');
  await page.getByTestId('remove-member').click();
  await dialog(page, 'remove-member').getByTestId('dialog-ok').click();
  await expect(members).not.toContainText('10.10.1.3');
  await shot(page, '08-load-balancers', '03-members-edited');

  await page.getByTestId('tab-listeners').click();
  await selectRow(page, 'lb-detail-listeners', n('alt'));
  await page.getByTestId('edit-listener').click();
  await dialog(page, 'listener').locator('#ls-description').fill('alternative port');
  await dialog(page, 'listener').getByTestId('dialog-ok').click();
  await page.getByTestId('remove-listener').click();
  await dialog(page, 'remove-listener').getByTestId('dialog-ok').click();
  await page.getByTestId('tab-pools').click();
  await selectRow(page, 'lb-detail-pools', n('alt-pool'));
  await page.getByTestId('remove-pool').click();
  await dialog(page, 'remove-pool').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('list-lb-detail-pools')).not.toContainText(n('alt-pool'));
});

test('topology of the real provider', async ({ page, openApp }) => {
  await openApp('/topology');
  await topologyReady(page);
  const labels = await page.evaluate(() => (window as any).__ovnCy.nodes().map((x: any) => x.data('label')));
  for (const l of ['external-flat', 'edge-router', 'web-tier', 'web-01', 'web-lb', '203.0.113.21']) expect(labels).toContain(l);
  await shot(page, '09-topology', '01-overview');
});

test('WebAdmin: Network -> OVN', async ({ page, openWebAdmin }) => {
  await openWebAdmin({ place: 'ovn' });
  const frame = page.frameLocator('[data-testid="place-ovn"]');
  await expect(frame.getByTestId('page-title')).toHaveText('Dashboard');
  await shot(page, '00-plugin-menu', '01-ovn-place');
});

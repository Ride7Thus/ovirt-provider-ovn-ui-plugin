import type { Page } from '@playwright/test';
import { dialog, expect, selectByText, selectRow, shot, test } from '../helpers/fixtures';
import { injectFault, mockApi, multiIpPort, newSession } from '../helpers/mock';

const S = '05-routers';

async function openRouter(page: Page, name: string, tab?: string) {
  await page.getByTestId(`link-${name}`).click();
  await expect(page.getByTestId('page-title')).toHaveText(name);
  if (tab) await page.getByTestId(`tab-${tab}`).click();
}

test.describe('Routers', () => {
  test('list', async ({ page, openApp }) => {
    await openApp('/routers');
    const list = page.getByTestId('list-routers');
    await expect(list.getByRole('row')).toHaveCount(4);
    const edge = list.getByRole('row').filter({ hasText: 'edge-router' });
    await expect(edge).toContainText('external-flat 203.0.113.10');
    await expect(edge).toContainText('web-tier 10.10.1.1');
    await expect(list.getByRole('row').filter({ hasText: 'lab-router' }).locator('[data-status="down"]')).toHaveCount(1);
    await shot(page, S, '01-list');
  });

  test('empty', async ({ page, openApp }) => {
    await openApp('/routers', { scenario: 'empty' });
    await expect(page.getByTestId('empty-state')).toContainText('No routers');
    await shot(page, S, '02-list-empty');
  });

  test('create with an external gateway', async ({ page, openApp }) => {
    await openApp('/routers');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'router');
    await shot(page, S, '03-new-dialog');
    await d.locator('#rt-name').fill('dmz-router');
    await d.locator('#gw-enabled').check();
    await expect(d.locator('#gw-network')).toHaveValue(/.+/);
    await expect(d.locator('#gw-ip')).toHaveValue('');
    await expect(d.locator('#gw-ip')).toHaveAttribute('placeholder', /203\.0\.113\.2/);
    await shot(page, S, '04-new-dialog-gateway');
    await d.locator('#gw-ip').fill('203.0.113.10');
    await expect(d).toContainText('203.0.113.10 is already used');
    await shot(page, S, '05-new-dialog-ip-used');
    await d.locator('#gw-ip').fill('203.0.113.50');
    await d.locator('#gw-snat').uncheck();
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-routers').getByRole('row').filter({ hasText: 'dmz-router' });
    await expect(row).toContainText('external-flat 203.0.113.50');
    await expect(page.getByTestId('toasts')).toContainText('Router dmz-router created');
  });

  test('edit: enable a disabled router', async ({ page, openApp }) => {
    await openApp('/routers');
    await selectRow(page, 'routers', 'lab-router');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'router');
    await expect(d.locator('#rt-enabled')).not.toBeChecked();
    await shot(page, S, '06-edit-dialog');
    await d.locator('#rt-enabled').check();
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-routers').getByRole('row').filter({ hasText: 'lab-router' }).locator('[data-status="up"]')).toHaveCount(1);
  });

  test('remove: blocked by interfaces; allowed for an empty router', async ({ page, openApp }) => {
    await openApp('/routers');
    await selectRow(page, 'routers', 'edge-router');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'remove-router');
    await expect(d.getByTestId('remove-blocked')).toContainText('2 interface(s)');
    await shot(page, S, '07-remove-blocked');
    await d.getByTestId('dialog-cancel').click();

    await page.getByTestId('action-new').click();
    await dialog(page, 'router').locator('#rt-name').fill('tmp-router');
    await dialog(page, 'router').getByTestId('dialog-ok').click();
    await selectRow(page, 'routers', 'tmp-router');
    await page.getByTestId('action-remove').click();
    await expect(d.getByTestId('remove-blocked')).toHaveCount(0);
    await shot(page, S, '08-remove-confirm');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-routers')).not.toContainText('tmp-router');
  });

  test('details: general', async ({ page, openApp }) => {
    await openApp('/routers');
    await openRouter(page, 'edge-router');
    await expect(page.getByTestId('fields')).toContainText('203.0.113.10');
    await shot(page, S, '09-details-general');
  });

  test('interfaces: add by subnet, removal blocked by floating IPs, remove', async ({ page, openApp }) => {
    await openApp('/routers');
    await openRouter(page, 'edge-router', 'interfaces');
    await expect(page.getByTestId('router-interfaces')).toContainText('10.10.2.1');
    await shot(page, S, '10-details-interfaces');

    await page.getByTestId('remove-if-10.10.1.1').click();
    const rm = dialog(page, 'remove-interface');
    await expect(rm.getByTestId('remove-blocked')).toContainText('203.0.113.21');
    await shot(page, S, '11-remove-interface-blocked');
    await rm.getByTestId('dialog-cancel').click();

    await page.getByTestId('remove-if-10.10.2.1').click();
    await rm.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-interfaces')).not.toContainText('10.10.2.1');

    await page.getByTestId('add-interface').click();
    const add = dialog(page, 'interface');
    await expect(add.locator('#if-subnet option[disabled]')).not.toHaveCount(0);
    await shot(page, S, '12-add-interface-dialog');
    await selectByText(add.locator('#if-subnet'), 'app-subnet');
    await add.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-interfaces')).toContainText('10.10.2.1');
    await expect(page.getByTestId('toasts')).toContainText('Interface 10.10.2.1 added to router edge-router');
  });

  test('interfaces: add an existing port', async ({ page, openApp }) => {
    const token = await newSession();
    await multiIpPort(token, 'app-tier', 'multi', ['10.10.2.240', '10.10.2.241']);
    await openApp('/routers', { token });
    await openRouter(page, 'edge-router', 'interfaces');
    await page.getByTestId('remove-if-10.10.2.1').click();
    await dialog(page, 'remove-interface').getByTestId('dialog-ok').click();
    await page.getByTestId('add-interface').click();
    const add = dialog(page, 'interface');
    await add.locator('#if-by-port').check();
    await expect(add.locator('#if-port option', { hasText: 'multi' })).toHaveCount(0);
    await selectByText(add.locator('#if-port'), 'reserved-vip');
    await shot(page, S, '13-add-interface-by-port');
    await add.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-interfaces')).toContainText('10.10.2.250');
    await expect(page.getByTestId('router-interfaces')).toContainText('reserved-vip');
  });

  test('static routes', async ({ page, openApp }) => {
    await openApp('/routers');
    await openRouter(page, 'core-router', 'routes');
    await expect(page.getByTestId('router-routes')).toContainText('192.168.100.0/24');
    await shot(page, S, '14-details-routes');

    await page.getByTestId('add-route').click();
    const d = dialog(page, 'route');
    await d.locator('#route-destination').fill('0.0.0.0/0');
    await d.locator('#route-nexthop').fill('10.10.3.254');
    await expect(d).toContainText('cannot be combined with an external gateway');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '15-add-route-default-conflict');
    await d.locator('#route-destination').fill('172.16.0.0/16');
    await d.locator('#route-nexthop').fill('192.0.2.1');
    await expect(d.getByTestId('route-outside')).toBeVisible();
    await shot(page, S, '16-add-route-nexthop-warning');
    await d.locator('#route-nexthop').fill('10.10.3.253');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-routes')).toContainText('172.16.0.0/16');

    await page.getByTestId('add-route').click();
    await d.locator('#route-destination').fill('172.16.0.0/16');
    await d.locator('#route-nexthop').fill('10.10.3.253');
    await expect(d).toContainText('This route already exists');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#route-nexthop').fill('10.10.3.252');
    await expect(d.getByTestId('route-ecmp')).toContainText('2 next hops (10.10.3.253, 10.10.3.252)');
    await shot(page, S, '23-add-route-ecmp');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-routes').getByRole('row').filter({ hasText: '10.10.3.252' })).toContainText('ECMP');

    await page.getByTestId('remove-route-192.168.100.0/24-10.10.3.254').click();
    await dialog(page, 'remove-route').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-routes')).not.toContainText('192.168.100.0/24');
    await page.getByTestId('remove-route-172.16.0.0/16-10.10.3.253').click();
    await dialog(page, 'remove-route').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-routes')).not.toContainText('10.10.3.253');
    await expect(page.getByTestId('router-routes')).toContainText('10.10.3.252');
    await expect(page.getByTestId('router-routes')).not.toContainText('ECMP');
  });

  test('link two routers through a new transit network, add a route through the link, unlink', async ({ page, openApp }) => {
    const token = await openApp('/routers');
    await openRouter(page, 'edge-router', 'links');
    await expect(page.getByTestId('tab-content-links')).toContainText('shares no subnet with another router');
    await page.getByTestId('link-router').click();
    const d = dialog(page, 'link-router');
    await selectByText(d.locator('#link-peer'), 'core-router');
    await expect(d.locator('#link-name')).toHaveValue('transit-edge-router-core-router');
    await expect(d.locator('#link-cidr')).toHaveValue('10.255.0.0/29');
    await expect(d).toContainText('edge-router gets 10.255.0.1, core-router gets 10.255.0.2');
    await expect(d.getByTestId('link-snat')).toHaveCount(0);
    await d.locator('#link-cidr').fill('10.10.1.0/29');
    await expect(d).toContainText('Overlaps subnet web-subnet (10.10.1.0/24)');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#link-cidr').fill('10.255.0.0/29');
    await expect(d.getByTestId('link-route-core-router-10.10.1.0/24')).toBeChecked();
    await expect(d.getByTestId('link-route-core-router-10.10.2.0/24')).toBeChecked();
    await d.getByTestId('link-route-edge-router-10.10.3.0/24').uncheck();
    await shot(page, S, '24-link-dialog');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('toasts')).toContainText('Routers edge-router and core-router linked through transit-edge-router-core-router');
    const row = page.getByTestId('link-core-router');
    await expect(row).toContainText('10.255.0.1');
    await expect(row).toContainText('10.255.0.2');
    await expect(row).toContainText('transit');
    await expect(row).toContainText('10.10.2.0/24');
    await shot(page, S, '25-details-links');

    const closeToast = page.getByTestId('toasts').getByRole('button');
    while (await closeToast.count()) await closeToast.first().click();
    await page.getByTestId('tab-routes').click();
    await page.getByTestId('add-route').click();
    const r = dialog(page, 'route');
    await r.getByTestId('nexthop-10.255.0.2').click();
    await expect(r.locator('#route-nexthop')).toHaveValue('10.255.0.2');
    await r.getByTestId('destination-10.10.3.0/24').click();
    await expect(r.locator('#route-destination')).toHaveValue('10.10.3.0/24');
    await shot(page, S, '26-add-route-suggestions');
    await r.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('router-routes').getByRole('row').filter({ hasText: '10.10.3.0/24' })).toContainText('core-router');
    await shot(page, S, '27-routes-via');

    await page.getByTestId('tab-links').click();
    await page.getByTestId('unlink-core-router').click();
    const u = dialog(page, 'unlink-router');
    await expect(u).toContainText('route 10.10.3.0/24 → 10.255.0.2 of edge-router');
    await expect(u).toContainText('route 10.10.1.0/24 → 10.255.0.1 of core-router');
    await expect(u).toContainText('interface 10.255.0.2 of core-router');
    await expect(u.locator('#unlink-network')).toBeChecked();
    await shot(page, S, '28-unlink-confirm');
    await u.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('toasts')).toContainText('Routers edge-router and core-router unlinked');
    await expect(page.getByTestId('tab-content-links')).toContainText('shares no subnet with another router');
    const nets = (await mockApi(token, 'GET', '/network/v2.0/networks')).networks;
    expect(nets.map((n: { name: string }) => n.name)).not.toContain('transit-edge-router-core-router');
    const routers = (await mockApi(token, 'GET', '/network/v2.0/routers')).routers;
    expect(routers.flatMap((x: { routes: { nexthop: string }[] }) => x.routes.map((y) => y.nexthop)).filter((h: string) => h.startsWith('10.255.'))).toEqual([]);
  });

  test('link: a failed step undoes the others', async ({ page, openApp }) => {
    const token = await openApp('/routers');
    await injectFault(token, 'network:addExtraRoutes', 409, 'Injected conflict');
    await openRouter(page, 'edge-router', 'links');
    await page.getByTestId('link-router').click();
    const d = dialog(page, 'link-router');
    await expect(d.locator('#link-peer')).toHaveValue(/.+/);
    await selectByText(d.locator('#link-peer'), 'core-router');
    await d.getByTestId('dialog-ok').click();
    await expect(d.getByTestId('dialog-error')).toContainText('Injected conflict');
    await expect(d.getByTestId('link-step-routes-local')).toHaveAttribute('data-state', 'failed');
    for (const step of ['network', 'subnet', 'local', 'port', 'peer']) await expect(d.getByTestId(`link-step-${step}`)).toHaveAttribute('data-state', 'undone');
    await expect(d.getByTestId('link-rolled-back')).toBeVisible();
    await shot(page, S, '29-link-rolled-back');
    const nets = (await mockApi(token, 'GET', '/network/v2.0/networks')).networks;
    expect(nets.map((n: { name: string }) => n.name)).not.toContain('transit-edge-router-core-router');
    const ports = (await mockApi(token, 'GET', '/network/v2.0/ports')).ports;
    expect(ports.filter((p: { fixed_ips: { ip_address: string }[] }) => p.fixed_ips[0]?.ip_address?.startsWith('10.255.'))).toEqual([]);
  });

  test('link a third router to an existing transit network; provider 1.5 without extraroute-atomic', async ({ page, openApp }) => {
    const token = await newSession('provider-1.5');
    const routers = (await mockApi(token, 'GET', '/network/v2.0/routers')).routers as { id: string; name: string }[];
    const id = (name: string) => routers.find((x) => x.name === name)!.id;
    const net = (await mockApi(token, 'POST', '/network/v2.0/networks', { network: { name: 'transit' } })).network;
    const sub = (await mockApi(token, 'POST', '/network/v2.0/subnets', { subnet: { network_id: net.id, cidr: '10.255.0.0/29', ip_version: 4, gateway_ip: '10.255.0.1' } })).subnet;
    await mockApi(token, 'PUT', `/network/v2.0/routers/${id('edge-router')}/add_router_interface`, { subnet_id: sub.id });
    const port = (await mockApi(token, 'POST', '/network/v2.0/ports', { port: { network_id: net.id, name: 'core-transit', fixed_ips: [{ subnet_id: sub.id, ip_address: '10.255.0.2' }] } })).port;
    await mockApi(token, 'PUT', `/network/v2.0/routers/${id('core-router')}/add_router_interface`, { port_id: port.id });

    await openApp('/routers', { token });
    await openRouter(page, 'edge-router', 'links');
    await expect(page.getByTestId('link-core-router')).toContainText('10.255.0.2');
    await page.getByTestId('link-router').click();
    const d = dialog(page, 'link-router');
    await selectByText(d.locator('#link-peer'), 'lab-router');
    await d.locator('#link-mode-existing').check();
    await expect(d.locator('#link-subnet option')).toHaveCount(3);
    await selectByText(d.locator('#link-subnet'), '10.255.0.0/29');
    await expect(d).toContainText('edge-router gets 10.255.0.1, lab-router gets 10.255.0.3');
    await expect(d.getByTestId('link-not-atomic')).toContainText('extraroute-atomic');
    await expect(d).toContainText('other IP version than the transit subnet');
    await expect(d.getByTestId('link-snat')).toContainText('lab-router has no external gateway, and SNAT of edge-router covers only its own subnets');
    await shot(page, S, '30-link-existing-network');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('link-lab-router')).toContainText('10.255.0.3');
    const lab = (await mockApi(token, 'GET', `/network/v2.0/routers/${id('lab-router')}`)).router;
    expect(lab.routes).toEqual([{ destination: '10.10.1.0/24', nexthop: '10.255.0.1' }, { destination: '10.10.2.0/24', nexthop: '10.255.0.1' }]);
  });

  test('external gateway: view, clear blocked by FIPs, change SNAT', async ({ page, openApp }) => {
    await openApp('/routers');
    await openRouter(page, 'core-router', 'gateway');
    await expect(page.getByTestId('fields')).toContainText('198.51.100.2');
    await shot(page, S, '17-details-gateway');
    await page.getByTestId('clear-gateway').click();
    await expect(dialog(page, 'clear-gateway').getByTestId('remove-blocked')).toContainText('198.51.100.40');
    await shot(page, S, '18-clear-gateway-blocked');
    await dialog(page, 'clear-gateway').getByTestId('dialog-cancel').click();

    await page.getByTestId('set-gateway').click();
    const d = dialog(page, 'gateway');
    await expect(d.locator('#gw-network')).toBeDisabled();
    await d.locator('#gw-snat').check();
    await shot(page, S, '19-change-gateway-dialog');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('fields')).toContainText('Yes');
  });

  test('external gateway: set and clear', async ({ page, openApp }) => {
    await openApp('/routers');
    await openRouter(page, 'lab-router', 'gateway');
    await page.getByTestId('set-gateway').click();
    const d = dialog(page, 'gateway');
    await selectByText(d.locator('#gw-network'), 'public-vlan100');
    await expect(d.locator('#gw-ip')).toHaveValue('');
    await shot(page, S, '20-set-gateway-dialog');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('fields')).toContainText('198.51.100.3');

    await page.getByTestId('clear-gateway').click();
    const c = dialog(page, 'clear-gateway');
    await expect(c.getByTestId('remove-blocked')).toHaveCount(0);
    await shot(page, S, '21-clear-gateway-confirm');
    await c.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('tab-content-gateway')).toContainText('No external gateway');
  });

  test('floating IPs and disable from the details', async ({ page, openApp }) => {
    await openApp('/routers');
    await openRouter(page, 'edge-router', 'fips');
    await expect(page.getByTestId('router-fips')).toContainText('bastion');
    await shot(page, S, '22-details-fips');
    await page.getByTestId('action-toggle').click();
    await expect(page.getByTestId('action-toggle')).toHaveText('Enable');
  });
});

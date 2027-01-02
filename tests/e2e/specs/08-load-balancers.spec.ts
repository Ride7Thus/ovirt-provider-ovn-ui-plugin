import type { Page } from '@playwright/test';
import { dialog, expect, selectByText, selectRow, shot, test } from '../helpers/fixtures';
import { multiIpPort, newSession } from '../helpers/mock';

const S = '08-load-balancers';

async function openLb(page: Page, name: string, tab?: string) {
  await page.getByTestId(`link-${name}`).click();
  await expect(page.getByTestId('page-title')).toHaveText(name);
  if (tab) await page.getByTestId(`tab-${tab}`).click();
}

test.describe('Load balancers', () => {
  test('list and flat views of listeners, pools, health monitors', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    const list = page.getByTestId('list-load-balancers');
    await expect(list.getByRole('row')).toHaveCount(4);
    await expect(list.getByRole('row').filter({ hasText: 'db-lb' })).toContainText('DEGRADED');
    await expect(list.getByRole('row').filter({ hasText: 'db-lb' })).toContainText('198.51.100.50');
    await expect(list.getByRole('row').filter({ hasText: 'web-lb' })).toContainText('TCP:443');
    await shot(page, S, '01-list');
    await page.locator('#view-listeners').click();
    await expect(page.getByTestId('list-lb-listeners')).toContainText('UDP:53');
    await shot(page, S, '02-view-listeners');
    await page.locator('#view-pools').click();
    await expect(page.getByTestId('list-lb-pools')).toContainText('resolvers');
    await shot(page, S, '03-view-pools');
    await page.locator('#view-hms').click();
    await expect(page.getByTestId('list-lb-hms')).toContainText('postgres-check');
    await shot(page, S, '04-view-health-monitors');
  });

  test('empty', async ({ page, openApp }) => {
    await openApp('/load-balancers', { scenario: 'empty' });
    await expect(page.getByTestId('empty-state')).toContainText('No load balancers');
    await shot(page, S, '05-list-empty');
  });

  test('create with the wizard: VIP, listener, pool with members, health monitor', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await page.getByTestId('action-new').click();
    const w = page.getByTestId('lb-wizard');
    await w.locator('#wiz-name').fill('app-lb');
    await w.locator('#wiz-description').fill('Application tier');
    await selectByText(w.locator('#wiz-subnet'), 'app-subnet');
    await shot(page, S, '06-wizard-details');
    await w.getByRole('button', { name: 'Next' }).click();
    await w.locator('#wiz-l-port').fill('8080');
    await shot(page, S, '07-wizard-listener');
    await w.getByRole('button', { name: 'Next' }).click();
    const members = w.getByTestId('wiz-members');
    await expect(members).toContainText('web-01');
    await members.getByText('app-01 / nic1', { exact: false }).click();
    await members.getByText('app-02 / nic1', { exact: false }).click();
    await shot(page, S, '08-wizard-pool-members');
    await w.getByRole('button', { name: 'Next' }).click();
    await w.locator('#wiz-h-timeout').fill('9');
    await expect(w).toContainText('must not be greater than the interval');
    await shot(page, S, '09-wizard-health-monitor-error');
    await w.locator('#wiz-h-timeout').fill('2');
    await w.getByRole('button', { name: 'Next' }).click();
    await expect(w.getByTestId('wiz-review-json')).toContainText('"protocol_port": 8080');
    await shot(page, S, '10-wizard-review');
    await w.getByTestId('wiz-view-scheme').click();
    await expect(w.getByTestId('topology-canvas')).toHaveAttribute('data-ready', 'true');
    const scheme = await page.evaluate(() => (window as any).__ovnCy.nodes().map((n: any) => n.data('label')) as string[]);
    expect(scheme).toEqual(expect.arrayContaining(['app-lb', 'app-01', 'app-02', 'app-tier']));
    expect(scheme).not.toContain('web-01');
    await shot(page, S, '10b-wizard-review-scheme');
    await w.getByTestId('wiz-view-json').click();
    await expect(w.getByTestId('wiz-review-json')).toBeVisible();
    await w.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByTestId('page-title')).toHaveText('app-lb');
    await expect(page.getByTestId('toasts')).toContainText('Load balancer app-lb created');
    await page.getByTestId('tab-members').click();
    await expect(page.getByTestId('list-lb-members')).toContainText('app-02');
    await expect(page.getByTestId('list-lb-members')).toContainText('ONLINE');
  });

  test('wizard: a VIP reserved by the provider (metadata port) is reported and flagged at the field', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await page.getByTestId('action-new').click();
    const w = page.getByTestId('lb-wizard');
    await w.locator('#wiz-name').fill('meta-lb');
    await selectByText(w.locator('#wiz-subnet'), 'app-subnet');
    await w.locator('#wiz-vip-static').check();
    await w.locator('#wiz-vip').fill('10.10.2.5');
    for (let i = 0; i < 4; i++) await w.getByRole('button', { name: 'Next' }).click();
    await w.getByRole('button', { name: 'Create' }).click();
    await expect(w.getByTestId('dialog-error')).toContainText('IP address 10.10.2.5 is already allocated');
    await w.getByRole('button', { name: 'Details', exact: true }).click();
    await expect(w).toContainText('10.10.2.5 is reserved by the provider');
    await expect(w.getByRole('button', { name: 'Next' })).toBeDisabled();
    await shot(page, S, '10c-wizard-vip-reserved');
  });

  test('details: general, listeners, pools, members, monitors, status, stats', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await openLb(page, 'web-lb');
    await expect(page.getByTestId('fields')).toContainText('10.10.1.7');
    await shot(page, S, '11-details-general');
    await page.getByTestId('tab-listeners').click();
    await expect(page.getByTestId('list-lb-detail-listeners')).toContainText('web-https');
    await shot(page, S, '12-details-listeners');
    await page.getByTestId('tab-pools').click();
    await expect(page.getByTestId('list-lb-detail-pools')).toContainText('TCP');
    await shot(page, S, '13-details-pools');
    await page.getByTestId('tab-members').click();
    await expect(page.getByTestId('list-lb-members').getByRole('row')).toHaveCount(5);
    await shot(page, S, '14-details-members');
    await page.getByTestId('tab-healthmonitors').click();
    await expect(page.getByTestId('list-lb-detail-hms')).toContainText('web-http-check');
    await shot(page, S, '15-details-health-monitors');
    await page.getByTestId('tab-stats').click();
    await expect(page.getByTestId('lb-stats')).toContainText('https');
    await shot(page, S, '16-details-stats');
  });

  test('status tree of a degraded load balancer', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await openLb(page, 'db-lb', 'status');
    const tree = page.getByTestId('lb-status-tree');
    await expect(tree.locator('[data-op-status="ERROR"]')).toHaveCount(1);
    await expect(tree).toContainText('10.10.3.99:5432');
    await shot(page, S, '17-details-status-tree');
  });

  test('listeners: add, duplicate check, edit default pool, remove', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await openLb(page, 'web-lb', 'listeners');
    await page.getByTestId('add-listener').click();
    const d = dialog(page, 'listener');
    await d.locator('#ls-port').fill('80');
    await expect(d).toContainText('A TCP listener on port 80 already exists');
    await shot(page, S, '18-new-listener-duplicate');
    await d.locator('#ls-port').fill('8443');
    await d.locator('#ls-name').fill('alt-https');
    await shot(page, S, '19-new-listener');
    await d.getByTestId('dialog-ok').click();
    const list = page.getByTestId('list-lb-detail-listeners');
    await expect(list.getByRole('row').filter({ hasText: 'alt-https' })).toContainText('No pool');

    await selectRow(page, 'lb-detail-listeners', 'alt-https');
    await page.getByTestId('edit-listener').click();
    await selectByText(d.locator('#ls-pool'), 'web-https');
    await shot(page, S, '20-edit-listener');
    await d.getByTestId('dialog-ok').click();
    await expect(list.getByRole('row').filter({ hasText: 'alt-https' })).toContainText('web-https');

    await page.getByTestId('remove-listener').click();
    await expect(dialog(page, 'remove-listener')).toContainText('Its default pool is kept');
    await dialog(page, 'remove-listener').getByTestId('dialog-ok').click();
    await expect(list).not.toContainText('alt-https');
  });

  test('pools and health monitors: create, UDP-CONNECT monitor, edit, remove', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await openLb(page, 'dns-lb', 'pools');
    await selectRow(page, 'lb-detail-pools', 'resolvers');
    await page.getByTestId('edit-pool').click();
    const e = dialog(page, 'pool');
    await expect(e.locator('#pool-UDP')).toBeDisabled();
    await e.locator('#pool-description').fill('Unbound resolvers');
    await shot(page, S, '20b-edit-pool');
    await e.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('toasts')).toContainText('Pool resolvers updated');
    await page.getByTestId('add-pool').click();
    const p = dialog(page, 'pool');
    await p.locator('#pool-name').fill('resolvers-standby');
    await p.locator('#pool-UDP').check();
    await shot(page, S, '21-new-pool');
    await p.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-lb-detail-pools')).toContainText('resolvers-standby');

    await page.getByTestId('tab-healthmonitors').click();
    await page.getByTestId('add-hm').click();
    const h = dialog(page, 'hm');
    await expect(h.locator('#hm-type')).toHaveValue('UDP-CONNECT');
    await shot(page, S, '22-new-health-monitor');
    await h.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-lb-detail-hms')).toContainText('UDP-CONNECT');

    await selectRow(page, 'lb-detail-hms', 'UDP-CONNECT');
    await page.getByTestId('edit-hm').click();
    await h.locator('#hm-delay').fill('2');
    await expect(h).toContainText('must not be greater than the interval');
    await shot(page, S, '23-edit-health-monitor-error');
    await h.locator('#hm-timeout').fill('1');
    await h.getByTestId('dialog-ok').click();
    await page.getByTestId('remove-hm').click();
    await dialog(page, 'remove-hm').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-lb-detail-hms')).not.toContainText('UDP-CONNECT');

    await page.getByTestId('tab-pools').click();
    await selectRow(page, 'lb-detail-pools', 'resolvers-standby');
    await page.getByTestId('remove-pool').click();
    await expect(dialog(page, 'remove-pool')).toContainText('member(s) and health monitor are removed');
    await shot(page, S, '24-remove-pool');
    await dialog(page, 'remove-pool').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-lb-detail-pools')).not.toContainText('resolvers-standby');
  });

  test('members: add, out of rotation, edit, replace all, remove', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await openLb(page, 'web-lb', 'members');
    await selectByText(page.locator('#members-pool'), 'web-https');
    const list = page.getByTestId('list-lb-members');
    await expect(list.getByRole('row')).toHaveCount(3);
    await page.getByTestId('add-member').click();
    const d = dialog(page, 'member');
    await selectByText(d.locator('#member-port'), 'web-03');
    await expect(d.locator('#member-protocol-port')).toHaveValue('443');
    await shot(page, S, '25-new-member');
    await d.getByTestId('dialog-ok').click();
    await expect(list).toContainText('web-03');

    await list.getByRole('row').filter({ hasText: 'web-03' }).locator('.pf-v5-c-switch').click();
    await expect(page.getByTestId('toasts')).toContainText('Member web-03 updated');

    await selectRow(page, 'lb-members', 'web-02');
    await page.getByTestId('edit-member').click();
    await expect(d.locator('#member-address')).toBeDisabled();
    await d.locator('#member-name').fill('web-02 (canary)');
    await d.getByTestId('dialog-ok').click();
    await expect(list).toContainText('web-02 (canary)');

    await page.getByTestId('replace-members').click();
    const r = dialog(page, 'replace-members');
    await r.getByTestId('rm-remove-0').click();
    await r.getByTestId('rm-add-row').click();
    const last = (await r.locator('input[id^="rm-address-"]').count()) - 1;
    await r.locator(`#rm-address-${last}`).fill('10.10.9.9');
    await expect(r).toContainText('Not the VIP subnet nor a subnet routed to it');
    await r.locator(`#rm-address-${last}`).fill('10.10.2.4');
    await r.locator(`#rm-name-${last}`).fill('app-03');
    await shot(page, S, '26-replace-members');
    await r.getByTestId('dialog-ok').click();
    await expect(list).toContainText('10.10.2.4');

    await selectRow(page, 'lb-members', '10.10.2.4');
    await page.getByTestId('remove-member').click();
    await dialog(page, 'remove-member').getByTestId('dialog-ok').click();
    await expect(list).not.toContainText('10.10.2.4');
  });

  test('members: any address of a port with several fixed IPs', async ({ page, openApp }) => {
    const token = await newSession();
    await multiIpPort(token, 'web-tier', 'multi', ['10.10.1.200', '10.10.1.201']);
    await openApp('/load-balancers', { token });
    await openLb(page, 'web-lb', 'members');
    await selectByText(page.locator('#members-pool'), 'web-https');
    await page.getByTestId('add-member').click();
    const d = dialog(page, 'member');
    await expect(d.locator('#member-port option', { hasText: 'multi' })).toHaveCount(2);
    await selectByText(d.locator('#member-port'), 'multi — 10.10.1.201');
    await shot(page, S, '31-new-member-second-address');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-lb-members')).toContainText('10.10.1.201');
  });

  test('floating IP on the VIP, failover, disable', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await openLb(page, 'web-lb');
    await page.getByTestId('action-fip').click();
    const d = dialog(page, 'lb-fip');
    await expect(d.locator('#lb-fip-select')).toContainText('203.0.113.99');
    await shot(page, S, '27-associate-fip-to-vip');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('fields')).toContainText('203.0.113.99');

    await page.getByTestId('action-failover').click();
    await shot(page, S, '28-failover');
    await dialog(page, 'lb-failover').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('toasts')).toContainText('Failover of web-lb accepted');

    await page.getByTestId('action-toggle').click();
    await expect(page.getByTestId('fields').locator('[data-op-status="OFFLINE"]')).toHaveCount(1);
  });

  test('DNS name of the VIP: shown and changed in Edit (dns-integration)', async ({ page, openApp }) => {
    await openApp('/load-balancers', { scenario: 'dns' });
    await openLb(page, 'web-lb');
    await expect(page.getByTestId('lb-dns')).toContainText('web.prod.example.org.');
    await shot(page, S, '32-details-dns');

    await page.getByTestId('action-edit').click();
    const e = dialog(page, 'lb-edit');
    await expect(e.locator('#lb-dns-name')).toHaveValue('web');
    await e.locator('#lb-dns-name').fill('shop.other.org.');
    await expect(e).toContainText("equal to the dns_domain of the network, 'prod.example.org.'");
    await expect(e.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '33-edit-dns-error');
    await e.locator('#lb-dns-name').fill('Shop');
    await e.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('lb-dns')).toContainText('shop.prod.example.org.');
  });

  test('DNS name of the VIP set in the wizard (dns-integration)', async ({ page, openApp }) => {
    await openApp('/load-balancers', { scenario: 'dns' });
    await page.getByTestId('action-new').click();
    const w = page.getByTestId('lb-wizard');
    await w.locator('#wiz-name').fill('api-lb');
    await selectByText(w.locator('#wiz-subnet'), 'web-subnet');
    await w.locator('#wiz-dns-name').fill('api_1');
    await expect(w).toContainText("'api_1' not a valid PQDN or FQDN");
    await expect(w.getByRole('button', { name: 'Next' })).toBeDisabled();
    await w.locator('#wiz-dns-name').fill('api');
    await shot(page, S, '34-wizard-dns');
    for (let i = 0; i < 4; i++) await w.getByRole('button', { name: 'Next' }).click();
    await expect(w.getByTestId('wiz-review-dns')).toContainText('"dns_name": "api"');
    await w.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByTestId('page-title')).toHaveText('api-lb');
    await expect(page.getByTestId('lb-dns')).toContainText('api.prod.example.org.');
  });

  test('edit and remove (cascade)', async ({ page, openApp }) => {
    await openApp('/load-balancers');
    await selectRow(page, 'load-balancers', 'dns-lb');
    await page.getByTestId('action-edit').click();
    const e = dialog(page, 'lb-edit');
    await e.locator('#lb-description').fill('Internal resolvers (UDP 53)');
    await e.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-load-balancers')).toContainText('Internal resolvers (UDP 53)');

    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'remove-lb');
    await expect(d.getByTestId('remove-blocked')).toContainText('1 listener(s) and 1 pool(s)');
    await shot(page, S, '29-remove-blocked');
    await d.locator('#lb-cascade').check();
    await expect(d.getByTestId('remove-blocked')).toHaveCount(0);
    await shot(page, S, '30-remove-cascade');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-load-balancers')).not.toContainText('dns-lb');
  });
});

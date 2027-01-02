import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';
import { mockApi, multiIpPort, newSession } from '../helpers/mock';

const S = '04-ports';

test.describe('Ports', () => {
  test('VM ports with VM names from the engine; service ports on demand', async ({ page, openApp }) => {
    await openApp('/ports');
    const list = page.getByTestId('list-ports');
    await expect(list).toContainText('web-01');
    await expect(list).toContainText('reserved-vip');
    await expect(list).not.toContainText('Router edge-router');
    await shot(page, S, '01-list');
    await page.getByLabel('Router / FIP / LB ports').check();
    await expect(list).toContainText('Router edge-router');
    await expect(list).toContainText('Gateway of core-router');
    await expect(list).toContainText('Floating IP 203.0.113.99');
    await shot(page, S, '02-list-with-service-ports');
  });

  test('service ports cannot be edited or removed', async ({ page, openApp }) => {
    await openApp('/ports');
    await page.getByLabel('Router / FIP / LB ports').check();
    await selectRow(page, 'ports', 'Gateway of edge-router');
    await expect(page.getByTestId('action-edit')).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('action-remove').hover();
    await expect(page.getByRole('tooltip')).toContainText('Managed by the provider');
    await shot(page, S, '03-service-port-selected', { fullPage: false, hover: page.getByTestId('action-remove') });
  });

  test('create a port for a VM with a static IP', async ({ page, openApp }) => {
    await openApp('/ports');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'port');
    await d.locator('#port-network').selectOption({ label: 'app-tier' });
    await shot(page, S, '04-new-dialog');
    await d.locator('#port-name').fill('nic2');
    await d.locator('#port-ip-static').check();
    await d.locator('#port-ip-value').fill('10.10.2.250');
    await expect(d).toContainText('10.10.2.250 is already used');
    await d.locator('#port-ip-value').fill('10.11.0.5');
    await expect(d).toContainText('Not an address of 10.10.2.0/24');
    await shot(page, S, '05-new-dialog-ip-error');
    await d.locator('#port-ip-value').fill('10.10.2.100');
    await d.locator('#port-device').selectOption({ label: 'web-03 (up)' });
    await expect(d.locator('#port-owner')).toHaveValue('oVirt');
    await d.getByTestId('port-sgs').getByText('app-sg', { exact: true }).click();
    await shot(page, S, '06-new-dialog-filled');
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-ports').getByRole('row').filter({ hasText: '10.10.2.100' });
    await expect(row).toContainText('web-03');
    await expect(row).toContainText('app-sg');
    await shot(page, S, '07-created');
  });

  test('an address reserved by the provider (metadata port) is shown at the IP field', async ({ page, openApp }) => {
    await openApp('/ports');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'port');
    await d.locator('#port-network').selectOption({ label: 'app-tier' });
    await d.locator('#port-ip-static').check();
    await d.locator('#port-ip-value').fill('10.10.2.5');
    await d.getByTestId('dialog-ok').click();
    await expect(d).toContainText('10.10.2.5 is reserved by the provider');
    await expect(d.getByTestId('dialog-error')).toHaveCount(0);
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '05b-new-dialog-ip-reserved');
    await d.getByTestId('dialog-cancel').click();

    await selectRow(page, 'ports', 'reserved-vip');
    await page.getByTestId('action-edit').click();
    await d.locator('#port-ip-value').fill('10.10.2.5');
    await expect(d).toContainText('10.10.2.5 is reserved by the provider');
    await d.locator('#port-ip-value').fill('10.10.2.200');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'reserved-vip' })).toContainText('10.10.2.200');
  });

  test('edit: change the IP to automatic and disable', async ({ page, openApp }) => {
    await openApp('/ports');
    await selectRow(page, 'ports', 'reserved-vip');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'port');
    await expect(d.locator('#port-network')).toBeDisabled();
    await expect(d.locator('#port-ip-value')).toHaveValue('10.10.2.250');
    await shot(page, S, '08-edit-dialog');
    await d.locator('#port-enabled').uncheck();
    await d.locator('#port-ip-static').check();
    await d.locator('#port-ip-value').fill('10.10.2.251');
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'reserved-vip' });
    await expect(row).toContainText('10.10.2.251');
    await expect(row.locator('[data-status="down"]')).toHaveCount(1);
  });

  test('several fixed IPs: given and picked by the provider, list and details', async ({ page, openApp }) => {
    await openApp('/ports');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'port');
    await d.locator('#port-network').selectOption({ label: 'web-tier' });
    await d.locator('#port-name').fill('multi');
    await d.locator('#port-ip-static').check();
    await d.locator('#port-ip-value').fill('10.10.1.200');
    await d.locator('#port-ip-add').click();
    await d.locator('#port-ip-extra-0').fill('10.10.1.200');
    await expect(d).toContainText('10.10.1.200 is given twice');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#port-ip-extra-0').fill('10.10.1.2');
    await expect(d).toContainText('10.10.1.2 is already used');
    await shot(page, S, '14-new-several-ips-errors');
    await d.locator('#port-ip-extra-0').fill('10.10.1.201');
    await d.locator('#port-ip-add').click();
    await expect(d.locator('#port-ip-extra-1')).toHaveAttribute('placeholder', 'Picked by the provider');
    await shot(page, S, '15-new-several-ips');
    await d.getByTestId('dialog-ok').click();

    const ips = page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'multi' }).locator('[data-testid^="port-ips-"] div');
    await expect(ips).toHaveCount(3);
    await expect(ips.nth(0)).toHaveText('10.10.1.200');
    await expect(ips.nth(1)).toHaveText('10.10.1.201');
    await shot(page, S, '16-list-several-ips');

    await page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'multi' }).getByRole('link').first().click();
    await expect(page.getByTestId('port-ips')).toContainText('10.10.1.200 (DHCP)');
    await expect(page.getByTestId('fields')).toContainText('IP addresses');
    await shot(page, S, '17-details-several-ips');
  });

  test('several fixed IPs: an address with a floating IP stays, the others can go', async ({ page, openApp }) => {
    const token = await newSession();
    const port = await multiIpPort(token, 'web-tier', 'multi', ['10.10.1.200', '10.10.1.201', '']);
    const ext = (await mockApi(token, 'GET', '/network/v2.0/networks?name=external-flat')).networks[0];
    await mockApi(token, 'POST', '/network/v2.0/floatingips', {
      floatingip: { floating_network_id: ext.id, floating_ip_address: '203.0.113.50', port_id: port.id, fixed_ip_address: '10.10.1.201' },
    });
    await openApp('/ports', { token });
    const row = page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'multi' });
    await expect(row).toContainText('203.0.113.50');

    await selectRow(page, 'ports', 'multi');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'port');
    await expect(d.locator('#port-ip-extra-0')).toHaveValue('10.10.1.201');
    await expect(d.getByTestId('port-extra-ips')).toContainText('Floating IP 203.0.113.50');
    await d.getByTestId('port-ip-extra-remove-0').click();
    await expect(d.getByTestId('port-fip-error')).toContainText('10.10.1.201 has floating IP 203.0.113.50');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '18-edit-several-ips-fip-address');
    await d.getByTestId('dialog-cancel').click();

    await page.getByTestId('action-edit').click();
    await d.getByTestId('port-ip-extra-remove-1').click();
    await d.getByTestId('dialog-ok').click();
    await expect(row.locator('[data-testid^="port-ips-"] div')).toHaveCount(2);

    await row.getByRole('link').first().click();
    await expect(page.getByTestId('port-fips')).toContainText('203.0.113.50 → 10.10.1.201');
    await shot(page, S, '19-details-floating-ip-address');
  });

  test('remove a port with a floating IP', async ({ page, openApp }) => {
    await openApp('/ports');
    await selectRow(page, 'ports', 'bastion');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'remove-port');
    await expect(d).toContainText('Floating IP 203.0.113.30 will be disassociated');
    await shot(page, S, '09-remove-confirm');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-ports')).not.toContainText('bastion');
  });

  test('security groups: filter by name keeps the hidden ones checked', async ({ page, openApp }) => {
    await openApp('/ports');
    await selectRow(page, 'ports', 'web-02');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'port');
    const groups = d.getByTestId('port-sgs');
    await expect(d).toContainText('Selected: 1 of 4');
    await d.getByTestId('port-sg-filter').locator('input').fill('DB');
    await expect(groups.getByText('db-sg', { exact: true })).toBeVisible();
    await expect(groups.getByText('web-sg', { exact: true })).toHaveCount(0);
    await expect(groups.getByText('app-sg', { exact: true })).toHaveCount(0);
    await groups.getByText('db-sg', { exact: true }).click();
    await expect(d).toContainText('Selected: 2 of 4');
    await shot(page, S, '20-edit-sg-filter');
    await d.getByTestId('port-sg-filter').locator('input').fill('nothing');
    await expect(groups).toContainText('No items match the search');
    await d.getByTestId('port-sg-filter').getByRole('button', { name: 'Reset' }).click();
    await expect(d.locator(`#${await groups.getByText('web-sg', { exact: true }).getAttribute('for')}`)).toBeChecked();
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'web-02' });
    await expect(row).toContainText('web-sg');
    await expect(row).toContainText('db-sg');
  });

  test('details: general and security groups', async ({ page, openApp }) => {
    await openApp('/ports');
    await page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'web-01' }).getByRole('link').first().click();
    await expect(page.getByTestId('fields')).toContainText('203.0.113.21');
    await expect(page.getByTestId('fields')).toContainText('host-');
    await shot(page, S, '10-details-general');
    await page.getByTestId('tab-security').click();
    await expect(page.getByTestId('port-sg-table')).toContainText('web-sg');
    await shot(page, S, '11-details-security-groups');
  });

  test('DNS names: the name of a port and its full names (dns-integration)', async ({ page, openApp }) => {
    await openApp('/ports', { scenario: 'dns' });
    await page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'web-01' }).getByRole('link').first().click();
    await expect(page.getByTestId('port-dns')).toContainText('web-01.prod.example.org.');
    await shot(page, S, '21-details-dns');

    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'port');
    await expect(d.locator('#port-dns-name')).toHaveValue('web-01');
    await d.locator('#port-dns-name').fill('web.other.org.');
    await expect(d).toContainText("equal to the dns_domain of the network, 'prod.example.org.'");
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '22-edit-dns-error');
    await d.locator('#port-dns-name').fill('WWW');
    await d.getByTestId('dialog-ok').click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId('port-dns')).toContainText('www.prod.example.org.');
  });

  test('DNS names: a name in a network without a DNS domain is kept but not answered', async ({ page, openApp }) => {
    await openApp('/ports', { scenario: 'dns' });
    await page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'db-01' }).getByRole('link').first().click();
    await expect(page.getByTestId('port-dns')).toContainText('no DNS domain');
    await page.getByTestId('action-edit').click();
    await expect(dialog(page, 'port')).toContainText('the name is kept but not answered');
    await shot(page, S, '23-edit-dns-no-domain');
  });

  test('service port details', async ({ page, openApp }) => {
    await openApp('/ports');
    await page.getByLabel('Router / FIP / LB ports').check();
    await page.getByTestId('list-ports').getByRole('row').filter({ hasText: 'Router edge-router' }).first().getByRole('link').first().click();
    await expect(page.getByText('This port is managed by the provider')).toBeVisible();
    await expect(page.getByTestId('action-edit')).toHaveCount(0);
    await shot(page, S, '12-details-service-port');
  });

  test('resize a column, kept after reload, double click resets', { tag: '@browsers' }, async ({ page, openApp }) => {
    await openApp('/ports');
    const list = page.getByTestId('list-ports');
    const th = list.locator('thead th').filter({ hasText: 'Name' }).first();
    const before = (await th.boundingBox())!.width;
    const sortBefore = await th.getAttribute('aria-sort');
    const grip = list.getByTestId('resize-name');
    const g = (await grip.boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2 + 120, g.y + g.height / 2, { steps: 5 });
    await page.mouse.up();
    const after = (await th.boundingBox())!.width;
    expect(after).toBeGreaterThan(before + 100);
    expect(await th.getAttribute('aria-sort')).toBe(sortBefore);
    await shot(page, S, '13-columns-resized');

    await page.reload();
    await expect(list.locator('thead th').filter({ hasText: 'Name' }).first()).toHaveJSProperty('offsetWidth', Math.round(after));
    await list.getByTestId('resize-name').dblclick();
    await expect.poll(async () => (await th.boundingBox())!.width).toBeLessThan(after - 50);
  });
});

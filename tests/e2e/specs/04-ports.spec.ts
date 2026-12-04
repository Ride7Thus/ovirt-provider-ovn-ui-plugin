import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';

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

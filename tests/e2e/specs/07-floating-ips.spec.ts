import { dialog, expect, selectByText, selectRow, shot, test } from '../helpers/fixtures';
import { multiIpPort, newSession } from '../helpers/mock';

const S = '07-floating-ips';

test.describe('Floating IPs', () => {
  test('list', async ({ page, openApp }) => {
    await openApp('/floating-ips');
    const list = page.getByTestId('list-floating-ips');
    await expect(list.getByRole('row')).toHaveCount(7);
    await expect(list.getByRole('row').filter({ hasText: '203.0.113.30' })).toContainText('bastion');
    await expect(list.getByRole('row').filter({ hasText: '198.51.100.50' })).toContainText('LB db-lb VIP');
    await expect(list.getByRole('row').filter({ hasText: '203.0.113.99' })).toContainText('Not associated');
    await shot(page, S, '01-list');
  });

  test('allocate: automatic address, validation, associate right away', async ({ page, openApp }) => {
    await openApp('/floating-ips');
    await page.getByTestId('action-allocate').click();
    const d = dialog(page, 'fip-allocate');
    await expect(d).toContainText('203.0.113.2');
    await shot(page, S, '02-allocate-dialog');
    await d.locator('#fip-static').check();
    await d.locator('#fip-ip').fill('203.0.113.10');
    await expect(d).toContainText('203.0.113.10 is already used');
    await shot(page, S, '03-allocate-ip-used');
    await d.locator('#fip-ip').fill('203.0.113.40');
    await d.locator('#fip-description').fill('web-03 public');
    await d.locator('#fip-associate').check();
    await selectByText(d.locator('#fip-port'), 'web-03');
    await shot(page, S, '04-allocate-and-associate');
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-floating-ips').getByRole('row').filter({ hasText: '203.0.113.40' });
    await expect(row).toContainText('web-03');
    await expect(row).toContainText('edge-router');
    await expect(row.locator('td').first().locator('[data-status="up"]')).toHaveCount(1);
  });

  test('allocate on a network no router uses: no port can be associated', async ({ page, openApp }) => {
    await openApp('/floating-ips');
    await page.getByTestId('action-allocate').click();
    const d = dialog(page, 'fip-allocate');
    await selectByText(d.locator('#fip-network'), 'web-tier');
    await d.locator('#fip-associate').check();
    await expect(d.getByTestId('fip-no-ports')).toBeVisible();
    await shot(page, S, '05-allocate-no-eligible-ports');
  });

  test('associate a free address, then disassociate', async ({ page, openApp }) => {
    await openApp('/floating-ips');
    await selectRow(page, 'floating-ips', '203.0.113.99');
    await page.getByTestId('action-associate').click();
    const d = dialog(page, 'fip-associate');
    await expect(d.locator('#fip-port option', { hasText: 'web-01' })).toHaveCount(0);
    await selectByText(d.locator('#fip-port'), 'web-04');
    await shot(page, S, '06-associate-dialog');
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-floating-ips').getByRole('row').filter({ hasText: '203.0.113.99' });
    await expect(row).toContainText('web-04');

    await page.getByTestId('action-disassociate').click();
    const c = dialog(page, 'fip-disassociate');
    await expect(c).toContainText('web-04');
    await shot(page, S, '07-disassociate-confirm');
    await c.getByTestId('dialog-ok').click();
    await expect(row).toContainText('Not associated');
  });

  test('edit description and release', async ({ page, openApp }) => {
    await openApp('/floating-ips');
    await selectRow(page, 'floating-ips', '203.0.113.22');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'fip-edit');
    await d.locator('#fip-description').fill('web-02 public (temporary)');
    await shot(page, S, '08-edit-dialog');
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-floating-ips').getByRole('row').filter({ hasText: '203.0.113.22' });
    await expect(row).toContainText('(temporary)');
    await expect(row).toContainText('web-02');

    await page.getByTestId('action-release').click();
    const r = dialog(page, 'fip-release');
    await expect(r).toContainText('the association is removed as well');
    await shot(page, S, '09-release-associated');
    await r.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-floating-ips')).not.toContainText('203.0.113.22');
  });

  test('details', async ({ page, openApp }) => {
    await openApp('/floating-ips');
    await page.getByTestId('link-198.51.100.40').click();
    await expect(page.getByTestId('fields')).toContainText('DB replication endpoint');
    await expect(page.getByTestId('fields')).toContainText('core-router');
    await shot(page, S, '10-details');
  });

  test('a port with several IPv4 addresses: the address is chosen, one floating IP each', async ({ page, openApp }) => {
    const token = await newSession();
    await multiIpPort(token, 'web-tier', 'multi', ['10.10.1.200', '10.10.1.201']);
    await openApp('/floating-ips', { token });
    await selectRow(page, 'floating-ips', '203.0.113.99');
    await page.getByTestId('action-associate').click();
    const d = dialog(page, 'fip-associate');
    await expect(d.locator('#fip-fixed-ip')).toHaveCount(0);
    await selectByText(d.locator('#fip-port'), 'multi');
    await expect(d.locator('#fip-port option', { hasText: 'multi' })).toContainText('10.10.1.200, 10.10.1.201');
    await expect(d.locator('#fip-fixed-ip')).toHaveValue('10.10.1.200');
    await d.locator('#fip-fixed-ip').selectOption('10.10.1.201');
    await shot(page, S, '12-associate-choose-address');
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-floating-ips').getByRole('row').filter({ hasText: '203.0.113.99' });
    await expect(row).toContainText('multi');
    await expect(row).toContainText('10.10.1.201');

    await page.getByTestId('action-allocate').click();
    const a = dialog(page, 'fip-allocate');
    await a.locator('#fip-associate').check();
    await selectByText(a.locator('#fip-port'), 'multi');
    await expect(a.locator('#fip-fixed-ip option[value="10.10.1.201"]')).toBeDisabled();
    await expect(a.locator('#fip-fixed-ip option[value="10.10.1.201"]')).toHaveText('10.10.1.201 — has 203.0.113.99');
    await expect(a.locator('#fip-fixed-ip')).toHaveValue('10.10.1.200');
    await shot(page, S, '13-allocate-second-address');
    await a.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-floating-ips').getByRole('row').filter({ hasText: '10.10.1.200' })).toContainText('multi');

    await page.getByTestId('action-allocate').click();
    await a.locator('#fip-associate').check();
    await expect(a.locator('#fip-port option', { hasText: 'multi' })).toHaveCount(0);
  });

  test('provider refuses without a gateway chassis', async ({ page, openApp }) => {
    await openApp('/floating-ips', { scenario: 'no-gateway-chassis' });
    await selectRow(page, 'floating-ips', '203.0.113.99');
    await page.getByTestId('action-associate').click();
    const d = dialog(page, 'fip-associate');
    await selectByText(d.locator('#fip-port'), 'web-01');
    await d.getByTestId('dialog-ok').click();
    await expect(d.getByTestId('dialog-error')).toContainText('not bound to a gateway chassis');
    await shot(page, S, '11-associate-no-gateway-chassis');
  });
});

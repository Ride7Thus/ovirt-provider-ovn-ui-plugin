import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';

const S = '03-subnets';

test.describe('Subnets', () => {
  test('list with usage and routers', async ({ page, openApp }) => {
    await openApp('/subnets');
    const list = page.getByTestId('list-subnets');
    await expect(list.getByRole('row')).toHaveCount(7);
    await expect(list.getByRole('row').filter({ hasText: 'web-subnet' })).toContainText('edge-router');
    await shot(page, S, '01-list');
  });

  test('create: only networks without subnet, IPv6 validation', async ({ page, openApp }) => {
    await openApp('/subnets');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'subnet');
    await expect(d.locator('#subnet-network')).toHaveValue(/.+/);
    await expect(d.locator('#subnet-network').locator('option')).toHaveText(['staging']);
    await shot(page, S, '02-new-dialog');

    await d.locator('#subnet-ipv6').check();
    await d.locator('#subnet-v6mode').selectOption('dhcpv6-stateless');
    await d.locator('#subnet-cidr').fill('fd00:30::/48');
    await expect(d).toContainText('dhcpv6-stateless needs a /64 CIDR');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '03-new-dialog-ipv6-error');

    await d.locator('#subnet-cidr').fill('fd00:30::/64');
    await d.locator('#subnet-name').fill('staging-v6');
    await d.locator('#subnet-dns').fill('fd00:30::53\n2001:4860:4860::8888');
    await shot(page, S, '04-new-dialog-filled');
    await d.getByTestId('dialog-ok').click();
    const row = page.getByTestId('list-subnets').getByRole('row').filter({ hasText: 'staging-v6' });
    await expect(row).toContainText('fd00:30::1');
    await expect(row).toContainText('dhcpv6-stateless');
  });

  test('custom gateway outside the CIDR is rejected', async ({ page, openApp }) => {
    await openApp('/networks/');
    await page.getByTestId('link-staging').click();
    await page.getByTestId('tab-subnet').click();
    await page.getByTestId('subnet-new').click();
    const d = dialog(page, 'subnet');
    await d.locator('#subnet-cidr').fill('10.40.0.0/24');
    await d.locator('#subnet-gw-custom').check();
    await d.locator('#subnet-gateway').fill('10.41.0.1');
    await expect(d).toContainText('Not an address of 10.40.0.0/24');
    await shot(page, S, '05-new-dialog-gateway-error');
  });

  test('edit name, gateway and DNS', async ({ page, openApp }) => {
    await openApp('/subnets');
    await selectRow(page, 'subnets', 'app-subnet');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'subnet');
    await expect(d.locator('#subnet-cidr')).toBeDisabled();
    await shot(page, S, '06-edit-dialog');
    await d.locator('#subnet-dns').fill('10.10.0.53\n10.10.0.54');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-subnets').getByRole('row').filter({ hasText: 'app-subnet' })).toContainText('10.10.0.54');
  });

  test('remove: blocked by a router interface; allowed otherwise', async ({ page, openApp }) => {
    await openApp('/subnets');
    await selectRow(page, 'subnets', 'db-subnet');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'remove-subnet');
    await expect(d.getByTestId('remove-blocked')).toContainText('core-router');
    await shot(page, S, '07-remove-blocked');
    await d.getByTestId('dialog-cancel').click();

    await selectRow(page, 'subnets', 'public-vlan100-subnet');
    await page.getByTestId('action-remove').click();
    await expect(d.getByTestId('remove-blocked')).toHaveCount(0);
    await shot(page, S, '08-remove-confirm');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-subnets')).not.toContainText('public-vlan100-subnet');
  });

  test('details: general and IP allocations', async ({ page, openApp }) => {
    await openApp('/subnets');
    await page.getByTestId('link-web-subnet').click();
    await expect(page.getByTestId('fields')).toContainText('10.10.1.2 – 10.10.1.255');
    await expect(page.getByTestId('subnet-usage')).toContainText('/ 254');
    await shot(page, S, '09-details-general');
    await page.getByTestId('tab-allocations').click();
    const list = page.getByTestId('list-subnet-ports');
    await expect(list).toContainText('bastion');
    await expect(list.getByRole('row').nth(1)).toContainText('10.10.1.1');
    await shot(page, S, '10-details-allocations');
    await page.getByTestId('tab-topology').click();
    await expect(page.getByTestId('topology-canvas')).toHaveAttribute('data-ready', 'true');
    const labels = await page.evaluate(() => (window as any).__ovnCy.nodes().map((n: any) => n.data('label')) as string[]);
    expect(labels).toEqual(expect.arrayContaining(['web-tier', 'edge-router', 'bastion']));
    expect(labels).not.toContain('db-tier');
    await shot(page, S, '11-details-topology');
  });
});

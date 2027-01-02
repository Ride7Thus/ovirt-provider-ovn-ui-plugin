import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';
import { injectFault, newSession } from '../helpers/mock';

const S = '02-networks';

test.describe('Networks', () => {
  test('list', async ({ page, openApp }) => {
    await openApp('/networks');
    const list = page.getByTestId('list-networks');
    await expect(list.getByRole('row')).toHaveCount(8);
    await expect(list).toContainText('VLAN 100 · physnet-dc');
    await expect(list).toContainText('edge-router');
    await shot(page, S, '01-list');
    await page.getByTestId('search').locator('input').fill('tier');
    await expect(list.getByRole('row')).toHaveCount(4);
    await shot(page, S, '02-list-search');
  });

  test('empty', async ({ page, openApp }) => {
    await openApp('/networks', { scenario: 'empty' });
    await expect(page.getByTestId('empty-state')).toContainText('No networks');
    await shot(page, S, '03-list-empty');
  });

  test('create a VLAN network with a subnet', async ({ page, openApp }) => {
    await openApp('/networks');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'network');
    await expect(d).toBeVisible();
    await expect(d.locator('#net-dns')).toHaveCount(0);
    await shot(page, S, '04-new-dialog');

    await d.locator('#net-name').fill('backup-vlan200');
    await d.locator('#net-mtu').fill('9000');
    await d.locator('#net-ps').check();
    await d.locator('#net-physical').check();
    await d.locator('#net-type').selectOption('vlan');
    await d.locator('#net-physnet').fill('physnet-dc');
    await d.locator('#net-vlan input').fill('5000');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#net-with-subnet').check();
    await d.locator('#net-subnet-cidr').fill('10.20.0.0/23');
    await d.locator('#net-subnet-dns').fill('10.10.0.53');
    await shot(page, S, '05-new-dialog-validation');
    await d.locator('#net-vlan input').fill('200');
    await expect(d.getByTestId('dialog-ok')).toBeEnabled();
    await shot(page, S, '06-new-dialog-filled');
    await d.getByTestId('dialog-ok').click();
    await expect(d).toBeHidden();

    const row = page.getByTestId('list-networks').getByRole('row').filter({ hasText: 'backup-vlan200' });
    await expect(row).toContainText('10.20.0.0/23');
    await expect(row).toContainText('VLAN 200 · physnet-dc');
    await expect(page.getByTestId('toasts')).toContainText('Network backup-vlan200 created');
    await shot(page, S, '07-created');
  });

  test('provider error in the dialog', async ({ page, openApp }) => {
    const token = await newSession();
    await injectFault(token, 'network:createNetwork', 400, 'provider:physical_network physnet-x is not in ovn-bridge-mappings');
    await openApp('/networks', { token });
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'network');
    await d.locator('#net-name').fill('broken');
    await d.getByTestId('dialog-ok').click();
    await expect(d.getByTestId('dialog-error')).toContainText('physnet-x is not in ovn-bridge-mappings');
    await shot(page, S, '08-new-provider-error');
  });

  test('edit', async ({ page, openApp }) => {
    await openApp('/networks');
    await selectRow(page, 'networks', 'external-flat');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'network');
    await expect(d.locator('#net-physnet')).toHaveValue('physnet-ext');
    await shot(page, S, '09-edit-dialog');
    await d.locator('#net-mtu').fill('1600');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-networks').getByRole('row').filter({ hasText: 'external-flat' })).toContainText('1600');
  });

  test('metadata service: shown in the details, off with a physical network', async ({ page, openApp }) => {
    await openApp('/networks');
    await page.getByTestId('link-app-tier').click();
    await expect(page.getByTestId('fields')).toContainText(/Metadata service\s*Yes/);
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'network');
    await expect(d.locator('#net-metadata')).toBeChecked();
    await shot(page, S, '09b-edit-metadata');
    await d.locator('#net-physical').check();
    await expect(d.locator('#net-metadata')).toBeDisabled();
    await expect(d.locator('#net-metadata')).not.toBeChecked();
    await expect(d).toContainText('Not available on a physical network.');
    await shot(page, S, '09c-edit-metadata-physical');
    await d.locator('#net-physical').uncheck();
    await d.locator('#net-metadata').uncheck();
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('fields')).toContainText(/Metadata service\s*No/);
  });

  test('remove: blocked by ports, then allowed', async ({ page, openApp }) => {
    await openApp('/networks');
    await selectRow(page, 'networks', 'web-tier');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'remove-network');
    await expect(d.getByTestId('remove-blocked')).toContainText('port(s)');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '10-remove-blocked');
    await d.getByTestId('dialog-cancel').click();

    await selectRow(page, 'networks', 'staging');
    await page.getByTestId('action-remove').click();
    await shot(page, S, '11-remove-confirm');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-networks')).not.toContainText('staging');
  });

  test('details tabs', async ({ page, openApp }) => {
    await openApp('/networks');
    await page.getByTestId('link-web-tier').click();
    await expect(page.getByTestId('page-title')).toHaveText('web-tier');
    await expect(page.getByTestId('fields')).toContainText('Overlay (Geneve)');
    await shot(page, S, '12-details-general');

    await page.getByTestId('tab-subnet').click();
    await expect(page.getByTestId('fields')).toContainText('10.10.1.0/24');
    await shot(page, S, '13-details-subnet');

    await page.getByTestId('tab-ports').click();
    const ports = page.getByTestId('list-network-ports');
    await expect(ports).toContainText('web-01');
    await expect(ports).toContainText('Router edge-router');
    await expect(ports).toContainText('203.0.113.21');
    await shot(page, S, '14-details-ports');

    await page.getByTestId('tab-routers').click();
    await expect(page.getByTestId('network-routers')).toContainText('10.10.1.1');
    await shot(page, S, '15-details-routers');

    await page.getByTestId('tab-topology').click();
    await expect(page.getByTestId('topology-canvas')).toHaveAttribute('data-ready', 'true');
    const labels = await page.evaluate(() => (window as any).__ovnCy.nodes().map((n: any) => n.data('label')) as string[]);
    expect(labels).toEqual(expect.arrayContaining(['web-tier', 'edge-router', 'external-flat', 'web-01']));
    expect(labels).not.toContain('db-01');
    await shot(page, S, '15b-details-topology');
    await page.getByTestId('open-topology').click();
    await expect(page).toHaveURL(/#\/topology\?focus=net/);
  });

  test('external network details show the routers using it as gateway', async ({ page, openApp }) => {
    await openApp('/networks');
    await page.getByTestId('link-external-flat').click();
    await page.getByTestId('tab-routers').click();
    await expect(page.getByTestId('network-routers')).toContainText('203.0.113.10');
    await shot(page, S, '16-details-routers-external');
  });

  test('network without subnet: create it from the details', async ({ page, openApp }) => {
    await openApp('/networks');
    await page.getByTestId('link-staging').click();
    await page.getByTestId('tab-subnet').click();
    await expect(page.getByTestId('no-subnet')).toBeVisible();
    await shot(page, S, '17-details-no-subnet');
    await page.getByTestId('subnet-new').click();
    const d = dialog(page, 'subnet');
    await d.locator('#subnet-name').fill('staging-subnet');
    await d.locator('#subnet-cidr').fill('10.30.0.0/24');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('fields')).toContainText('10.30.0.0/24');
    await expect(page.getByTestId('fields')).toContainText('10.30.0.1');
  });

  test('DNS names: a network with a DNS domain (dns-integration)', async ({ page, openApp }) => {
    await openApp('/networks', { scenario: 'dns' });
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'network');
    await d.locator('#net-name').fill('lab-dns');
    await d.locator('#net-dns').check();
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#net-dns-domain').fill('lab..example.org');
    await expect(d).toContainText('Encountered an empty component');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '18-new-dialog-dns-error');
    await d.locator('#net-dns-domain').fill('Lab.Example.ORG');
    await expect(d.getByTestId('dialog-ok')).toBeEnabled();
    await shot(page, S, '19-new-dialog-dns');
    await d.getByTestId('dialog-ok').click();
    await expect(d).toBeHidden();
    await page.getByTestId('link-lab-dns').click();
    await expect(page.getByTestId('fields')).toContainText('lab.example.org.');
    await shot(page, S, '20-details-dns');

    await page.getByTestId('action-edit').click();
    await expect(d.locator('#net-dns')).toBeChecked();
    await expect(d.locator('#net-dns-domain')).toHaveValue('lab.example.org');
    await d.locator('#net-dns').uncheck();
    await d.getByTestId('dialog-ok').click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId('fields')).toContainText('Off');
  });
});

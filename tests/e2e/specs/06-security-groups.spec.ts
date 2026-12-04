import { dialog, expect, selectByText, selectRow, shot, test } from '../helpers/fixtures';

const S = '06-security-groups';

test.describe('Security groups', () => {
  test('list', async ({ page, openApp }) => {
    await openApp('/security-groups');
    const list = page.getByTestId('list-security-groups');
    await expect(list.getByRole('row')).toHaveCount(5);
    await expect(list.getByRole('row').filter({ hasText: 'Default' })).toContainText('Default group');
    await shot(page, S, '01-list');
  });

  test('create and edit', async ({ page, openApp }) => {
    await openApp('/security-groups');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'sg');
    await d.locator('#sg-name').fill('monitoring-sg');
    await d.locator('#sg-description').fill('Prometheus exporters');
    await shot(page, S, '02-new-dialog');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-security-groups')).toContainText('Prometheus exporters');

    await selectRow(page, 'security-groups', 'web-sg');
    await page.getByTestId('action-edit').click();
    await d.locator('#sg-description').fill('Public web servers');
    await shot(page, S, '03-edit-dialog');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-security-groups').getByRole('row').filter({ hasText: 'web-sg' })).toContainText('Public web servers');
  });

  test('"default" in any spelling is reserved; the Default group keeps its name on edit', async ({ page, openApp }) => {
    await openApp('/security-groups');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'sg');
    await d.locator('#sg-name').fill('De_Fault');
    await expect(d).toContainText('"De_Fault" is reserved for the Default security group');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '02b-new-dialog-reserved-name');
    await d.getByTestId('dialog-cancel').click();

    await selectRow(page, 'security-groups', 'Default');
    await page.getByTestId('action-edit').click();
    await expect(d.locator('#sg-name')).toBeDisabled();
    await d.locator('#sg-description').fill('Allows all egress');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-security-groups').getByRole('row').filter({ hasText: 'Default' })).toContainText('Allows all egress');
  });

  test('remove: Default and groups in use are blocked', async ({ page, openApp }) => {
    await openApp('/security-groups');
    await selectRow(page, 'security-groups', 'Default');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'remove-sg');
    await expect(d.getByTestId('remove-blocked')).toContainText('cannot be removed');
    await shot(page, S, '04-remove-default-blocked');
    await d.getByTestId('dialog-cancel').click();

    await selectRow(page, 'security-groups', 'web-sg');
    await page.getByTestId('action-remove').click();
    await expect(d.getByTestId('remove-blocked')).toContainText('5 port(s)');
    await expect(d).toContainText('app-sg');
    await shot(page, S, '05-remove-in-use-blocked');
    await d.getByTestId('dialog-cancel').click();

    await page.getByTestId('action-new').click();
    await dialog(page, 'sg').locator('#sg-name').fill('tmp-sg');
    await dialog(page, 'sg').getByTestId('dialog-ok').click();
    await selectRow(page, 'security-groups', 'tmp-sg');
    await page.getByTestId('action-remove').click();
    await expect(d.getByTestId('remove-blocked')).toHaveCount(0);
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-security-groups')).not.toContainText('tmp-sg');
  });

  test('details: general, rules, ports', async ({ page, openApp }) => {
    await openApp('/security-groups');
    await page.getByTestId('link-web-sg').click();
    await expect(page.getByTestId('fields')).toContainText('HTTP/HTTPS and SSH from anywhere');
    await shot(page, S, '06-details-general');
    await page.getByTestId('tab-rules').click();
    const rules = page.getByTestId('list-sg-rules');
    await expect(rules).toContainText('192.0.2.0/24');
    await expect(rules.getByRole('row')).toHaveCount(7);
    await shot(page, S, '07-details-rules');
    await page.getByTestId('tab-ports').click();
    await expect(page.getByTestId('list-sg-ports')).toContainText('bastion');
    await shot(page, S, '08-details-ports');
  });

  test('rules: add custom, template, ICMP; details; remove', async ({ page, openApp }) => {
    await openApp('/security-groups');
    await page.getByTestId('link-app-sg').click();
    await page.getByTestId('tab-rules').click();
    const rules = page.getByTestId('list-sg-rules');

    await page.getByTestId('add-rule').click();
    const d = dialog(page, 'rule');
    await shot(page, S, '09-add-rule-dialog');
    await d.locator('#rule-port-min').fill('9100');
    await d.locator('#rule-port-max').fill('9000');
    await d.locator('#rule-remote-cidr').check();
    await d.locator('#rule-cidr').fill('fd00::/8');
    await expect(d).toContainText('"From" must not be greater than "To"');
    await expect(d).toContainText('Not a valid IPv4 CIDR');
    await shot(page, S, '10-add-rule-validation');
    await d.locator('#rule-port-max').fill('9200');
    await d.locator('#rule-cidr').fill('10.10.0.0/16');
    await d.locator('#rule-description').fill('Exporters');
    await d.getByTestId('dialog-ok').click();
    await expect(rules).toContainText('9100 – 9200');

    await page.getByTestId('add-rule').click();
    await selectByText(d.locator('#rule-template'), 'HTTP + HTTPS');
    await expect(d.getByTestId('template-rules')).toContainText('443');
    await shot(page, S, '11-add-rule-template');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('toasts')).toContainText('2 rule(s) added to app-sg');

    await page.getByTestId('add-rule').click();
    await d.locator('#rule-protocol').selectOption('icmp');
    await d.locator('#rule-icmp-type').fill('8');
    await d.locator('#rule-icmp-code').fill('0');
    await d.locator('#rule-remote-group').check();
    await selectByText(d.locator('#rule-group'), 'web-sg');
    await shot(page, S, '12-add-rule-icmp-from-group');
    await d.getByTestId('dialog-ok').click();
    await expect(rules).toContainText('type 8 / code 0');
    await shot(page, S, '13-rules-after-add');

    await selectRow(page, 'sg-rules', 'Exporters');
    await page.getByTestId('show-rule').click();
    await expect(page.getByTestId('dialog-rule-details')).toContainText('10.10.0.0/16');
    await shot(page, S, '14-rule-details');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

    await page.getByTestId('remove-rule').click();
    await dialog(page, 'remove-rule').getByTestId('dialog-ok').click();
    await expect(rules).not.toContainText('Exporters');
  });
});

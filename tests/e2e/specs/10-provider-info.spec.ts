import { expect, shot, test } from '../helpers/fixtures';

const S = '10-provider-info';

test.describe('Provider Info', () => {
  test('versions and extensions of all APIs', async ({ page, openApp }) => {
    await openApp('/provider');
    await expect(page.getByTestId('page-title')).toHaveText('Provider Info');
    const versions = page.getByTestId('card-versions');
    await expect(versions.getByText('Reachable')).toHaveCount(4);
    await expect(page.getByTestId('card-extensions')).toContainText('extraroute');
    await shot(page, S, '01-overview');
  });

  test('checks an extension', async ({ page, openApp }) => {
    await openApp('/provider');
    await page.getByTestId('check-extraroute').click();
    await expect(page.getByTestId('extension-check-result')).toContainText('is supported');
    await shot(page, S, '02-extension-checked');
  });

  test('load balancer service: providers, quotas, unsupported collections', async ({ page, openApp }) => {
    await openApp('/provider');
    await expect(page.getByTestId('card-lb-providers')).toContainText('ovn');
    await expect(page.getByTestId('card-lb-quotas')).toContainText('Unlimited');
    await expect(page.getByTestId('card-lb-unsupported')).toContainText('L7 policies');
    await page.getByTestId('card-lb-unsupported').scrollIntoViewIfNeeded();
    await shot(page, S, '04-lb-service');
  });

  test('load balancer API disabled', async ({ page, openApp }) => {
    await openApp('/provider', { scenario: 'no-lb' });
    await expect(page.getByTestId('card-versions')).toContainText('Disabled');
    await expect(page.getByTestId('ovn-nav')).not.toContainText('Load Balancers');
    await shot(page, S, '03-lb-disabled');
  });
});

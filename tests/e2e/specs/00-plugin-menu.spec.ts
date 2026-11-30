import { expect, shot, test } from '../helpers/fixtures';

const S = '00-plugin-menu';

test.describe('WebAdmin integration: Network -> OVN', () => {
  test('adds OVN to the Network menu and opens the UI with the SSO token', async ({ page, openWebAdmin }) => {
    await openWebAdmin();
    expect(await page.evaluate(() => (window as any).__harness.errors)).toEqual([]);

    await page.getByTestId('menu-network').click();
    const ovn = page.getByTestId('menu-ovn');
    await expect(ovn).toHaveText('OVN');
    await shot(page, S, '01-network-menu-with-ovn');

    await ovn.click();
    const frame = page.frameLocator('[data-testid="place-ovn"]');
    await expect(frame.getByTestId('page-title')).toHaveText('Dashboard');
    // embedded: no own masthead / logout
    await expect(frame.getByTestId('logout')).toHaveCount(0);
    await expect(page).toHaveURL(/#ovn$/);
    await shot(page, S, '02-ovn-place-opened');

    const msgs = await page.evaluate(() => (window as any).__harness.messages);
    expect(msgs.some((m: any) => m.type === 'ovn-ui:ready' && m.allowed)).toBe(true);
  });

  test('opens directly by history token #ovn', async ({ page, openWebAdmin }) => {
    await openWebAdmin({ place: 'ovn' });
    const frame = page.frameLocator('[data-testid="place-ovn"]');
    await frame.getByTestId('ovn-nav').getByRole('link', { name: 'Provider Info' }).click();
    await expect(frame.getByTestId('page-title')).toHaveText('Provider Info');
    await expect(frame.getByTestId('card-extensions')).toContainText('extraroute');
    await shot(page, S, '03-ovn-provider-info-embedded');
  });

  test('uses the WebAdmin locale', async ({ page, openWebAdmin }) => {
    await openWebAdmin({ place: 'ovn', locale: 'ru_RU' });
    const frame = page.frameLocator('[data-testid="place-ovn"]');
    await expect(frame.getByTestId('page-title')).toHaveText('Обзор');
    await shot(page, S, '04-ovn-locale-ru');
  });
});

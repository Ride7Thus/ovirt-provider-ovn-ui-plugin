import { expect, shot, test, UI_PATH } from '../helpers/fixtures';

const S = '11-auth';

test.describe('standalone login (Identity API POST /tokens)', () => {
  test('login form, failure and success', async ({ page }) => {
    await page.goto(`${UI_PATH}?noanim=1`);
    await expect(page.getByTestId('login-card')).toBeVisible();
    await shot(page, S, '01-login-form');

    await page.getByLabel('Password').fill('wrong');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toContainText('invalid user name or password');
    await shot(page, S, '02-login-failed');

    await page.getByLabel('Password').fill('secret');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('page-title')).toHaveText('Dashboard');
    await shot(page, S, '03-logged-in');

    await page.getByTestId('logout').click();
    await expect(page.getByTestId('login-card')).toBeVisible();
  });

  test('login form in Russian', async ({ page }) => {
    await page.goto(`${UI_PATH}?noanim=1&locale=ru_RU`);
    await expect(page.getByTestId('login-submit')).toHaveText('Войти');
    await shot(page, S, '04-login-form-ru');
  });
});

test.describe('embedded without WebAdmin', () => {
  test('shows an error when no SSO token arrives', async ({ page }) => {
    await page.clock.install();
    await page.goto(`${UI_PATH}?noanim=1&embedded=1`);
    await expect(page.getByTestId('auth-waiting')).toBeVisible();
    await page.clock.runFor(9000);
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await shot(page, S, '05-embedded-no-token');
  });
});

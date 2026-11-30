import { expect, shot, test } from '../helpers/fixtures';
import { injectFault, newSession } from '../helpers/mock';

const S = '12-errors';

test.describe('provider errors', () => {
  test('shows the provider error message with retry', async ({ page, openApp }) => {
    const token = await newSession();
    await injectFault(token, 'network:listExtensions', 500, "Internal error: 'ovsdbapp' connection to OVN NB lost", 2); // the UI retries 5xx once
    await openApp('/provider', { token });
    const alert = page.getByTestId('card-extensions').getByTestId('error-alert');
    await expect(alert).toContainText('connection to OVN NB lost');
    await expect(alert).toContainText('Error 500');
    await shot(page, S, '01-provider-error-500');
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('card-extensions')).toContainText('extraroute');
  });
});

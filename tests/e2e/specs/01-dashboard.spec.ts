import { expect, shot, test } from '../helpers/fixtures';

const S = '01-dashboard';

test.describe('Dashboard', () => {
  test('tiles, IP usage, attention list, services, load balancers', async ({ page, openApp }) => {
    await openApp('/dashboard');
    await expect(page.getByTestId('tile-networks')).toContainText('7');
    await expect(page.getByTestId('tile-vms')).toContainText('12');
    await expect(page.getByTestId('tile-lbs')).toContainText('3');
    const warnings = page.getByTestId('card-warnings');
    await expect(warnings).toContainText('Load balancer db-lb is DEGRADED');
    await expect(warnings).toContainText('Router lab-router is disabled');
    await expect(warnings).toContainText('Network staging has no subnet');
    await expect(page.getByTestId('card-lb-status')).toContainText('DEGRADED');
    await expect(page.getByTestId('card-ip-usage')).toContainText('web-subnet');
    await expect(page.getByTestId('app-version')).toContainText('OVN UI version0.1.0-test');
    await expect(page.getByTestId('app-version')).toContainText('Build1a2b3c4, 2026-11-29 10:00 UTC');
    await expect(page.getByTestId('topology-canvas')).toHaveAttribute('data-ready', 'true');
    await shot(page, S, '01-overview');
  });

  test('attention items link to the resource', async ({ page, openApp }) => {
    await openApp('/dashboard');
    await page.getByTestId('card-warnings').getByRole('link', { name: /db-lb is DEGRADED/ }).click();
    await expect(page.getByTestId('page-title')).toHaveText('db-lb');
    await expect(page.getByTestId('lb-status-tree')).toBeVisible();
  });

  test('empty provider', async ({ page, openApp }) => {
    await openApp('/dashboard', { scenario: 'empty' });
    await expect(page.getByTestId('tile-networks')).toContainText('0');
    await expect(page.getByTestId('card-warnings')).toContainText('Nothing needs attention');
    await expect(page.getByTestId('topology-canvas')).toHaveAttribute('data-ready', 'true');
    await shot(page, S, '02-empty');
  });

  test('load balancer API disabled', async ({ page, openApp }) => {
    await openApp('/dashboard', { scenario: 'no-lb' });
    await expect(page.getByTestId('tile-lbs')).toHaveCount(0);
    await expect(page.getByTestId('card-lb-status')).toContainText('Load Balancer API disabled');
    await expect(page.getByTestId('topology-canvas')).toHaveAttribute('data-ready', 'true');
    await shot(page, S, '03-no-lb');
  });

  test('in Russian', async ({ page, openApp }) => {
    await openApp('/dashboard', { locale: 'ru_RU' });
    await expect(page.getByTestId('page-title')).toHaveText('Обзор');
    await expect(page.getByTestId('card-warnings')).toContainText('Требует внимания');
    await expect(page.getByTestId('topology-canvas')).toHaveAttribute('data-ready', 'true');
    await shot(page, S, '04-overview-ru');
  });
});

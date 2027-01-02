import type { Page } from '@playwright/test';
import { dialog, expect, selectByText, shot, test } from '../helpers/fixtures';

const S = '09-topology';

async function ready(page: Page) {
  await expect(page.getByTestId('topology-canvas').first()).toHaveAttribute('data-ready', 'true');
}

/** Clicks a node of the cytoscape canvas by its label (the test hook of ?noanim=1). */
async function tapNode(page: Page, label: string) {
  await page.evaluate((l) => {
    const cy = (window as any).__ovnCy;
    const n = cy.nodes().filter((x: any) => x.data('label') === l)[0];
    if (!n) throw new Error(`no node ${l}`);
    n.emit('tap');
  }, label);
}

const visibleLabels = (page: Page) => page.evaluate(() => (window as any).__ovnCy.nodes().map((n: any) => n.data('label')) as string[]);

test.describe('Topology', () => {
  test('whole network', async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    const labels = await visibleLabels(page);
    for (const l of ['external-flat', 'edge-router', 'web-tier', 'web-01', 'db-lb', '198.51.100.50', 'reserved-vip']) expect(labels).toContain(l);
    await expect(page.getByTestId('topology-legend')).toContainText('Load balancer');
    await shot(page, S, '01-overview');
  });

  test('select a VM: details and its way to the outside', async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    await tapNode(page, 'web-01');
    const panel = page.getByTestId('topology-panel');
    await expect(panel).toContainText('203.0.113.21');
    await expect(panel).toContainText('Production');
    await expect(page).toHaveURL(/focus=vm/);
    await shot(page, S, '02-vm-selected');
    await panel.getByRole('link', { name: 'nic1' }).click();
    await expect(page.getByTestId('page-title')).toHaveText('nic1');
  });

  test('select a load balancer and a router', async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    await tapNode(page, 'db-lb');
    await expect(page.getByTestId('topology-panel')).toContainText('DEGRADED');
    await expect(page.getByTestId('topology-panel')).toContainText('db-01');
    await shot(page, S, '03-lb-selected');
    await tapNode(page, 'core-router');
    await expect(page.getByTestId('topology-panel')).toContainText('198.51.100.2');
    await shot(page, S, '04-router-selected');
  });

  test('link two routers from the router panel', async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    await tapNode(page, 'edge-router');
    const panel = page.getByTestId('topology-panel');
    await expect(panel).toContainText('Linked routers');
    await panel.getByTestId('topo-link-router').click();
    const d = dialog(page, 'link-router');
    await selectByText(d.locator('#link-peer'), 'core-router');
    await d.getByTestId('dialog-ok').click();
    await expect(panel.getByTestId('topo-link-core-router')).toContainText('10.255.0.2', { timeout: 15_000 });
    await ready(page);
    expect(await visibleLabels(page)).toContain('transit-edge-router-core-router');
    await shot(page, S, '13-routers-linked');
  });

  test('filters: one router, only with floating IP, without LBs and FIPs', async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    await selectByText(page.locator('#topo-router'), 'core-router');
    await ready(page);
    let labels = await visibleLabels(page);
    expect(labels).toContain('db-01');
    expect(labels).not.toContain('web-01');
    await shot(page, S, '05-filter-router');

    await page.locator('#topo-router').selectOption('');
    await page.locator('#topo-only-fip').check();
    await ready(page);
    labels = await visibleLabels(page);
    expect(labels).toContain('bastion');
    expect(labels).not.toContain('web-03');
    await shot(page, S, '06-filter-only-fip');

    await page.locator('#topo-only-fip').uncheck();
    await page.locator('#topo-lb').uncheck();
    await page.locator('#topo-fip').uncheck();
    await ready(page);
    labels = await visibleLabels(page);
    expect(labels).not.toContain('web-lb');
    expect(labels).not.toContain('203.0.113.21');
    await shot(page, S, '07-filter-no-lb-no-fip');
  });

  test('search by IP', async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    await page.getByTestId('topology-search').locator('input').fill('10.10.3');
    const matched = await page.evaluate(() => (window as any).__ovnCy.nodes('.match').map((n: any) => n.data('label')));
    expect(matched).toEqual(expect.arrayContaining(['db-tier', 'db-01', 'db-02', 'db-lb']));
    await shot(page, S, '08-search');
  });

  test('zoom shows addresses on the links; export; re-layout', async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    await page.getByTestId('topo-zoom-in').click();
    await page.getByTestId('topo-zoom-in').click();
    await page.getByTestId('topo-zoom-in').click();
    await shot(page, S, '09-zoomed');
    const png = page.waitForEvent('download');
    await page.getByTestId('topo-png').click();
    expect((await png).suggestedFilename()).toBe('ovn-topology.png');
    const svg = page.waitForEvent('download');
    await page.getByTestId('topo-svg').click();
    expect((await svg).suggestedFilename()).toBe('ovn-topology.svg');

    await page.evaluate(() => {
      const cy = (window as any).__ovnCy;
      const n = cy.nodes().filter((x: any) => x.data('label') === 'bastion')[0];
      n.position({ x: n.position('x') + 300, y: n.position('y') });
      n.emit('dragfree');
    });
    expect(await page.evaluate(() => localStorage.getItem('ovn-ui.topology.positions'))).toContain('vm:');
    await page.getByTestId('topo-relayout').click();
    await ready(page);
    expect(await page.evaluate(() => localStorage.getItem('ovn-ui.topology.positions'))).toBeNull();
  });

  test('empty provider', async ({ page, openApp }) => {
    await openApp('/topology', { scenario: 'empty' });
    await ready(page);
    expect(await visibleLabels(page)).toEqual([]);
    await shot(page, S, '10-empty');
  });

  test('mini topology on the dashboard opens the node', async ({ page, openApp }) => {
    await openApp('/dashboard');
    await ready(page);
    await tapNode(page, 'edge-router');
    await expect(page.getByTestId('page-title')).toHaveText('Topology');
    await expect(page.getByTestId('topology-panel')).toContainText('203.0.113.10');
  });

  test('hide VMs, hide one node and show it again', { tag: '@browsers' }, async ({ page, openApp }) => {
    await openApp('/topology');
    await ready(page);
    await page.locator('#topo-vms').uncheck();
    await ready(page);
    let labels = await visibleLabels(page);
    expect(labels).not.toContain('web-01');
    expect(labels).toContain('web-tier');
    await shot(page, S, '11-filter-no-vms');
    await page.locator('#topo-vms').check();
    await ready(page);

    await tapNode(page, 'db-lb');
    await page.getByTestId('topo-hide').click();
    await ready(page);
    labels = await visibleLabels(page);
    expect(labels).not.toContain('db-lb');
    await expect(page.getByTestId('topo-unhide')).toHaveText('Show hidden (1)');
    await shot(page, S, '12-node-hidden');
    await page.reload();
    await ready(page);
    expect(await visibleLabels(page)).not.toContain('db-lb');
    await page.getByTestId('topo-unhide').click();
    await ready(page);
    expect(await visibleLabels(page)).toContain('db-lb');
    await expect(page.getByTestId('topo-unhide')).toHaveCount(0);
  });
});

// Playwright fixtures: open the UI or the fake WebAdmin with a fresh mock
// session; contractGuard fails every test whose traffic (requests or mock
// answers) is outside the contracts. shot() takes the review screenshots:
// windows grow for scrolling dialogs and pages, toasts are hidden over
// dialogs and graphs fit their containers right before the shot. A tooltip
// to show is hovered last (opts.hover): resizing the window may drop it.
// settle() waits for network idle at most 10 s: Firefox sometimes never
// reports it; the tests' own expectations wait for the content anyway.
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { callLog, newSession, type Scenario } from './mock';

export const UI_PATH = '/ovirt-provider-ovn-ui/';

export interface OpenOptions {
  scenario?: Scenario;
  locale?: 'en_US' | 'ru_RU';
  /** reuse an existing mock session */
  token?: string;
}

interface Fixtures {
  /** Opens the standalone UI at a hash route with a fresh mock session; returns the token. */
  openApp: (route: string, opts?: OpenOptions) => Promise<string>;
  /** Opens the fake WebAdmin with the plugin; returns the token. */
  openWebAdmin: (opts?: OpenOptions & { place?: string }) => Promise<string>;
  /** tokens of the mock sessions this test uses */
  tokens: string[];
  contractGuard: void;
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
}

export const test = base.extend<Fixtures>({
  tokens: async ({}, use) => {
    await use([]);
  },
  openApp: async ({ page, tokens }, use) => {
    await use(async (route, opts = {}) => {
      const token = opts.token ?? (await newSession(opts.scenario ?? 'default'));
      tokens.push(token);
      await page.addInitScript((t) => sessionStorage.setItem('ovn-ui.token', t), token);
      const locale = opts.locale ? `&locale=${opts.locale}` : '';
      await page.goto(`${UI_PATH}?noanim=1&autorefresh=0${locale}#${route}`);
      await settle(page);
      return token;
    });
  },
  openWebAdmin: async ({ page, tokens }, use) => {
    await use(async (opts = {}) => {
      const token = opts.token ?? (await newSession(opts.scenario ?? 'default'));
      tokens.push(token);
      const q = new URLSearchParams({ token, locale: opts.locale ?? 'en_US' });
      await page.goto(`/ovirt-engine/webadmin/?${q}${opts.place ? `#${opts.place}` : ''}`);
      await page.waitForFunction(() => (window as unknown as { __harness?: { ready?: boolean } }).__harness?.ready === true);
      await settle(page);
      return token;
    });
  },
  contractGuard: [
    async ({ tokens }, use, testInfo) => {
      await use();
      const mine = (await callLog()).violations.filter((v) => v.token && tokens.includes(v.token));
      if (mine.length) {
        testInfo.annotations.push({ type: 'contract-violations', description: JSON.stringify(mine) });
        expect(mine, 'contract violations (requests/responses outside contracts/*.yaml)').toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect };

/**
 * Screenshot for visual review, stored as screenshots/<section>/<name>.png and
 * compared with the committed file (`make screenshots` re-takes them).
 */
export async function shot(page: Page, section: string, name: string, opts: { fullPage?: boolean; tall?: boolean; hover?: Locator } = {}) {
  const hasDialog = (await page.getByRole('dialog').count()) > 0;
  const scrolls = await page.evaluate(() =>
    [...document.querySelectorAll('.pf-v5-c-modal-box__body')].some((e) => e.scrollHeight > e.clientHeight + 1),
  );
  const mainOverflow = await page.evaluate(() => {
    const m = document.querySelector('.pf-v5-c-page__main');
    return m ? m.scrollHeight - m.clientHeight : 0;
  });
  const tall = opts.tall ?? scrolls;
  const size = page.viewportSize();
  let height = size?.height ?? 900;
  if (tall) height = Math.max(height, 1400);
  if (!hasDialog && mainOverflow > 0) height = Math.min(3000, height + mainOverflow);
  const resized = !!size && height !== size.height;
  if (resized) await page.setViewportSize({ width: size!.width, height });
  const hide = hasDialog ? await page.addStyleTag({ content: '[data-testid="toasts"] { display: none !important; }' }) : null;
  await settle(page);
  await page.evaluate(() => (window as unknown as { __ovnRefit?: Set<() => void> }).__ovnRefit?.forEach((f) => f()));
  if (opts.hover) {
    await opts.hover.hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
  }
  await expect(page).toHaveScreenshot([section, `${name}.png`], { fullPage: opts.fullPage ?? true });
  await hide?.evaluate((el) => (el as Element).remove());
  if (resized) await page.setViewportSize(size!);
}

/** Screenshot of a frame's page (e.g. the UI inside the WebAdmin iframe) is just the page shot. */
export { settle };

/** Selects a row of a list by a text it contains (clicks outside the name link). */
export async function selectRow(page: Page, listId: string, text: string | RegExp) {
  const row = page.getByTestId(`list-${listId}`).getByRole('row').filter({ hasText: text }).first();
  await row.locator('td').last().click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  return row;
}

/** A dialog by id (PF puts data-testid on the modal body, so match the whole dialog containing it). */
export function dialog(page: Page, id: string) {
  return page.getByRole('dialog').filter({ has: page.getByTestId(`dialog-${id}`) });
}

/** Selects the first <option> whose text contains `text`. */
export async function selectByText(select: import('@playwright/test').Locator, text: string) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

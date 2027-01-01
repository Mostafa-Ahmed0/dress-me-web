// THROWAWAY: where Safari's engine freezes around the Plan screen, and what stops that.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const QA = (f: string) => fileURLToPath(new URL(`../test/qa-images/${f}`, import.meta.url));
const AXE = readFileSync(fileURLToPath(new URL('../node_modules/axe-core/axe.min.js', import.meta.url)), 'utf8');
test.describe.configure({ retries: 0, timeout: 80_000 });
const CSS: Record<string, string> = {
  asis: '',
  nocv: '.outfit-card, .grid .thumb, .sorting li { content-visibility: visible !important; }',
  noblur: '*, ::before, ::after { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }',
  novt: '',
};
const pieces: [string, string, number][] = [['01_navy_jumper_light', 'SWEATER', 0xff1b2a4a], ['02_white_shirt_dark', 'SHIRT', 0xfff5f5f5], ['03_tan_chinos_light', 'CHINOS', 0xffc19a6b], ['04_jeans_wood', 'JEANS', 0xff3b5b85], ['05_black_shoes_light', 'SNEAKERS', 0xff222222], ['06_camel_coat_dark', 'COAT', 0xffc19a6b]];
const daily = (start: string) => ({ daily: { time: Array.from({ length: 7 }, (_, i) => new Date(Date.parse(start) + i * 86_400_000).toISOString().slice(0, 10)), weather_code: [3, 61, 0, 3, 71, 2, 0], temperature_2m_min: [7, 6, 8, 5, -2, 9, 10], temperature_2m_max: [13, 11, 16, 12, 2, 17, 19], precipitation_probability_max: [40, 80, 0, 10, 60, 5, 0] } });
async function look(page: Page) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.waitForTimeout(500);
    await page.screenshot({ fullPage: true });
    await page.evaluate(AXE);
    await page.evaluate(() => (window as unknown as { axe: typeof import('axe-core') }).axe.run({ runOnly: ['wcag2a', 'best-practice'] }));
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
}
const VARIANTS = ['novt', 'noblur'];
for (let n = 1; n <= 7; n++) for (const variant of VARIANTS)
  test(`${variant} ${n}`, async ({ browser }) => {
    const context = await browser.newContext({ ...test.info().project.use, viewport: { width: 360, height: 780 }, serviceWorkers: 'block', bypassCSP: true });
    const page = await context.newPage();
    let at = 'start';
    const steps: string[] = [];
    const began = Date.now();
    const step = async (name: string, f: () => Promise<unknown>) => { at = name; await f(); steps.push(`${name}@${Date.now() - began}`); };
    try {
      await context.route('https://api.open-meteo.com/**', (r) => r.fulfill({ json: daily(new URL(r.request().url()).searchParams.get('start_date') ?? '2027-01-01'), headers: { 'access-control-allow-origin': '*' } }));
      if (variant === 'novt') await page.addInitScript(() => { delete (Document.prototype as unknown as { startViewTransition?: unknown }).startViewTransition; });
      await page.goto('./#/profile');
      if (CSS[variant]) await page.addStyleTag({ content: CSS[variant] });
      const images = Object.fromEntries(pieces.map(([f]) => [f, 'data:image/png;base64,' + readFileSync(QA(f + '.png')).toString('base64')]));
      const items = pieces.map(([f, category, argb], k) => ({ id: k + 1, imageId: f, category, colors: [{ argb, proportion: 1 }], createdAt: k }));
      const outfits = [{ id: 1, name: null, itemIds: [2, 3, 5], createdAt: 1 }, { id: 2, name: 'Friday', itemIds: [2, 4, 5], createdAt: 2 }];
      const profile = { onboardingComplete: true, location: { name: 'London', latitude: 51.5, longitude: -0.1 } };
      await page.getByTestId('import-input').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'wardrobe-match-backup', version: 2, exportedAt: '', profile, items, images, outfits, wears: [], ratings: [] })) });
      await expect(page.getByText(/Backup restored/)).toBeVisible();
      const tab = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Plan' });
      await tab.click();
      for (let k = 1; k <= 4; k++) {
        await step(`trip${k}`, () => page.getByRole('button', { name: 'Plan a trip' }).click());
        await step(`outfits${k}`, async () => { await page.getByRole('button', { name: 'Plan outfits' }).click(); await expect(page.getByRole('heading', { name: /^Pack \d+ pieces$/ })).toBeVisible(); });
        if (k % 2) await step(`look-trip${k}`, () => look(page));
        await step(`back${k}`, () => page.getByRole('button', { name: 'Back', exact: true }).first().click());
        await step(`tab${k}`, () => tab.click());
        await step(`week${k}`, async () => { await page.getByRole('button', { name: /(Plan|See) my week/ }).click(); await expect(page.locator('[data-testid="week-day"] .outfit-card')).toHaveCount(7); });
        if (k % 2) await step(`look-week${k}`, () => look(page));
        await step(`another${k}`, () => page.getByTestId('week-day').nth(1).getByRole('button', { name: 'Show another' }).click());
        await step(`home${k}`, () => page.getByRole('button', { name: 'Back', exact: true }).first().click());
      }
      console.log(`RESULT ${variant} ${n} ok ${Date.now() - began}`);
    } catch (e) {
      console.log(`RESULT ${variant} ${n} STOPPED at ${at} ${Date.now() - began} ${steps.slice(-3).join(' ')} ${String(e).slice(0, 120).replace(/\n/g, ' ')}`);
      throw e;
    } finally {
      await Promise.race([context.close(), new Promise((r) => setTimeout(r, 3000))]);
    }
  });

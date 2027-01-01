import { test, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const sh = (c: string) => { try { return execSync(c, { encoding: 'utf8' }).trim(); } catch (e) { return String(e).slice(0, 100); } };
const top = () => sh(`ps -eo rss,comm --sort=-rss | head -4 | awk '{printf "%s %dM; ", $2, $1/1024}'`);
const SEED = fileURLToPath(new URL('./seed.json', import.meta.url));
const VARIANTS: Record<string, (p: Page) => Promise<unknown>> = {
  base: async () => {},
  noTransitions: (p) => p.addInitScript(() => { delete (Document.prototype as never as Record<string, unknown>).startViewTransition; }),
  reducedMotion: (p) => p.emulateMedia({ reducedMotion: 'reduce' }),
  noBlur: (p) => p.addInitScript(() => addEventListener('DOMContentLoaded', () => { const s = new CSSStyleSheet(); s.replaceSync('*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;filter:none!important;mask:none!important;-webkit-mask:none!important}'); document.adoptedStyleSheets = [s]; })),
  noPhotos: (p) => p.addInitScript(() => { Object.defineProperty(HTMLImageElement.prototype, 'src', { set() {}, get() { return ''; } }); }),
  gc: async () => {},
  still: async () => {},
};
test.skip(({ browserName }) => browserName !== 'webkit', 'experiment');
for (const [name, prepare] of Object.entries(VARIANTS)) test(name, async ({ browser }) => {
  const c = await browser.newContext({ ...test.info().project.use, viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
  const page = await c.newPage();
  await prepare(page);
  await c.route('https://**', (r) => r.abort());
  await page.goto('./#/profile');
  await page.getByTestId('import-input').setInputFiles(SEED);
  await page.waitForTimeout(1500);
  const replace = page.getByRole('alertdialog').getByRole('button', { name: 'Replace' });
  if (await replace.isVisible()) await replace.click();
  await page.waitForTimeout(25_000); // backgrounds
  console.log('MEM', name, 'start', top(), await page.evaluate(() => 'startViewTransition' in document));
  const go = async (h: string) => { await page.evaluate((x) => { location.hash = '#/' + x; }, h); await page.waitForTimeout(700); };
  for (let round = 1; round <= 4; round++) {
    for (let i = 0; i < 3; i++) for (const h of ['today', 'wardrobe', 'item/1', 'plan', 'suggestions']) await (name === 'still' ? page.waitForTimeout(700) : go(h));
    if (name === 'gc') await page.requestGC();
    await page.waitForTimeout(1500);
    console.log('MEM', name, round * 15, top());
  }
  await c.close();
});

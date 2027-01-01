import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
test('probe', async ({ page }) => {
  test.setTimeout(400_000);
  page.setDefaultTimeout(5000);
  await page.route(/open-meteo/, (r) => r.abort());
  await page.goto('./#/profile');
  await page.getByTestId('import-input').setInputFiles(fileURLToPath(new URL('./probe.json', import.meta.url)));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click().catch(() => undefined);
  await page.waitForTimeout(3000);
  await page.evaluate(() => { location.hash = '#/wardrobe'; });
  await page.evaluate(() => {
    const w = window as unknown as { log: string[] };
    w.log = [];
    const t0 = performance.now();
    const say = (s: string) => w.log.push(`${Math.round(performance.now() - t0)} ${s}`);
    const name = (n: EventTarget | null) => n instanceof Element ? `${n.tagName}.${n.getAttribute('class') ?? ''}[${(n.closest('button')?.getAttribute('aria-label') ?? n.closest('button')?.textContent ?? '').slice(0, 20)}]` : String(n);
    for (const e of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'pointercancel', 'touchstart', 'touchend', 'scroll', 'hashchange', 'focusin'])
      window.addEventListener(e, (x) => say(`${e} ${name(x.target)} ${'clientX' in x ? `${(x as MouseEvent).clientX},${(x as MouseEvent).clientY}` : ''}`), true);
    new MutationObserver((l) => { for (const m of l) for (const [k, ns] of [['+', m.addedNodes], ['-', m.removedNodes]] as const) ns.forEach((n) => n instanceof Element && say(`${k}${n.tagName}.${n.getAttribute('class')}`)); }).observe(document.body, { childList: true, subtree: true });
  });
  const sort = page.getByRole('button', { name: /^Sort, currently/ });
  const grid = page.locator('.grid .thumb');
  let bad = 0;
  for (let k = 0; k < 50; k++) {
    await sort.click();
    const several = page.getByRole('menuitem', { name: 'Select several' });
    if (!(await several.click().then(() => true, () => false))) {
      bad++;
      console.log(`LOST ${k}\n` + (await page.evaluate(() => (window as unknown as { log: string[] }).log.slice(-60))).join('\n'));
      await sort.click();
      await several.click();
    }
    await page.evaluate(() => { (window as unknown as { log: string[] }).log.length = 0; });
    await grid.nth(0).click();
    await grid.nth(1).click();
    await page.getByRole('button', { name: 'Change 2 items' }).click();
    await page.getByRole('dialog').getByRole('button', { name: k % 2 ? 'Any season' : 'Winter' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  }
  console.log('LOST IN ALL', bad);
  expect(bad).toBe(0);
});

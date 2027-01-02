import { expect, test, type Page } from '@playwright/test';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const QA = (f: string) => fileURLToPath(new URL(`../test/qa-images/${f}`, import.meta.url));
const SHOTS = (f: string) => fileURLToPath(new URL(`../qa/screenshots/${f}`, import.meta.url));

const AXE = readFileSync(fileURLToPath(new URL('../node_modules/axe-core/axe.min.js', import.meta.url)), 'utf8');

const FORECAST = {
  current: { temperature_2m: 11.4, apparent_temperature: 9.8, precipitation: 0, weather_code: 3, wind_speed_10m: 14.2 },
  hourly: { precipitation_probability: [10, 20, 35, 40, 30, 20, 10, 5, 5, 0, 0, 0] },
  daily: { temperature_2m_min: [7.1], temperature_2m_max: [13.0], precipitation_probability_max: [40] },
};
let warmer = 0;
/** Seven days for the trip and week planners, starting on the first day asked for. */
const DAILY = (start: string) => ({
  daily: {
    time: Array.from({ length: 7 }, (_, i) => new Date(Date.parse(start) + i * 86_400_000).toISOString().slice(0, 10)),
    weather_code: [3, 61, 0, 3, 71, 2, 0], temperature_2m_min: [7, 6, 8, 5, -2, 9, 10].map((t) => t + warmer), temperature_2m_max: [13, 11, 16, 12, 2, 17, 19].map((t) => t + warmer),
    precipitation_probability_max: [40, 80, 0, 10, 60, 5, 0],
  },
});
const GEO = {
  results: [
    { name: 'London', latitude: 51.50853, longitude: -0.12574, admin1: 'England', country: 'United Kingdom', country_code: 'GB' },
    { name: 'London', latitude: 42.98339, longitude: -81.23304, admin1: 'Ontario', country: 'Canada', country_code: 'CA' },
  ],
};

/** Only Chromium can be tested with the service worker: it bypasses the fake weather in the others. */
const OFFLINE_APP = () => test.info().project.name === 'pixel5';
const requests: string[] = [];
let weatherDown = false;
const blocked: string[] = []; // by the content security policy

async function mockOpenMeteo(page: Page) {
  await page.context().route('https://api.open-meteo.com/**', (r) => {
    requests.push(r.request().url());
    if (weatherDown) return r.abort('internetdisconnected');
    const start = new URL(r.request().url()).searchParams.get('start_date');
    return r.fulfill({ json: start ? DAILY(start) : FORECAST, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.context().route('https://geocoding-api.open-meteo.com/**', (r) => {
    requests.push(r.request().url());
    return r.fulfill({ json: GEO, headers: { 'access-control-allow-origin': '*' } });
  });
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(250);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.waitForTimeout(test.info().project.name === 'safari' ? 900 : 300); // colours fade when the scheme changes
    await page.screenshot({ path: SHOTS(`${name}_${scheme}.png`), fullPage: true });
    if (test.info().project.name === 'firefox') continue; // the checker crashes Playwright's Firefox; the page is the same
    expect(await page.evaluate(() => {
      const el = document.querySelector('main')!;
      return getComputedStyle(el).transitionDuration.split(',').every((d) => parseFloat(d) === 0);
    }), 'with reduced motion nothing fades, not even for a moment').toBe(true);
    await page.evaluate(AXE);
    const found = await page.evaluate(() => (window as unknown as { axe: typeof import('axe-core') }).axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      rules: { 'target-size': { enabled: false } }, // counts controls that the sticky footer covers until one scrolls
    }));
    expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${name} (${scheme}): accessibility`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' }); // everything else runs with motion
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${name}: no horizontal scroll at 360px`).toBeLessThanOrEqual(0);
}

/** Every picture is refused as on a full device, until [full] is false or the page is loaded again. */
const deviceFull = (page: Page, full: boolean) => page.evaluate((on) => {
  const store = IDBObjectStore.prototype as IDBObjectStore & { whole?: IDBObjectStore['put'] };
  const put = (store.whole ??= store.put);
  store.put = on ? function (this: IDBObjectStore, ...a) {
    if (this.name === 'images') throw new DOMException('', 'QuotaExceededError');
    return put.apply(this, a);
  } : put;
}, full);

async function nav(page: Page, label: string) {
  // Sub-screens (item, match, add) have no bottom bar: go back up with the Back button first.
  for (let i = 0; i < 5 && !(await page.getByRole('navigation', { name: 'Main' }).isVisible()); i++) {
    const button = await page.getByRole('button', { name: 'Back', exact: true }).first().elementHandle({ timeout: 1000 }).catch(() => null);
    if (!button) continue; // between two screens: look again
    try {
      await button.click();
    } catch (e) {
      if (await button.evaluate((b) => b.isConnected)) throw e;
      continue; // an earlier change of screen was still on its way: look again
    }
    await page.waitForFunction((b) => !b.isConnected, button); // the next screen is there
  }
  const tab = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'page');
}

/** What one sees after a tap on the name of an outfit on Today. */
/** Where the app has skipped "What are these?" because it knows: back to that question. */
async function otherwise(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toBeVisible();
  const back = dialog.getByRole('button', { name: 'Something else' });
  if (await back.isVisible()) await back.click();
}
async function details(page: Page, card = page.locator('.stage').first()) {
  await card.getByRole('button', { name: /, details$/ }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  return { sheet, close: async () => { await sheet.getByRole('button', { name: 'Close' }).click(); await expect(page.locator('.leaving')).toHaveCount(0); } };
}

test.describe.serial('Wardrobe Match on a phone', () => {
  let page: Page;

  test.afterEach(async () => {
    if (test.info().status === test.info().expectedStatus) return;
    console.log('What happened before it failed: ' + test.info().title + '\n' + (await page.evaluate(() => [`now ${Math.round(performance.now())}`, ...(window as unknown as { log: string[] }).log.slice(-90)]).catch(() => ['the page is gone'])).join('\n'));
  });
  test.beforeAll(async ({ browser }) => {
    // Pixel 5 emulation (mobile UA, touch, DPR 2.75) at the narrowest supported width, 360 px.
    const context = await browser.newContext({ ...test.info().project.use, viewport: { width: 360, height: 780 }, serviceWorkers: OFFLINE_APP() ? 'allow' : 'block', acceptDownloads: true });
    page = await context.newPage();
    await mockOpenMeteo(page);
    // Safari's engine has twice lost a tap on a slow machine (and not in the 50 tries after that): this tells what happened.
    await page.addInitScript(() => {
      const w = window as unknown as { log: string[] };
      w.log = [];
      const t0 = performance.now();
      const say = (x: string) => { w.log.push(`${Math.round(performance.now() - t0)} ${x}`); if (w.log.length > 400) w.log.splice(0, 200); };
      const name = (n: EventTarget | null) => n instanceof Element ? `${n.tagName}.${n.getAttribute('class') ?? ''}[${(n.closest('button')?.getAttribute('aria-label') ?? n.closest('button')?.textContent ?? '').slice(0, 24)}]` : String(n);
      for (const e of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'pointercancel', 'touchstart', 'scroll', 'hashchange', 'focusin', 'visibilitychange', 'online', 'storage'])
        window.addEventListener(e, (x) => say(`${e} ${name(x.target)} ${'clientX' in x ? `${(x as MouseEvent).clientX},${(x as MouseEvent).clientY}` : ''} ${x.isTrusted}`), true);
      new MutationObserver((l) => { for (const m of l) for (const [k, ns] of [['+', m.addedNodes], ['-', m.removedNodes]] as const) ns.forEach((n) => n instanceof Element && say(`${k}${n.tagName}.${n.getAttribute('class')}`)); }).observe(document, { childList: true, subtree: true });
      window.addEventListener('error', (e) => say('ERROR ' + e.message));
    });
    page.on('console', (m) => /Content.Security.Policy/i.test(m.text()) && blocked.push(m.text()));
    await page.goto('./');
  });

  test('empty states have working buttons', async () => {
    await expect(page.getByRole('heading', { name: 'Your first outfit in three steps' })).toBeVisible();
    await shot(page, '02_today_empty');
    await page.getByRole('button', { name: /Set your colours/ }).click();
    await expect(page.getByRole('heading', { name: 'Skin tone' })).toBeVisible();
    await nav(page, 'Wardrobe');
    await expect(page.getByRole('heading', { name: 'Your wardrobe is empty' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Set up my colours' })).toBeVisible();
    await shot(page, '01_wardrobe_empty');
    await nav(page, 'Plan');
    await expect(page.getByRole('heading', { name: 'Plan ahead once you have clothes' })).toBeVisible();
    await shot(page, '25_plan_empty');
    await nav(page, 'Ideas');
    await expect(page.getByRole('heading', { name: 'Add a few items first' })).toBeVisible();
    await shot(page, '03_suggestions_empty');
    await page.getByRole('button', { name: 'Go to Wardrobe' }).click();
    await expect(page).toHaveURL(/#\/wardrobe$/);
    await page.getByRole('button', { name: 'Set up my colours' }).click();
    await expect(page.getByRole('heading', { name: 'Skin tone' })).toBeVisible();
    await expect(page.getByTestId('persist-state')).toBeVisible();
    await shot(page, '04_profile_empty');
    expect(requests.length).toBe(0); // no network before the user picks a place
  });

  test('add 6 items from the gallery with detected colours', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: 'Add your first item' }).click();
    await expect(page.getByRole('button', { name: 'Take photo' })).toBeVisible();
    await shot(page, '05_add_item_source');
    const batch: [string, string, string, string][] = [
      ['01_navy_jumper_light.png', 'navy', 'Top', 'Jumper / pullover / sweater'],
      ['02_white_shirt_dark.png', 'white', 'Top', 'Shirt (button-up)'],
      ['03_tan_chinos_light.png', 'tan', 'Bottom', 'Chinos'],
      ['04_jeans_wood.png', 'denim blue', 'Bottom', 'Jeans'],
      ['05_black_shoes_light.png', 'black', 'Shoes', 'Dress shoes'],
      ['06_camel_coat_dark.png', 'camel', 'Outerwear', 'Coat (wool, trench…)'],
    ];
    await page.getByTestId('gallery-input').setInputFiles(batch.map((b) => QA(b[0])));
    const toSort = page.getByRole('list', { name: 'Photos to sort' });
    const ready = page.getByRole('list', { name: 'Ready to save' });
    for (const [i, [file, colour]] of batch.entries()) await expect(toSort.getByRole('button', { name: new RegExp(`^Photo ${i + 1}, (.*, )?${colour}$`) }), file).toBeVisible();
    await expect(page.getByText('Adding photos')).toHaveCount(0);
    // It looks at the photos meanwhile, and selects those that look alike.
    await expect(page.getByText('Looking at the photos…')).toHaveCount(0, { timeout: 90_000 });
    await expect(toSort.getByRole('button', { name: 'Photo 5, Shoes?, black', exact: true })).toBeVisible();
    const alike = page.getByRole('group', { name: 'Select what looks alike' }).getByRole('button', { name: /^Long sleeves/ });
    await alike.click();
    await expect(toSort.getByRole('button', { name: /^Photo 1,/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(toSort.getByRole('button', { name: /^Photo 4,/ })).toHaveAttribute('aria-pressed', 'false');
    await alike.click();
    await expect(page.getByRole('button', { name: /^Choose kind/ })).toHaveCount(0);
    // Two at once, then one of them corrected.
    await toSort.getByRole('button', { name: /^Photo 3,/ }).click();
    await toSort.getByRole('button', { name: /^Photo 4,/ }).click();
    await shot(page, '32_sort_photos');
    await page.getByRole('button', { name: 'Choose kind (2)' }).click();
    await expect(page.getByRole('heading', { name: 'What are these 2?' })).toBeVisible();
    // As for a single one: first what it is, then which kind of it.
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Jeans', exact: true })).toHaveCount(0);
    await shot(page, '33_choose_kind');
    await dialog.getByRole('button', { name: 'Shoes', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Which kind of shoes?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Something else' }).click();
    await expect(dialog.getByRole('heading', { name: 'What are these 2?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Bottom', exact: true }).click();
    await dialog.getByRole('button', { name: 'Jeans', exact: true }).click();
    await expect(ready.getByRole('button')).toHaveCount(2);
    for (const i of [2, 0, 1, 4, 5]) {
      await page.getByRole('button', { name: new RegExp(`^Photo ${i + 1},`) }).click();
      await page.getByRole('button', { name: 'Choose kind (1)' }).click();
      await otherwise(page);
      await dialog.getByRole('button', { name: batch[i][2], exact: true }).click();
      await dialog.getByRole('button', { name: batch[i][3], exact: true }).click();
    }
    await expect(toSort).toHaveCount(0);
    // The details of one of them, a screen each; the phone's Back leads to the one before, and from the first to the others.
    await ready.getByRole('button', { name: 'Photo 5, Dress shoes, black' }).click();
    await page.getByRole('button', { name: 'Details' }).click();
    await expect(page.getByRole('heading', { name: 'What is it?' })).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByTestId('draft-colours').getByRole('button', { name: 'black, main colour' })).toBeVisible();
    await shot(page, '06_review_black_shoes');
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Which kind of shoes?' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'What is it?' })).toBeVisible();
    await page.goBack();
    await page.getByRole('button', { name: 'Save 6 items' }).click();
    // Home again, where the new clothes are in the outfits already.
    await expect(page).toHaveURL(/#\/today$/);
    const added = page.getByRole('region', { name: 'Just added' });
    await expect(added).toContainText('6 pieces added');
    await expect(page.locator('.outfit-card').first()).toBeVisible();
    await shot(page, '54_just_added');
    await added.getByRole('button', { name: 'Close' }).click();
    await expect(added).toHaveCount(0);
    await nav(page, 'Wardrobe');
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    // The backgrounds go by themselves, while one does something else.
    await expect(page.locator('.grid .cutout img')).toHaveCount(6, { timeout: 90_000 });
    await shot(page, '07_wardrobe_six_items');
  });

  test('item detail and match from an item', async () => {
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    // ...but is cleared by the next navigation.
    await expect(page.locator('.snackbar')).toBeEmpty({ timeout: 1000 });
    await expect(page.getByTestId('item-colours')).toContainText('denim blue');
    await shot(page, '08_item_detail_jeans');
    await page.getByRole('button', { name: 'Match this' }).click();
    await expect(page.getByRole('heading', { name: 'Outfits with this piece' })).toBeVisible();
    await expect(page.getByRole('article', { name: 'Best match' })).toBeVisible();
    const best = page.getByRole('article', { name: 'Best match' });
    await best.getByRole('button', { name: /Better with|What's missing/ }).click();
    await expect(best.getByText(/This outfit would be better with|Nothing to add/)).toBeVisible();
    await shot(page, '09_match_jeans');
  });

  test('coming back returns to the same place, and the room takes the colour of the item', async () => {
    await nav(page, 'Wardrobe');
    const y = () => page.evaluate(() => Math.round(scrollY));
    const tint = () => page.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--tint')));
    const open = () => page.getByRole('button', { name: /^Shirt \(button-up\),/ }).evaluate((e: HTMLElement) => e.click()); // Playwright would scroll first
    await page.evaluate(() => scrollTo(0, 150));
    await expect.poll(y).toBe(150);
    expect(await tint()).toBe(0);
    for (const leave of [() => page.goBack(), () => page.getByRole('button', { name: 'Back', exact: true }).click()]) {
      await open();
      await expect(page.getByTestId('item-colours')).toBeVisible();
      await expect.poll(y).toBe(0);
      await leave();
      await expect(page).toHaveURL(/#\/wardrobe$/);
      await expect.poll(y).toBe(150);
    }
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await expect.poll(tint).toBeGreaterThan(0.3);
    await nav(page, 'Today'); // a tab starts at the top, in the colour of its own first outfit
    await expect.poll(y).toBe(0);
  });

  test('the tabs keep their distance from what the phone has at the bottom', async () => {
    test.skip(test.info().project.name === 'safari', 'an iPhone has its own distance');
    await nav(page, 'Wardrobe');
    // nothing, the line one swipes, three buttons
    for (const [phone, distance] of [[0, 12], [24, 24], [48, 56]]) {
      const got = await page.evaluate((px) => {
        document.documentElement.style.setProperty('--safe-bottom', `${px}px`);
        const at = innerHeight - document.querySelector('.bottom-nav')!.getBoundingClientRect().bottom;
        document.documentElement.style.removeProperty('--safe-bottom');
        return Math.round(at);
      }, phone);
      expect(got, `${phone} px`).toBe(distance);
    }
  });

  test('two quick changes of screen end on the last one', async () => {
    await nav(page, 'Plan');
    await page.evaluate(async () => {
      for (const to of ['wardrobe', 'plan']) {
        location.hash = `#/${to}`;
        await new Promise((r) => addEventListener('hashchange', r, { once: true }));
      }
    });
    await page.waitForTimeout(600);
    await expect(page.getByRole('heading', { name: 'Plan', level: 1 })).toBeVisible();
    // A browser that never gets round to the animation still shows the screen.
    await page.evaluate(() => {
      const real = document.startViewTransition;
      if (!real) return;
      document.startViewTransition = (() => {
        document.startViewTransition = real;
        const never = new Promise(() => undefined);
        return { ready: never, finished: never, updateCallbackDone: never, skipTransition: () => undefined };
      }) as never;
    });
    await nav(page, 'Ideas');
    await expect(page.getByRole('heading', { name: 'Ideas', level: 1 })).toBeVisible();
  });

  test('removes the background on the device, with a preview, and goes back to the photo', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await expect(page.locator('main .detail-photo.cutout img')).toBeVisible();
    await page.getByRole('button', { name: 'Show the photo again' }).click();
    await expect(page.locator('main .detail-photo.cutout')).toHaveCount(0);
    await expect(page.locator('main .detail-photo img')).toBeVisible();
    await nav(page, 'Wardrobe');
    await expect(page.locator('.grid .cutout')).toHaveCount(5);
    await expect(page.getByRole('region', { name: 'Backgrounds' }), 'who wants the photo is not asked again').toHaveCount(0);
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Remove background' }).click();
    const preview = page.getByRole('dialog', { name: 'Use this picture?' });
    await expect(preview.locator('img')).toBeVisible({ timeout: 60_000 });
    await shot(page, '20_cutout_preview');
    await preview.getByRole('button', { name: 'Use this' }).click();
    await expect(page.locator('main .detail-photo.cutout img')).toBeVisible();
    // The corner is see-through, the garment is not.
    // Asked again if need be: Safari's engine now and then draws nothing right after decoding.
    await expect.poll(() => page.locator('main .detail-photo.cutout img').evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d')!;
      c.drawImage(img, 0, 0);
      const at = (x: number, y: number) => c.getImageData(x, y, 1, 1).data[3];
      return [at(1, 1), at(Math.round(img.naturalWidth * 0.3), Math.round(img.naturalHeight * 0.3))];
    })).toEqual([0, 255]);
  });

  test('wipes off the picture what does not belong there', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    const picture = page.locator('main .detail-photo.cutout img');
    await expect(picture).toBeVisible();
    /** How much of the picture is solid, and its height by its width. */
    const solid = () => picture.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d')!;
      c.drawImage(img, 0, 0);
      const { data } = c.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
      return [data.filter((v, i) => i % 4 === 3 && v > 200).length, img.naturalHeight / img.naturalWidth];
    });
    const [all, shape] = await solid();
    await page.getByRole('button', { name: 'Touch up' }).click();
    const sheet = page.getByRole('dialog', { name: 'Touch up the picture' });
    const save = sheet.getByRole('button', { name: 'Save' });
    await expect(save, 'nothing to save yet').toBeDisabled();
    await sheet.getByRole('button', { name: 'Broad' }).click(); // once the sheet has come to rest
    const box = (await sheet.locator('canvas').boundingBox())!;
    const wipe = async (y: number, past = 0) => {
      await page.mouse.move(box.x + 4, box.y + y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width + past, box.y + y, { steps: 12 });
      await page.mouse.up();
    };
    await wipe(box.height / 2);
    await sheet.getByRole('button', { name: 'Undo' }).click();
    await expect(save, 'all undone').toBeDisabled();
    for (const y of [0.05, 0.12, 0.19, 0.26]) await wipe(box.height * y, 30); // on past the edge of the picture
    await shot(page, '20b_touch_up');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Keep going' }).click();
    await save.click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(async () => (await solid())[0]).toBeLessThan(all * 0.97);
    const [left, now] = await solid();
    expect(left, 'the rest is still there').toBeGreaterThan(all * 0.5);
    expect(now, 'no empty space where it was').toBeLessThan(shape * 0.95);
    await expect(picture, 'one sees what became of it').toBeInViewport({ ratio: 0.8 });
    await shot(page, '20c_touched_up');
    await page.getByRole('button', { name: 'Show the photo again' }).click();
    await expect(page.locator('main .detail-photo.cutout')).toHaveCount(0);
    await page.locator('.snackbar').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await solid())[0], 'the touched up picture is back').toBe(left);
    await page.getByRole('button', { name: 'Undo picture changes' }).click();
    await expect.poll(async () => Math.abs((await solid())[0] / all - 1), { timeout: 60_000 }).toBeLessThan(0.05);
  });

  test('brings back a part that the app missed, from the photo', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    const picture = page.locator('main .detail-photo.cutout img');
    const solid = (img: HTMLImageElement | HTMLCanvasElement) => {
      const [w, h] = img instanceof HTMLImageElement ? [img.naturalWidth, img.naturalHeight] : [img.width, img.height];
      const c = new OffscreenCanvas(w, h).getContext('2d')!;
      c.drawImage(img, 0, 0);
      return c.getImageData(0, 0, w, h).data.filter((v, i) => i % 4 === 3 && v > 200).length;
    };
    await expect(picture).toBeVisible();
    await page.getByRole('button', { name: 'Touch up' }).click();
    await page.getByRole('button', { name: 'Is something missing?' }).click();
    const sheet = page.getByRole('dialog', { name: 'What is missing?' });
    const canvas = sheet.locator('canvas');
    await expect(canvas).toBeVisible({ timeout: 60_000 });
    await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
    await sheet.getByRole('button', { name: 'Broad' }).click();
    await shot(page, '20d_missing');
    const all = await canvas.evaluate(solid);
    const box = (await canvas.boundingBox())!;
    /** Along the left leg. */
    const rub = async () => {
      await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.6);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.34, box.y + box.height * 0.75, { steps: 8 });
      await page.mouse.up();
    };
    await sheet.getByRole('button', { name: 'Wipe off' }).click();
    await rub();
    await expect.poll(() => canvas.evaluate(solid)).toBeLessThan(all * 0.97);
    await sheet.getByRole('button', { name: 'Bring back' }).click();
    await rub();
    await expect.poll(async () => Math.abs((await canvas.evaluate(solid)) / all - 1)).toBeLessThan(0.02);
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo picture changes' })).toBeVisible();
    await expect.poll(() => picture.evaluate(solid)).toBeGreaterThan(10_000);
  });

  test('changes the photo of an item, and its colours if asked to', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Chinos,/ }).click();
    await expect(page.getByTestId('item-colours')).toContainText('tan');
    const shown = page.locator('main .detail-photo img');
    const src = (await shown.getAttribute('src'))!;
    const sheet = page.getByRole('dialog', { name: 'Use this photo instead?' });
    const use = async (file: string, colours = false) => {
      await page.getByTestId('change-photo').setInputFiles(QA(file));
      await expect(sheet.getByRole('img', { name: 'The new photo' })).toBeVisible();
      if (colours) await sheet.getByRole('switch', { name: /colours/ }).check();
    };
    await use('07_burgundy_jumper_wood.png');
    await shot(page, '21b_change_photo');
    await sheet.getByRole('button', { name: 'Keep the old one' }).click(); // it was the wrong one
    await expect(sheet).toHaveCount(0);
    await expect(shown).toHaveAttribute('src', src);
    await use('07_burgundy_jumper_wood.png');
    await sheet.getByRole('button', { name: 'Use this' }).click();
    await expect(shown).not.toHaveAttribute('src', src);
    await expect(page.getByTestId('item-colours')).toContainText('tan');
    await use('07_burgundy_jumper_wood.png', true);
    await sheet.getByRole('button', { name: 'Use this' }).click();
    await expect(page.getByTestId('item-colours')).toContainText('burgundy');
    await use('03_tan_chinos_light.png', true);
    await sheet.getByRole('button', { name: 'Use this' }).click();
    await expect(page.getByTestId('item-colours')).toContainText('tan');
    await deviceFull(page, true);
    await use('07_burgundy_jumper_wood.png');
    await sheet.getByRole('button', { name: 'Use this' }).click();
    await expect(page.locator('.snackbar')).toContainText('This device is full.');
    await deviceFull(page, false);
  });

  test('logs what was worn on an earlier day', async () => {
    await nav(page, 'Plan');
    await page.getByRole('button', { name: 'Wear history' }).click();
    await page.getByRole('button', { name: 'Previous month' }).click();
    await page.getByRole('button', { name: /^(\D+ 10|10 \D+)$/ }).click();
    await page.getByRole('button', { name: 'Log what you wore' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('button', { name: 'Pick what you wore' })).toBeDisabled();
    await sheet.getByRole('button', { name: 'Jeans' }).click();
    await sheet.getByRole('button', { name: 'White shirt' }).click();
    await shot(page, '22_log_past_day');
    await sheet.getByRole('button', { name: 'Chinos' }).click();
    await sheet.getByRole('button', { name: 'Log 3 pieces' }).click();
    // The chinos were a mistake.
    await page.getByRole('button', { name: 'Change', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Save 3 pieces' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Chinos' }).click();
    await sheet.getByRole('button', { name: 'Save 2 pieces' }).click();
    await expect(page.locator('.snackbar')).toHaveText('Changed.');
    await page.getByRole('button', { name: 'Save outfit' }).click();
    await expect(page.locator('.snackbar')).toHaveText('Outfit saved.');
    await expect(page.getByRole('button', { name: 'Save outfit' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /10.*, 1 outfit$/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Most worn' })).toBeVisible();
    const numbers = page.getByRole('region', { name: /^2 of \d+ pieces worn$/ });
    await expect(numbers.locator('li', { hasText: 'Bottom' })).toContainText('1 of');
    await shot(page, '43_numbers');
    // With a price, a piece tells what it costs each time it is worn.
    await expect(page.getByRole('heading', { name: 'Best value' })).toHaveCount(0);
    await page.locator('.list-row', { hasText: /jeans1×$/ }).click();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const price = page.getByRole('dialog', { name: 'What did it cost?' });
    await price.getByLabel('Price').fill('a lot');
    await expect(price.getByRole('button', { name: 'Save' })).toBeDisabled();
    await price.getByLabel('Price').fill('79,90');
    await price.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.attr', { hasText: 'Cost per wear' })).toContainText('79.90');
    await page.goBack();
    await expect(page.getByRole('region', { name: 'Best value' })).toContainText('79.90');
    await page.getByRole('button', { name: 'Previous month' }).click();
    await page.getByRole('button', { name: /^(\D+ 10|10 \D+), 1 outfit$/ }).click();
    // Under each other on a narrow phone, both begin at the same line.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 700 });
    const log = page.locator('article.card', { has: page.getByRole('button', { name: 'Put in the wash' }) });
    const boxes = await log.locator('.row .btn svg').evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).map(({ x, y }) => ({ x, y })));
    const lines = [...new Set(boxes.map((b) => Math.round(b.y)))].map((y) => Math.min(...boxes.filter((b) => Math.round(b.y) === y).map((b) => b.x)));
    expect(lines.length).toBeGreaterThan(1);
    for (const x of lines) expect(x).toBeCloseTo(lines[0], 0);
    await page.setViewportSize(size);
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('heading', { name: 'Nothing logged yet' })).toBeVisible();
  });

  test('the Android app reminds in the morning, if the phone lets it', async ({ browser }) => {
    const phone = await browser.newPage({ viewport: { width: 360, height: 780 } });
    await phone.addInitScript(() => {
      const kept = { at: '', allowed: false };
      const answer = (yes: boolean) => { kept.allowed = yes; if (!yes) kept.at = ''; dispatchEvent(new Event('wardrobe-reminder')); };
      Object.assign(window, { WardrobeApp: { reminder: () => (kept.allowed ? kept.at : ''), remind: (at: string) => { kept.at = at; } }, answer });
    });
    await phone.goto('./#/profile');
    const card = phone.getByRole('region', { name: 'Morning reminder' });
    const answer = (yes: boolean) => phone.evaluate((y) => (window as unknown as { answer: (y: boolean) => void }).answer(y), yes);
    await card.getByRole('switch').click({ force: true });
    await answer(false);
    await expect(card.getByRole('alert')).toContainText("doesn't let Wardrobe show notifications");
    await expect(card.getByRole('switch')).not.toBeChecked();
    await card.getByRole('switch').click({ force: true });
    await answer(true);
    await expect(card.getByRole('switch')).toBeChecked();
    await expect(card.getByLabel('Time')).toHaveValue('07:30');
    await card.getByLabel('Time').fill('06:45');
    await expect(card.getByLabel('Time')).toHaveValue('06:45');
    await card.scrollIntoViewIfNeeded();
    await shot(phone, '60_morning');
    await card.getByRole('switch').click();
    await expect(card.getByLabel('Time')).toHaveCount(0);
    await phone.close();
    // In a browser there is no such thing.
    await nav(page, 'Profile');
    await expect(page.getByRole('region', { name: 'Morning reminder' })).toHaveCount(0);
  });

  test('joggers are called joggers, not trousers', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Edit item' }).click();
    await page.getByRole('button', { name: 'Joggers / tracksuit bottoms' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.locator('.snackbar')).toHaveText('Changes saved.'); // the form names joggers too: a reload before this would stop the saving
    await expect(page.locator('main')).toContainText('Joggers / tracksuit bottoms');
    await page.reload();
    await expect(page.locator('main')).toContainText('Joggers / tracksuit bottoms');
    await page.getByRole('button', { name: 'Edit item' }).click();
    await page.getByRole('button', { name: 'Jeans', exact: true }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.locator('main')).not.toContainText('Joggers');
  });

  test('a note on a piece is kept, its links open, and the search finds it', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Add a note' }).click();
    const sheet = page.getByRole('dialog', { name: 'Note' });
    await sheet.getByLabel('Note').fill('Weekday, size 31/32\nhttps://shop.example/jeans?c=1.');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('note')).toContainText('Weekday, size 31/32');
    await expect(page.getByRole('link', { name: 'shop.example/jeans' })).toHaveAttribute('href', 'https://shop.example/jeans?c=1');
    await page.getByTestId('note').scrollIntoViewIfNeeded();
    await shot(page, '48_note');
    await page.reload();

    // The same in another colour: only the photo is asked for, and the colours are shown.
    await page.getByRole('button', { name: 'Same in another colour' }).click();
    await expect(page.getByText('Everything but the colour is filled in')).toBeVisible();
    await page.getByTestId('gallery-input').setInputFiles(QA('08_grey_tee_light.png'));
    await expect(page.getByRole('heading', { name: 'Are these the colours?' })).toBeVisible();
    await expect(page.getByTestId('draft-colours').getByRole('button', { name: /main colour/ })).toBeVisible();
    await page.getByRole('button', { name: 'Save to wardrobe' }).click();
    const added = page.getByRole('region', { name: 'Just added' });
    await expect(added).toContainText(/jeans added/i);
    await added.getByRole('button', { name: /^Open / }).click();
    await expect(page.getByTestId('note')).toContainText('Weekday, size 31/32');
    await page.getByRole('button', { name: 'Delete item' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await nav(page, 'Wardrobe');
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Jeans,/ }).click();

    await page.getByRole('button', { name: 'Edit note' }).click();
    await sheet.getByLabel('Note').fill('');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('note')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add a note' })).toBeVisible();
  });

  test('one piece is logged as worn from its own page, and taken back', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Wear today' }).click();
    await expect(page.getByText('Worn once, last today')).toBeVisible();
    await shot(page, '45_worn_today');
    await page.getByRole('button', { name: 'Worn today' }).click();
    await expect(page.getByText('Not worn yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Wear today' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('clothes in the wash are not suggested until they are back', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    const wash = page.getByRole('switch', { name: /In the wash/ });
    await wash.click();
    await expect(wash).toBeChecked();
    await nav(page, 'Today');
    await expect(page.locator('.outfit-card').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Chinos,/ }).first()).toBeVisible();
    await expect(page.locator('.outfit-card').getByRole('button', { name: /^Jeans,/ })).toHaveCount(0);
    await page.getByText('1 piece is in the wash.').locator('..').getByRole('button', { name: 'Show' }).click();
    await expect(page.getByText('1 of 6 items')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Jeans,.*in the wash/ })).toBeVisible();
    await shot(page, '23_in_the_wash');
    // Where a piece is shown small, the label must not hide it.
    await page.getByRole('button', { name: /^Jeans,.*in the wash/ }).click();
    await page.getByRole('button', { name: 'Match this' }).click();
    const small = page.locator('.outfit-card .thumb.away').first();
    await expect(small).toBeVisible();
    const [piece, label] = [await small.boundingBox(), await small.locator('.thumb-away').boundingBox()];
    expect(label!.width * label!.height).toBeLessThan(0.2 * piece!.width * piece!.height);
    await page.goBack();
    await page.goBack();
    await page.getByRole('button', { name: 'Everything is back from the wash' }).click();
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /In the wash/ })).toHaveCount(0);
  });

  test('clothes that are put away keep their history and are not suggested', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Wear today' }).click();
    await expect(page.getByRole('button', { name: 'Worn today' })).toBeVisible();
    // Who is about to delete it is told that it can also be put away.
    await page.getByRole('button', { name: 'Delete item' }).click();
    await shot(page, '55_delete_or_put_away');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Put it away' }).click();
    await expect(page.getByText('Put away. Worn')).toBeVisible();
    await expect(page.getByRole('switch', { name: /Put away/ })).toBeChecked();
    await page.getByRole('button', { name: 'Delete item' }).click();
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Put it away' })).toHaveCount(0);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('switch', { name: /In the wash/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Wear today' })).toHaveCount(0);
    await nav(page, 'Wardrobe');
    await expect(page.getByText('5 items', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Jeans,/ })).toHaveCount(0);
    await nav(page, 'Today');
    await expect(page.getByRole('button', { name: /^Chinos,/ }).first()).toBeVisible();
    await expect(page.locator('.outfit-card').getByRole('button', { name: /^Jeans,/ })).toHaveCount(0);
    // An outfit that was worn is still whole in the history.
    await nav(page, 'Plan');
    await page.getByRole('button', { name: /^Wear history/ }).click();
    await expect(page.getByRole('heading', { name: 'Most worn' }).locator('..').getByText('Jeans')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Not worn lately' }).locator('..').getByText('Jeans')).toHaveCount(0);

    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: 'Put away (1)' }).click();
    await expect(page.getByRole('button', { name: /^Jeans,.*put away/ })).toBeVisible();
    await shot(page, '53_put_away');
    // Back in use, and away again together with others.
    const select = async (...names: RegExp[]) => {
      await page.getByRole('button', { name: /^Sort, currently/ }).click();
      await page.getByRole('menuitem', { name: 'Select several' }).click();
      for (const name of names) await page.getByRole('button', { name }).click();
    };
    await select(/^Jeans,/);
    await page.getByRole('button', { name: 'Back in the wardrobe' }).click();
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    await select(/^Jeans,/, /^Chinos,/);
    await page.getByRole('button', { name: 'Change 2 items' }).click();
    await page.getByRole('dialog', { name: 'Change 2 items' }).getByRole('button', { name: 'Put them away' }).click();
    await expect(page.getByText('4 items', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Worn today' }).click(); // as it was
    await expect(page.getByText('Not worn yet')).toBeVisible();
    await page.goBack();
  });

  test('several clothes are put in the wash together, and Back ends the selection', async () => {
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Sort, currently/ }).click();
    await page.getByRole('menuitem', { name: 'Select several' }).click();
    await expect(page.getByRole('heading', { name: 'Select clothes' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
    const jeans = page.getByRole('button', { name: /^Jeans,/ });
    await jeans.click();
    await page.getByRole('button', { name: /^Chinos,/ }).click();
    await expect(jeans).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: '2 selected' })).toBeVisible();
    await shot(page, '49_selected');
    // On a wide screen the bar is as wide as the clothes it lies on.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 1100, height: 700 });
    const [bar, grid] = [await page.locator('.select-bar').boundingBox(), await page.locator('.grid').boundingBox()];
    expect(bar!.x).toBeLessThanOrEqual(grid!.x);
    expect(bar!.x + bar!.width).toBeGreaterThanOrEqual(grid!.x + grid!.width);
    await page.setViewportSize(size);
    await page.getByRole('button', { name: 'Put in the wash' }).click();
    await expect(page.getByRole('button', { name: /in the wash,/ })).toHaveCount(2);
    await expect(page.getByText('6 items', { exact: true })).toBeVisible(); // all of them, not only those in the wash
    await expect(page.getByRole('heading', { name: 'Wardrobe', level: 1 })).toBeVisible();
    // The message covers none of the buttons at the top: a tap on Sort that began just before it came was lost.
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const message = document.querySelector('.snackbar')!.getBoundingClientRect();
      return message.top >= document.querySelector('.topbar')!.getBoundingClientRect().bottom;
    })).toBe(true);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: /in the wash,/ })).toHaveCount(0);

    // Seasons, dressiness and warmth of several pieces in one go.
    const winter = async () => {
      await page.getByRole('button', { name: /^Sort, currently/ }).click();
      await page.getByRole('menuitem', { name: 'Select several' }).click();
      await jeans.click();
      await page.getByRole('button', { name: /^Chinos,/ }).click();
      await page.getByRole('button', { name: 'Change 2 items' }).click();
      const sheet = page.getByRole('dialog', { name: 'Change 2 items' });
      await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
      await sheet.getByRole('button', { name: 'Winter' }).click();
      await shot(page, '50_change_several');
      await sheet.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('heading', { name: 'Wardrobe', level: 1 })).toBeVisible();
    };
    const seasons = async (text: string) => {
      await jeans.click();
      await expect(page.locator('.attr', { hasText: 'Seasons' })).toContainText(text);
      await page.goBack();
    };
    await winter();
    await seasons('Winter');
    await page.getByRole('button', { name: /^Sort, currently/ }).click();
    await page.getByRole('menuitem', { name: 'Select several' }).click();
    await jeans.click();
    await page.getByRole('button', { name: /^Chinos,/ }).click();
    await page.getByRole('button', { name: 'Change 2 items' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Any season' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await winter();
    await page.getByRole('button', { name: 'Undo' }).click();
    await seasons('Any season');

    // Holding a piece begins it too; the same touch does not open the piece.
    await jeans.click({ delay: 800 });
    await expect(page.getByRole('heading', { name: '1 selected' })).toBeVisible();
    await page.getByRole('button', { name: 'Select all' }).click();
    await expect(page.getByRole('heading', { name: '6 selected' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete 6 items' }).click();
    await page.getByRole('alertdialog', { name: 'Delete 6 items?' }).getByRole('button', { name: 'Cancel' }).click();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Wardrobe', level: 1 })).toBeVisible();
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  });

  test('puts an own outfit together, names it and changes it', async () => {
    await nav(page, 'Plan');
    await page.getByRole('button', { name: 'Put your own outfit together' }).click();
    const card = page.locator('.outfit-card');
    const piece = (name: string) => page.locator('.pick-grid').getByRole('button', { name });
    await expect(page.getByRole('button', { name: 'Pick at least 2 pieces' })).toBeDisabled();
    await piece('White shirt').click();
    await piece('Jeans').click();
    await expect(card).toContainText('Missing shoes');
    await piece('Chinos').click(); // swaps the jeans
    await expect(piece('Jeans')).toHaveAttribute('aria-pressed', 'false');
    await piece('Dress shoes').click();
    await expect(card).not.toContainText('Missing');
    await page.getByLabel('Name (optional)').fill('Friday office');
    await shot(page, '24_own_outfit');
    await page.getByRole('button', { name: 'Save outfit' }).click();
    // Saved outfits are a gallery; a tap opens one.
    await page.getByRole('button', { name: 'Friday office', exact: true }).scrollIntoViewIfNeeded();
    await shot(page, '52_saved_outfits');
    await page.getByRole('button', { name: 'Friday office', exact: true }).click();
    const mine = page.getByRole('dialog').getByRole('article', { name: 'Friday office' });
    await expect(mine).toBeVisible();
    await mine.getByRole('button', { name: 'Edit or name it' }).click();
    await expect(page.getByLabel('Name (optional)')).toHaveValue('Friday office');
    await page.getByLabel('Name (optional)').fill('Monday');
    await page.goBack();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByRole('button', { name: 'Keep both' })).toHaveCount(0); // only a name has changed
    await page.getByRole('button', { name: 'Save changes' }).click();
    const monday = page.getByRole('button', { name: 'Monday', exact: true });
    await monday.click();
    const looks = page.locator('.saved-grid > li');
    const before = await looks.count();
    // Other pieces: the outfit one started from can stay.
    await page.getByRole('article', { name: 'Monday' }).getByRole('button', { name: 'Edit or name it' }).click();
    await piece('Jeans').click();
    await shot(page, '83_outfit_keep_both');
    await page.getByRole('button', { name: 'Keep both' }).click();
    await expect(looks).toHaveCount(before + 1);
    await expect(monday).toHaveCount(1);
    await monday.click();
    await expect(page.getByRole('article', { name: 'Monday' }).getByRole('button', { name: /chinos/i })).toBeVisible();
    // Taken out by mistake, it comes back with its name.
    await page.getByRole('article', { name: 'Monday' }).getByRole('button', { name: 'Remove from saved outfits' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(monday).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(monday).toBeVisible();
    for (let n = before + 1; n >= before; n--) { // both, the newest come first
      await looks.first().getByRole('button').click();
      await page.getByRole('dialog').getByRole('button', { name: 'Remove from saved outfits' }).click();
      await expect(looks).toHaveCount(n - 1);
    }
  });

  test('the Back button does not throw away unsaved work', async () => {
    const ask = page.getByRole('alertdialog');
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Edit item' }).click();
    const name = page.getByLabel('Name (optional)');
    // Only looked at: nothing to lose, so nothing is asked.
    await name.fill('x');
    await name.fill('');
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Edit item' })).toBeVisible();
    await expect(ask).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit item' }).click();
    await name.fill('Half-typed');
    await page.goBack();
    await expect(ask).toContainText('Discard changes?');
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await expect(name).toHaveValue('Half-typed');
    await page.goBack();
    await ask.getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByRole('button', { name: 'Edit item' })).toBeVisible();
    await page.goBack(); // nothing unsaved any more: leaves at once
    await expect(page).toHaveURL(/#\/wardrobe$/);
    // On a full device the answers stay, and it says what to do.
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('08_grey_tee_light.png'));
    for (const answer of ['Top', 'T-shirt']) await page.getByRole('button', { name: answer, exact: true }).click();
    await deviceFull(page, true);
    await page.getByRole('button', { name: 'Save to wardrobe' }).click();
    await expect(page.locator('.snackbar')).toHaveText('This device is full. Make some room on it, then try again.');
    await expect(page.getByRole('button', { name: 'Save to wardrobe' })).toBeEnabled();
    await deviceFull(page, false);
    for (const before of ['Which kind of top?', 'What is it?']) {
      await page.goBack();
      await expect(page.getByRole('heading', { name: before })).toBeVisible();
    }
    await page.goBack();
    await ask.getByRole('button', { name: 'Discard' }).click();
    // A photo that a piece has already: it says so, and shows which one.
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('05_black_shoes_light.png'));
    const twin = page.getByRole('alertdialog', { name: 'You added this photo before' });
    await expect(twin).toContainText(/black dress shoes/i);
    await shot(page, '85_added_before');
    await twin.getByRole('button', { name: 'Add again' }).click();
    await expect(page.getByRole('heading', { name: 'What is it?' })).toBeVisible();
    await page.goBack();
    await ask.getByRole('button', { name: 'Discard' }).click();
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('05_black_shoes_light.png'));
    await twin.getByRole('button', { name: 'See it' }).click();
    await expect(page.getByRole('heading', { name: /black dress shoes/i, level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#\/wardrobe$/);
    // A photo not saved yet: Back asks before dropping it.
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('08_grey_tee_light.png'));
    await expect(page.getByRole('heading', { name: 'What is it?' })).toBeVisible();
    await page.goBack();
    await ask.getByRole('button', { name: 'Discard' }).click();
    await expect(page).toHaveURL(/#\/wardrobe$/);
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
  });

  test('Today: city search (mocked Open-Meteo) and manual temperature', async () => {
    await nav(page, 'Today');
    await page.getByRole('button', { name: 'Search a city' }).first().click();
    await page.getByRole('searchbox').fill('London');
    await page.getByRole('button', { name: 'Use London, England, United Kingdom' }).click();
    await expect(page.getByTestId('condition')).toHaveText('Cloudy now');
    await expect(page.getByRole('article', { name: 'Top pick' })).toBeVisible();
    await expect(page.locator('.stage').first().locator('.look.free'), 'without backgrounds the pieces lie free').toBeVisible();
    await shot(page, '10_today_london');
    await page.getByRole('button', { name: /Cloudy now/ }).click();
    await expect(page.getByTestId('weather-facts')).toContainText('40% chance of rain in the next 12 h');
    expect(requests.some((u) => u.includes('latitude=51.51') && u.includes('longitude=-0.13'))).toBe(true);
    await shot(page, '31_weather');
    await page.getByRole('button', { name: 'Set manually' }).click();
    const slider = page.getByRole('slider', { name: 'Temperature' });
    await slider.fill('2');
    await page.getByRole('button', { name: 'Snow', exact: true }).click();
    await page.getByRole('button', { name: 'Use this weather' }).click();
    await expect(page.getByTestId('condition')).toHaveText('Snow');
    await page.getByRole('button', { name: /^Snow/ }).click();
    await expect(page.getByText(/^Set by you just now, for today/)).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('.leaving')).toHaveCount(0);
    await expect(page.getByRole('article', { name: 'Top pick' })).toContainText(/2°C/);
    await shot(page, '11_today_manual_snow');
  });

  test('menus close with Escape or a tap outside, and segmented choices follow the arrow keys', async () => {
    await nav(page, 'Wardrobe');
    const sort = page.getByRole('button', { name: /^Sort/ });
    await sort.click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(sort).toBeFocused();
    await sort.click();
    await page.getByRole('heading', { name: 'Wardrobe', level: 1 }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await nav(page, 'Profile');
    await page.getByRole('radio', { name: '°C' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: '°F' })).toBeChecked();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: '°C' })).toBeChecked();
  });

  test('Suggestions shows gap cards by priority', async () => {
    await nav(page, 'Ideas');
    await expect(page.getByText('Pieces that would unlock more outfits from what you already own.')).toBeVisible();
    await expect(page.locator('.gap-card').first()).toBeVisible();
    // Each says what it is worth, the same number as on the next screen.
    const worth = page.locator('.gap-card').getByRole('button', { name: /^Adds (at least )?\d+ good outfits?$/ }).first();
    await expect(worth).toBeVisible();
    await shot(page, '12_suggestions');
    const n = /\d+/.exec(await worth.innerText())![0];
    await worth.click();
    await expect(page.getByTestId('whatif')).toContainText(`+${n}`);
    await page.goBack();
  });

  test('what if I bought it: counts new outfits and compares colours', async () => {
    await page.getByRole('button', { name: 'What if I bought…' }).click();
    const panel = page.getByTestId('whatif');
    await expect(panel).toContainText('navy blazer');
    await expect(page.getByRole('button', { name: 'Mid layer', exact: true })).toBeInViewport({ ratio: 1 }); // what is chosen is not cut off
    await page.getByRole('button', { name: 'Bottom', exact: true }).click();
    await page.getByRole('button', { name: 'Trousers (dress / suit)' }).or(page.getByRole('button', { name: /^Trousers/ })).first().click();
    await expect(panel).toContainText(/navy trousers\s*\+[1-9]/);
    const charcoal = page.getByRole('button', { name: /^charcoal/ });
    await expect(charcoal).toContainText(/\+\d+\s*score \d+/);
    await expect(page.getByRole('button', { name: /^mustard/ })).toContainText('+');
    await charcoal.click();
    await expect(panel).toContainText('charcoal trousers');
    await expect(page.getByRole('heading', { name: 'Goes best with' })).toBeVisible();
    await shot(page, '18_what_if');
    await page.getByRole('button', { name: 'Joggers / tracksuit bottoms', exact: true }).click();
    await expect(panel).toContainText(/charcoal joggers\s*(At least\s*)?\+\d/);
    await page.goBack(); // trying things out does not fill the history
    await expect(page).toHaveURL(/#\/suggestions$/);
  });

  test('profile changes the outfits', async () => {
    await nav(page, 'Today');
    const top = page.getByRole('article', { name: 'Top pick' });
    await expect(top).toBeVisible();
    const before = await details(page);
    const reasons = await before.sheet.innerText();
    await before.close();
    await nav(page, 'Profile');
    await page.getByRole('group', { name: 'Monk Skin Tone scale' }).getByRole('button', { name: 'Monk 3', exact: true }).click();
    await page.getByRole('radio', { name: 'Cool' }).click();
    await page.getByRole('button', { name: 'Add colours' }).first().click();
    await page.getByRole('button', { name: 'burgundy', exact: true }).click();
    await page.getByRole('button', { name: 'navy', exact: true }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('.leaving')).toHaveCount(0); // the sheet's picture has slid away
    await expect(page.getByRole('button', { name: 'Remove burgundy' })).toBeVisible();
    await expect(page.getByTestId('palette')).toBeVisible();
    await shot(page, '13_profile_set');
    await nav(page, 'Today');
    await expect(page.getByRole('article', { name: 'Top pick' })).toBeVisible();
    const after = await details(page);
    await expect(after.sheet).toContainText(/undertone|favourite|colouring/);
    expect(await after.sheet.innerText()).not.toEqual(reasons);
    await shot(page, '14_today_after_profile');
    await after.close();
  });

  test('thumbs change what is suggested, and a round of swipes teaches more', async () => {
    await nav(page, 'Today');
    const first = page.locator('.outfit-card').first();
    const key = await first.getAttribute('data-key');
    await first.getByRole('button', { name: 'Not for me' }).click();
    await expect(first).not.toHaveAttribute('data-key', key!);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(first).toHaveAttribute('data-key', key!);
    await expect(first.getByRole('button', { name: 'Not for me' })).toHaveAttribute('aria-pressed', 'false');

    await nav(page, 'Ideas');
    await page.getByRole('button', { name: 'Teach it your taste' }).click();
    const card = page.getByTestId('taste-card');
    await expect(card).toBeVisible();
    await expect(card.locator('img').first()).toBeVisible();
    await shot(page, '16_taste_round');
    const at = (n: number) => expect(page.getByText(new RegExp(`^Outfit ${n} of`))).toBeVisible();
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 140, box.y + 100, { steps: 3 }); // not far enough: springs back
    await page.mouse.up();
    await at(1);
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 230, box.y + 100, { steps: 4 });
    await expect(page.locator('.taste-say.yes')).toBeVisible();
    await page.mouse.up();
    await at(2);
    await page.keyboard.press('ArrowLeft');
    await at(3);
    await page.getByRole('button', { name: 'Undo' }).click();
    await at(2);
    const total = Number(/of (\d+)/.exec(await page.getByText(/^Outfit 2 of/).innerText())![1]);
    for (let i = 2; i <= total; i++) await page.getByRole('button', { name: i % 2 ? 'Not for me' : 'Like', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Thanks, that helps' })).toBeVisible();
    await shot(page, '17_taste_taught');
    await page.getByRole('button', { name: "See today's outfits" }).click();
    await expect(page.locator('.thumb-btn.on').first()).toBeVisible();
  });

  test('swipes through the outfits and wears one', async () => {
    await nav(page, 'Today');
    const cards = page.locator('.carousel .outfit-card');
    const n = await cards.count();
    await expect(page.getByText(`1 of ${n}`, { exact: true })).toBeVisible();
    const second = await cards.nth(1).getAttribute('data-key');
    await page.locator('.carousel').evaluate((e) => e.scrollTo({ left: e.clientWidth, behavior: 'smooth' }));
    await expect(page.getByText(`2 of ${n}`, { exact: true })).toBeVisible();
    const middle = () => cards.nth(1).evaluate((e) => { const b = e.getBoundingClientRect(); return Math.round(b.left + b.width / 2 - document.documentElement.clientWidth / 2); });
    await expect.poll(middle, 'it stops in the middle').toBe(0);
    await cards.nth(1).getByRole('button', { name: 'Wear this' }).click();
    // The outfit worn today comes to the front and stays there.
    await expect(page.locator('.snackbar')).toContainText('Enjoy it!');
    const mine = page.getByRole('article', { name: "Today's outfit" });
    await expect(mine).toHaveAttribute('data-key', second!);
    await expect(page.getByText(`1 of ${n}`, { exact: true })).toBeVisible();
    await expect(mine).toBeInViewport();
    await shot(page, '27_today_worn');
    await mine.getByRole('button', { name: 'Worn today' }).click();
    await expect(mine).toHaveCount(0);
  });

  test('a swipe sideways changes the tab, where nothing else takes it', async ({ browserName }) => {
    test.skip(browserName !== 'chromium', 'only there a real finger can be played');
    const cdp = await page.context().newCDPSession(page);
    const bar = (await page.locator('.bottom-nav').boundingBox())!.y;
    const finger = async (from: [number, number], to: [number, number], rest = 0) => {
      const at = (type: string, [x, y]: [number, number]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      await at('touchStart', from);
      for (let i = 1; i <= 8; i++) {
        await at('touchMove', [from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8]);
        await page.waitForTimeout(16);
      }
      expect((await page.locator('.bottom-nav').boundingBox())!.y, 'the bar stays where it is').toBeCloseTo(bar, 0);
      await page.waitForTimeout(rest);
      await at('touchEnd', to);
      await page.waitForTimeout(500);
    };
    const on = (tab: string) => expect(page.locator('.bottom-nav a.active')).toHaveText(tab);
    await nav(page, 'Plan');
    await page.waitForTimeout(600); // the screen has come in
    await finger([300, 400], [60, 410]);
    await on('Ideas');
    await finger([300, 400], [60, 410]);
    await on('Profile');
    await finger([300, 400], [60, 410]); // the last one
    await on('Profile');
    await finger([60, 400], [300, 410]);
    await finger([60, 400], [300, 410]);
    await finger([60, 400], [300, 410]);
    await on('Wardrobe');
    await finger([250, 400], [200, 405], 300); // thought better of it
    await on('Wardrobe');
    await expect.poll(() => page.locator('.screen').evaluate((e) => getComputedStyle(e).transform)).toBe('none');
    await expect(page.locator('.bottom-nav')).not.toHaveClass(/follows/);
    await finger([250, 600], [200, 300]); // scrolls
    await on('Wardrobe');
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await page.evaluate(() => scrollTo(0, 0));
    const chips = (await page.locator('main .scroll-x').first().boundingBox())!;
    await finger([300, chips.y + chips.height / 2], [100, chips.y + chips.height / 2]); // the row of kinds scrolls itself
    await on('Wardrobe');
    // On Today the outfits come first; past the last one it is the next tab.
    await nav(page, 'Today');
    await page.waitForTimeout(600);
    const n = await page.locator('.carousel .outfit-card').count();
    const y = (await page.locator('.carousel').boundingBox())!.y + 80;
    for (let i = 2; i <= n; i++) {
      await finger([300, y], [60, y]);
      await expect(page.getByText(`${i} of ${n}`, { exact: true })).toBeVisible();
    }
    await on('Today');
    await finger([300, y], [60, y]);
    await on('Wardrobe');
  });

  test('shares an outfit as one picture', async () => {
    await nav(page, 'Today');
    const { sheet: card, close } = await details(page);
    await page.evaluate(() => {
      const w = window as unknown as { shared: File[] };
      w.shared = [];
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, writable: true, value: async (d: { files: File[] }) => void w.shared.push(...d.files) });
    });
    const share = card.getByRole('button', { name: 'Share this outfit as a picture' });
    await share.click();
    const size = () => page.evaluate(async () => {
      const f = (window as unknown as { shared: File[] }).shared[0];
      if (!f) return null;
      const b = await createImageBitmap(f);
      return [f.type, b.width, b.height > 1200];
    });
    await expect.poll(size).toEqual(['image/jpeg', 1080, true]);
    // A browser that cannot share pictures saves it.
    await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined }));
    const file = page.waitForEvent('download');
    await share.click();
    await (await file).saveAs(SHOTS('30_shared_outfit.jpg'));
    await expect(page.locator('.snackbar')).toHaveText('Picture saved to your downloads.');
    await close();
  });

  test('packs for a trip: light or with fresh tops, for an occasion', async () => {
    await nav(page, 'Plan');
    await page.getByRole('button', { name: 'Plan a trip' }).click();
    await page.getByRole('radio', { name: 'Fresh tops' }).click();
    await page.getByLabel('Occasion').selectOption('SMART_CASUAL');
    await page.getByRole('button', { name: 'Plan outfits' }).click();
    await expect(page.getByRole('heading', { name: /^Pack \d pieces$/ })).toBeVisible();
    await expect(page.getByText("You don't have enough tops", { exact: false })).toBeVisible(); // there is only one shirt
    await page.evaluate(() => Object.assign(navigator, { share: async (d: ShareData) => void Object.assign(window, { shared: d.text }) }));
    await page.getByRole('button', { name: 'Share packing list' }).click();
    expect(await page.evaluate(() => (window as unknown as { shared: string }).shared)).toMatch(/^Packing for London.*\n☐ .*shirt/si);
    await shot(page, '21_trip');
    // Packing takes longer than one look: the trip and what is in the bag are still there after closing the app.
    await page.locator('#pack-h ~ ul input').first().check();
    await nav(page, 'Plan');
    await expect(page.getByRole('button', { name: /^Trip to London .*still to pack/ })).toBeVisible();
    warmer = 15; // by the time one looks again the forecast is another one
    await page.reload();
    await page.getByRole('button', { name: /^Trip to London/ }).click();
    await expect(page.locator('#pack-h ~ ul input').first()).toBeChecked();
    const turned = page.getByRole('region', { name: 'The forecast has changed' });
    await expect(turned).toBeVisible();
    const outfits = () => page.locator('.outfit-card').evaluateAll((l) => l.map((e) => e.getAttribute('data-key')).join());
    const old = await outfits();
    await turned.getByRole('button', { name: /^Plan (that|those) days? again$/ }).click();
    await expect(turned).toHaveCount(0);
    expect(await outfits()).not.toBe(old);
    warmer = 0;
    await expect(page.getByRole('region', { name: 'Your trip' })).toContainText('London');
    await page.getByRole('button', { name: 'Change' }).click();
    await expect(page.getByRole('radio', { name: 'Fresh tops' })).toBeChecked();
    await page.getByRole('button', { name: 'Keep the trip as it is' }).click();
    await page.getByRole('button', { name: 'Remove trip' }).click();
    await expect(page.getByRole('button', { name: 'Plan outfits' })).toBeVisible();
    await nav(page, 'Plan');
    await expect(page.getByRole('button', { name: /^Plan a trip/ })).toBeVisible();
  });

  test('plans a week that stays, and changes one day on request', async () => {
    await nav(page, 'Plan');
    await page.getByRole('button', { name: 'Plan my week' }).click();
    const days = page.getByTestId('week-day');
    await expect(days).toHaveCount(7);
    const keys = () => page.locator('[data-testid="week-day"] .outfit-card').evaluateAll((l) => l.map((e) => e.getAttribute('data-key')));
    await expect.poll(async () => (await keys()).length).toBe(7);
    const before = await keys();
    expect(new Set(before).size).toBeGreaterThan(1); // varied, though there is one top and two bottoms
    await expect(page.getByText('The forecast has changed')).toHaveCount(0);
    await shot(page, '19_week');
    await days.nth(1).getByRole('button', { name: 'Show another' }).click();
    await expect.poll(async () => (await keys())[1]).not.toBe(before[1]);
    let after = await keys();
    expect([after[0], ...after.slice(2)]).toEqual([before[0], ...before.slice(2)]);
    await page.reload();
    await expect.poll(keys).toEqual(after);
    // An outfit chosen by hand stays, also when everything else is planned again.
    await days.nth(4).getByRole('button', { name: 'Choose myself' }).click();
    const sheet = page.getByRole('dialog', { name: /^What will you wear on \w+\?$/ });
    await expect(sheet.getByRole('button', { name: 'Pick at least 2 pieces' })).toBeDisabled();
    // One pair of trousers at a time: the second takes the place of the first.
    for (const name of ['White shirt', 'Chinos', 'Jeans', 'Dress shoes']) await sheet.locator('.pick-grid').getByRole('button', { name }).click();
    await shot(page, '51_choose_day');
    await sheet.getByRole('button', { name: 'Plan these 3 pieces' }).click();
    const fifth = days.nth(4).locator('.outfit-card');
    await expect(fifth.locator('[data-item]')).toHaveCount(3);
    const mine = await fifth.getAttribute('data-key');
    await page.getByRole('button', { name: 'Plan the whole week again' }).click();
    await expect.poll(async () => (await keys()).length).toBe(7);
    await page.reload();
    await expect(fifth).toHaveAttribute('data-key', mine!);
    // Taken back on another device: the sync takes it out of the plan, and this screen must not put it back.
    await page.evaluate(() => {
      const week = JSON.parse(localStorage.getItem('wm.week')!);
      for (const d of Object.keys(week.days)) if (week.days[d].mine) delete week.days[d];
      localStorage.setItem('wm.week', JSON.stringify(week));
    });
    const thumb = days.nth(0).getByRole('button', { name: 'Not for me' });
    await thumb.click(); // anything that changes the data
    await expect(fifth).not.toHaveAttribute('data-key', mine!);
    await days.nth(0).getByRole('button', { name: 'Not for me' }).click();
    await expect.poll(async () => (await keys()).length).toBe(7);
    after = await keys();
    const weekday = days.nth(2).getByRole('combobox');
    await weekday.selectOption('FORMAL');
    await expect(weekday).toHaveValue('FORMAL');
    weatherDown = true;
    await page.reload();
    await expect(page.getByText("You're offline. This is the last forecast.")).toBeVisible();
    await expect(days).toHaveCount(7);
    weatherDown = false;
    await nav(page, 'Plan');
    await expect(page.getByText(/^7 of 7 days planned/)).toBeVisible();
    await expect(page.locator('.week-strip img').first()).toBeVisible();
    await shot(page, '26_plan');
    await nav(page, 'Today');
    await expect(page.getByRole('article', { name: 'Planned for today' })).toHaveAttribute('data-key', after[0]!);
  });

  test('plans an outfit for a wedding in some weeks', async () => {
    await nav(page, 'Plan');
    await page.getByRole('button', { name: /^Plan a day further ahead/ }).click();
    await expect(page.getByRole('heading', { name: 'Plan a day' })).toBeVisible();
    const day = (n: number) => page.evaluate((k) => { const d = new Date(Date.now() + k * 86_400_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); }, n);
    await page.getByLabel('Which day?').fill(await day(21));
    await page.getByLabel('What is it for? (optional)').fill("Anna's wedding");
    await page.getByRole('radio', { name: 'Formal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Wear this on that day' }).first()).toBeVisible();
    await shot(page, '60_plan_a_day');
    const first = page.locator('.outfit-card').first();
    const key = await first.getAttribute('data-key');
    await page.getByRole('button', { name: 'Wear this on that day' }).first().click();
    const row = page.getByRole('region', { name: 'Further ahead' }).getByRole('button', { name: /Anna's wedding/ });
    await expect(row).toBeVisible();
    await shot(page, '61_further_ahead');
    // Another plan for the same day says what it would replace.
    await page.getByRole('button', { name: /^Plan a day further ahead/ }).click();
    const taken = page.getByText("Already planned: Anna's wedding. An outfit chosen here replaces it.");
    await expect(page.getByLabel('Which day?')).toHaveValue(await day(14));
    await expect(taken).toHaveCount(0);
    await page.getByLabel('Which day?').fill(await day(21));
    await expect(taken).toBeVisible();
    await page.goBack();
    await page.reload();
    await row.click();
    await expect(page.getByRole('region', { name: 'You will wear' }).locator('.outfit-card')).toHaveAttribute('data-key', key!);
    await expect(page.getByLabel('What is it for? (optional)')).toHaveValue("Anna's wedding");
    // It is moved to next week: then it is in the week, with its name.
    await page.getByLabel('Which day?').fill(await day(3));
    await page.evaluate(() => { // what shows between saving and leaving the screen
      const seen = ((window as never as { seen: string[] }).seen = []) as string[];
      new MutationObserver(() => { if (document.querySelector('.screen[role=alert]')) seen.push('error'); }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => (window as never as { seen: string[] }).seen)).toEqual([]);
    await page.getByRole('button', { name: /^(See|Plan) my week$/ }).click();
    const fourth = page.getByTestId('week-day').nth(3);
    await expect(fourth).toContainText("Anna's wedding");
    await expect(fourth.locator('.outfit-card')).toHaveAttribute('data-key', key!);
    await page.goBack();
    // Moved to tomorrow with a piece in the wash, it stays what was chosen and says so.
    await row.click();
    await page.getByLabel('Which day?').fill(await day(1));
    await page.getByRole('button', { name: 'Save changes' }).click();
    const wash = page.getByRole('switch', { name: /In the wash/ });
    await page.goto(`./#/item/${key!.split('-')[0]}`);
    await wash.click();
    await expect(wash).toBeChecked();
    await nav(page, 'Plan');
    await page.getByRole('button', { name: /^(See|Plan) my week$/ }).click();
    const tomorrow = page.getByTestId('week-day').nth(1);
    await expect(tomorrow.locator('.outfit-card')).toHaveAttribute('data-key', key!);
    await expect(tomorrow.getByText(/^In the wash: /)).toBeVisible();
    await shot(page, '84_week_in_the_wash');
    // Another one instead, by mistake: what was chosen comes back, and the day keeps its name either way.
    await tomorrow.getByRole('button', { name: 'Show another' }).click();
    await expect(tomorrow.locator('.outfit-card')).not.toHaveAttribute('data-key', key!);
    await expect(tomorrow).toContainText("Anna's wedding");
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(tomorrow.locator('.outfit-card')).toHaveAttribute('data-key', key!);
    await page.goto(`./#/item/${key!.split('-')[0]}`);
    await wash.click();
    await expect(wash).not.toBeChecked();
    await nav(page, 'Plan');
    await row.click();
    await page.getByRole('button', { name: 'Remove from my plan' }).click();
    await expect(page.getByText('Removed from your plan.')).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(page.evaluate(() => JSON.parse(localStorage.getItem('wm.week')!).names)).resolves.toEqual({});
  });

  test('when the forecast turns, only the days it no longer suits are planned again', async () => {
    await nav(page, 'Plan');
    await page.getByRole('button', { name: /^(See|Open|Plan) my week/ }).click();
    const days = page.getByTestId('week-day');
    const plan = () => days.evaluateAll((l) => l.map((e) => ({ key: e.querySelector('.outfit-card')?.getAttribute('data-key'), off: /may not suit/.test(e.textContent!) })));
    await expect(days.locator('.outfit-card')).toHaveCount(7);
    warmer = 7;
    await page.reload();
    const turned = page.getByRole('region', { name: 'The forecast has changed' });
    await expect(turned).toBeVisible();
    const before = await plan();
    const off = before.filter((d) => d.off).length;
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(7);
    await expect(turned).toContainText(off === 1 ? '1 day' : `${off} days`);
    await shot(page, '47_forecast_turned');
    await turned.getByRole('button').click();
    await expect(turned).toHaveCount(0);
    await expect(days.locator('.outfit-card')).toHaveCount(7);
    (await plan()).forEach((d, i) => before[i].off || expect(d.key, `day ${i} stays`).toBe(before[i].key));
    warmer = 0;
  });

  test('export then import a backup', async () => {
    await nav(page, 'Profile');
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export backup' }).click();
    const download = await dl;
    const path = fileURLToPath(new URL('../test-results/backup.json', import.meta.url));
    await download.saveAs(path);
    const backup = JSON.parse(readFileSync(path, 'utf8'));
    expect(backup.items.length).toBe(6);
    const pictures = Object.keys(backup.images);
    expect(pictures.filter((id) => !id.startsWith('cut:')).length).toBe(6);
    expect(pictures.length, 'also those without background').toBeGreaterThan(6);
    // Remove one item, then restore.
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Jeans,/ }).click();
    await page.getByRole('button', { name: 'Delete item' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('5 items', { exact: true })).toBeVisible();
    await nav(page, 'Profile');
    await page.getByTestId('import-input').setInputFiles(path);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click();
    await expect(page.getByText(/Backup restored: 6 items/)).toBeVisible();
    // Toasts dismiss themselves after about 3 s without any navigation.
    await expect(page.locator('.snackbar')).toBeEmpty({ timeout: 5000 });
    await nav(page, 'Wardrobe');
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    await expect(page.locator('.thumb img')).toHaveCount(6);
  });

  test('offline reload after the service worker installs', async () => {
    test.skip(!OFFLINE_APP(), 'needs the service worker');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Wardrobe', level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.fonts.load('600 20px "Inter Variable"').then((f) => f.length))).toBeGreaterThan(0);
    await expect(page.getByText('6 items', { exact: true })).toBeVisible();
    await shot(page, '15_offline_reload');
    await page.context().setOffline(false);
  });
  test('a picture shared from another app: yours already, or for the wish list', async () => {
    test.skip(!OFFLINE_APP(), 'needs the service worker');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const share = async (...files: string[]) => {
      const answer = await page.evaluate(async (all) => {
        const form = new FormData();
        all.forEach((b64, i) => form.append('photos', new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], `${i}.png`, { type: 'image/png' })));
        return (await fetch('./share', { method: 'POST', body: form, redirect: 'manual' })).type; // as the phone does for the installed app
      }, files.map((f) => readFileSync(QA(f)).toString('base64')));
      expect(answer).toBe('opaqueredirect');
      await page.goto('./#/add/shared');
    };
    await share('07_burgundy_jumper_wood.png');
    await expect(page.getByRole('heading', { name: 'Is it yours already?' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'The shared picture' })).toBeVisible();
    await shot(page, '44_shared');
    await page.getByRole('button', { name: /wish list/ }).click();
    await expect(page.getByRole('heading', { name: 'New wish' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What is it?' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
    await share('07_burgundy_jumper_wood.png');
    await page.getByRole('button', { name: /copy it with my clothes/ }).click();
    await expect(page.getByRole('heading', { name: 'Tap the top' })).toBeVisible();
    await page.goto('./#/wardrobe');
    // Several are sorted together.
    await share('07_burgundy_jumper_wood.png', '08_grey_tee_light.png');
    await expect(page.getByRole('list', { name: 'Photos to sort' }).getByRole('button')).toHaveCount(2);
    await page.getByRole('button', { name: 'Select all' }).click();
    await page.getByRole('button', { name: 'Remove 2 photos' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    // Opened again there is nothing left.
    await page.goto('./#/add/shared');
    await expect(page.locator('.snackbar')).toContainText('No picture arrived.');
    await page.goto('./#/wardrobe');
  });

  test('a new version of the app waits until what one is doing is done', async () => {
    test.skip(!OFFLINE_APP(), 'needs the service worker');
    const file = fileURLToPath(new URL('../dist/sw.js', import.meta.url));
    const fresh = async () => {
      await page.goto('./#/wardrobe');
      await page.reload();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.evaluate(() => void ((window as never as { old: boolean }).old = true));
    };
    const old = () => page.evaluate(() => (window as never as { old?: boolean }).old === true);
    /** As if one had been published, and the app was taken up again. */
    const publish = async () => {
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => void ((window as never as { sw: unknown }).sw = r!.active)));
      appendFileSync(file, `\n// ${Date.now()}`);
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()).then(() => undefined));
      await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => r!.waiting != null || r!.active !== (window as never as { sw: unknown }).sw));
      await page.waitForTimeout(3000);
    };
    await fresh();
    await publish().catch(() => undefined); // the page may be gone before it answers
    await expect.poll(() => old().catch(() => true)).toBe(false); // nothing is open: at once
    // A look that is being copied.
    await fresh();
    await nav(page, 'Ideas');
    await page.getByRole('button', { name: 'Copy a look from a picture' }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('09_four_pieces.jpg'));
    await expect(page.getByRole('img', { name: 'The look' })).toBeVisible();
    await publish();
    expect(await old()).toBe(true);
    await expect(page.getByRole('img', { name: 'The look' })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(() => old().catch(() => true), { timeout: 40_000 }).toBe(false); // a while after choosing a photo it waits anyway
    // A sheet, such as the one for touching up.
    await fresh();
    await nav(page, 'Plan');
    await page.getByRole('button', { name: /^Plan a day further ahead/ }).click();
    await page.getByRole('button', { name: 'Choose myself' }).click();
    await publish();
    expect(await old()).toBe(true);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.goBack();
    await expect.poll(() => old().catch(() => true), { timeout: 15_000 }).toBe(false);
  });

  test('copies a look from a picture with the own clothes nearest in colour', async () => {
    await nav(page, 'Ideas');
    await page.getByRole('button', { name: 'Copy a look from a picture' }).click();
    await expect(page.getByRole('heading', { name: 'A look you like, from your own clothes' })).toBeVisible();
    // Clothes that lie apart are found without a tap: a grey top, dark trousers and shoes.
    await page.getByTestId('gallery-input').setInputFiles(QA('09_four_pieces.jpg'));
    for (const part of [/^Top,/, /^Bottom,/, /^Shoes,/]) await expect(page.getByRole('region', { name: part }).locator('.thumb.on')).toHaveCount(1, { timeout: 60_000 });
    // Another picture starts afresh.
    // Someone in a white top, tan trousers and brown shoes, in front of a blue wall.
    const picture = await page.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 600 });
      const g = canvas.getContext('2d')!;
      for (const [c, ...box] of [['#5577aa', 0, 0, 400, 600], ['#f4f4f2', 100, 100, 200, 180], ['#c9ab80', 110, 280, 180, 220], ['#6b4226', 110, 500, 180, 60]] as [string, number, number, number, number][]) {
        g.fillStyle = c;
        g.fillRect(...box);
      }
      return canvas.toDataURL();
    });
    await page.getByTestId('gallery-input').setInputFiles({ name: 'look.png', mimeType: 'image/png', buffer: Buffer.from(picture.split(',')[1], 'base64') });
    const photo = page.getByTestId('review-photo');
    const tap = async (at: number) => {
      const box = (await photo.boundingBox())!;
      await photo.click({ position: { x: box.width / 2, y: box.height * at } });
    };
    await expect(page.getByRole('heading', { name: 'Tap the top' })).toBeVisible();
    await tap(0.3);
    await expect(page.getByRole('heading', { name: 'Tap the trousers or skirt' })).toBeVisible();
    await tap(0.65);
    await expect(page.getByRole('heading', { name: 'Tap the shoes' })).toBeVisible();
    await expect(page.getByRole('region', { name: /^Top,/ }).locator('.thumb.on')).toHaveAccessibleName(/white/i);
    const bottom = page.getByRole('region', { name: /^Bottom,/ });
    await expect(bottom.locator('.thumb.on')).toHaveAccessibleName(/^Chinos,/);
    await tap(0.88);
    await expect(page.getByRole('region', { name: /^Shoes,/ }).locator('.thumb.on')).toHaveCount(1);
    await shot(page, '58_copy_look');
    await bottom.getByRole('button', { name: /^Jeans,/ }).click();
    await expect(bottom.locator('.thumb.on')).toHaveAccessibleName(/^Jeans,/);
    await page.getByRole('button', { name: 'Save outfit' }).click();
    await expect(page.locator('.snackbar')).toHaveText('Outfit saved.');
    await expect(page).toHaveURL(/#\/plan$/);
  });

  test('a big wardrobe: pieces are found by part and by word when putting an outfit together', async () => {
    const kinds = ['T_SHIRT', 'SHIRT', 'JEANS', 'CHINOS', 'SNEAKERS', 'COAT'];
    const items = Array.from({ length: 48 }, (_, k) => ({ id: k + 1, imageId: 'none', category: kinds[k % 6], colors: [{ argb: k < 6 ? 0xffb00020 : 0xff1f3a93, proportion: 1 }], createdAt: k }));
    await nav(page, 'Profile');
    await page.getByTestId('import-input').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'wardrobe-match-backup', version: 2, exportedAt: '', profile: { onboardingComplete: true }, items, images: {}, outfits: [], wears: [], ratings: [] })) });
    await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click();
    await expect(page.getByText(/Backup restored: 48 items/)).toBeVisible();
    const phone = page.viewportSize()!;
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search your wardrobe' }).fill('red jeans');
    await expect(page.getByText('1 of 48 items')).toBeVisible();
    await page.getByRole('button', { name: 'Search', exact: true }).click(); // closing it shows everything again
    await expect(page.getByText('48 items', { exact: true })).toBeVisible();
    // The filter in use can be seen, also after coming back: the row has more than fits.
    const filters = page.getByRole('group', { name: 'Filters' });
    await filters.getByRole('button', { name: 'Shoes' }).click();
    await nav(page, 'Plan');
    await nav(page, 'Wardrobe');
    await expect(filters.getByRole('button', { name: 'Shoes' })).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 320, height: 700 });
    await filters.getByRole('button', { name: 'Favourites' }).click();
    await nav(page, 'Plan');
    await nav(page, 'Wardrobe');
    await expect(filters.getByRole('button', { name: 'Favourites' })).toBeInViewport({ ratio: 1 });
    await filters.getByRole('button', { name: 'All' }).click();
    await page.setViewportSize(phone);
    await nav(page, 'Plan');
    await page.getByRole('button', { name: 'Put your own outfit together' }).click();
    const pieces = page.locator('.pick-item');
    await expect(pieces).toHaveCount(48);
    await pieces.nth(30).scrollIntoViewIfNeeded();
    await expect(page.getByRole('group', { name: 'Show' })).toBeInViewport({ ratio: 0.9 }); // stays while scrolling
    const part = page.getByRole('group', { name: 'Show' });
    await part.getByRole('button', { name: 'Shoes' }).click();
    await expect(pieces).toHaveCount(8);
    await expect(pieces.first()).toBeInViewport({ ratio: 0.9 }); // from the start of the list
    await page.getByRole('button', { name: /^(?!cobalt).* sneakers$/i }).click();
    await part.getByRole('button', { name: 'All' }).click();
    await page.getByRole('searchbox', { name: 'Search your clothes' }).fill('red jeans');
    await expect(pieces).toHaveCount(1);
    await pieces.click();
    await expect(page.locator('.outfit-card')).toContainText('Missing top');
    await page.getByRole('searchbox', { name: 'Search your clothes' }).fill('zebra');
    await expect(page.getByText('Nothing matches')).toBeVisible();
    await page.getByRole('button', { name: 'Show everything' }).click();
    await expect(pieces).toHaveCount(48);
    await expect(page.locator('.pick-item[aria-pressed=true]')).toHaveCount(2); // hiding a piece does not unpick it
    await shot(page, '28_pick_from_many');
    await page.getByRole('button', { name: 'Save outfit' }).click();
  });

  test('with the large text of the phone settings, the names of the screens are whole', async () => {
    // As the phone does: every text half as large again, the boxes as they are.
    const cut = () => page.evaluate(() => {
      const texts = [...document.querySelectorAll<HTMLElement>('.nav-label, .topbar h1')];
      const sizes = texts.map((e) => [parseFloat(getComputedStyle(e).fontSize), parseFloat(getComputedStyle(e).lineHeight)]);
      texts.forEach((e, i) => { e.style.fontSize = `${sizes[i][0] * 1.5}px`; e.style.lineHeight = `${sizes[i][1] * 1.5}px`; });
      const found = texts.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent);
      if (document.documentElement.scrollWidth > innerWidth) found.push('the page is wider than the screen');
      texts.forEach((e) => { e.style.fontSize = ''; e.style.lineHeight = ''; });
      return found;
    });
    for (const tab of ['Today', 'Wardrobe', 'Plan', 'Profile']) {
      await nav(page, tab);
      expect(await cut(), tab).toEqual([]);
    }
  });

  test('a tie gets its own colour, not that of the floor it lies on', async () => {
    const photo = await page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 900, height: 1200 }), g = c.getContext('2d')!;
      g.fillStyle = '#e1dcd7';
      g.fillRect(0, 0, 900, 1200);
      g.fillStyle = '#28376a';
      for (const points of [[390, 120, 510, 120, 490, 220, 410, 220], [410, 220, 490, 220, 540, 950, 450, 1060, 360, 950]]) {
        g.beginPath();
        for (let i = 0; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
        g.fill();
      }
      return c.toDataURL('image/png').split(',')[1];
    });
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Add (item|your first item)$/ }).click();
    await page.getByTestId('gallery-input').setInputFiles({ name: 'tie.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') });
    await page.getByRole('button', { name: 'Accessory', exact: true }).click();
    await page.getByRole('button', { name: 'Tie / bow tie', exact: true }).click();
    await expect(page.getByTestId('draft-colours').getByRole('button', { name: /indigo.*main colour/i })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('draft-colours')).not.toContainText('light grey');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  });

  test('adding on a small phone: one question on each screen, none of them needs scrolling', async () => {
    await page.setViewportSize({ width: 360, height: 640 });
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /^Add (item|your first item)$/ }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('08_grey_tee_light.png'));
    const asks = async (question: string, step: number) => {
      await expect(page.getByRole('heading', { name: question })).toBeVisible();
      await expect(page.getByRole('progressbar', { name: `Step ${step} of 7` })).toBeVisible();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), `${question} fits`).toBeLessThanOrEqual(1);
    };
    const save = page.getByRole('button', { name: 'Save to wardrobe' });
    await asks('What is it?', 1);
    await expect(save, 'not before the kind is known').toHaveCount(0);
    // The app's guess answers the first question; here it cannot tell which kind of top.
    await page.getByRole('button', { name: 'Looks like a long-sleeved top' }).click({ timeout: 60_000 });
    await asks('Which kind of top?', 2);
    await page.goBack();
    await asks('What is it?', 1);
    await shot(page, '34_add_what');
    for (const [part, kind, one] of [['Bottom', 'bottoms', 'Joggers / tracksuit bottoms'], ['Accessory', 'accessory', 'Sunglasses'], ['Outerwear', 'outerwear', 'Gilet / body warmer']]) {
      await page.getByRole('button', { name: part, exact: true }).click();
      await asks(`Which kind of ${kind}?`, 2);
      await expect(page.getByRole('button', { name: one, exact: true })).toBeVisible();
      await page.goBack();
      await asks('What is it?', 1);
    }
    await page.getByRole('button', { name: 'Top', exact: true }).click(); // a tap answers and goes on
    await asks('Which kind of top?', 2);
    await page.getByRole('button', { name: 'T-shirt', exact: true }).click();
    await asks('Are these the colours?', 3);
    await expect(page.getByTestId('draft-colours').getByRole('button', { name: /main colour/ })).toBeVisible();
    await expect(save, 'the rest is filled in already').toBeVisible();
    await page.getByRole('button', { name: 'Pick from photo' }).click();
    await expect(page.getByTestId('review-photo')).toBeInViewport({ ratio: 0.9 });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await asks('Does it have a pattern?', 4);
    await expect(page.getByRole('button', { name: 'Solid', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Striped', exact: true }).click();
    await asks('How warm is it?', 5);
    // Back shows the answer given.
    await page.goBack();
    await asks('Does it have a pattern?', 4);
    await expect(page.getByRole('button', { name: 'Striped', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Next' }).click();
    await asks('How warm is it?', 5);
    await shot(page, '35_add_warmth');
    await page.getByRole('button', { name: 'Next' }).click();
    await asks('When do you wear it?', 6);
    await page.getByRole('button', { name: 'Summer', exact: true }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await asks('How dressy is it?', 7);
    // Whoever thinks better of it need not go back through every question.
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Discard this item?');
    await page.getByRole('button', { name: 'Keep editing' }).click();
    await page.getByLabel('Name (optional)').fill('Striped tee');
    await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0);
    await save.click();
    await page.getByRole('region', { name: 'Just added' }).getByRole('button', { name: 'Open Striped tee' }).click();
    await expect(page.getByRole('heading', { name: 'Striped tee', exact: true })).toBeVisible();
    await expect(page.locator('main')).toContainText('Striped');
    await expect(page.locator('main')).toContainText('Summer');
  });

  test('the wish list: kept apart, says what a piece would add, and becomes part of the wardrobe once bought', async () => {
    await nav(page, 'Wardrobe');
    const count = page.locator('main').getByText(/^\d+ items?$/);
    const before = parseInt((await count.textContent())!);
    await nav(page, 'Ideas');
    await page.getByRole('button', { name: /^Wish list/ }).click();
    await page.getByRole('button', { name: 'Add a wish' }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('07_burgundy_jumper_wood.png'));
    await page.getByRole('button', { name: 'Top', exact: true }).click();
    await page.getByRole('button', { name: /^Jumper/ }).click();
    await page.getByRole('button', { name: 'Save to wish list' }).click();
    await expect(page.getByText('On your wish list')).toBeVisible();
    await expect(page.getByTestId('worth')).toContainText('with your clothes');
    await expect(page.getByText('In the wash')).toHaveCount(0);
    await shot(page, '41_wish');
    await page.getByRole('button', { name: 'Match this' }).click();
    await expect(page.locator('.outfit-card').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Wear this|Save outfit)$/ })).toHaveCount(0);
    await page.goBack();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Wish list' })).toBeVisible();
    await expect(page.locator('.list-row', { hasText: 'with your clothes' })).toBeVisible();
    await shot(page, '42_wish_list');
    await nav(page, 'Wardrobe');
    await expect(count).toHaveText(`${before} ${before === 1 ? 'item' : 'items'}`);
    await nav(page, 'Ideas');
    await page.getByRole('button', { name: /^Wish list/ }).click();
    await page.locator('.list-row', { hasText: 'with your clothes' }).click();
    await page.getByRole('button', { name: 'I bought it' }).click();
    await expect(page.getByText('Not worn yet')).toBeVisible();
    await nav(page, 'Wardrobe');
    await expect(count).toHaveText(`${before + 1} items`);
    // Wished for once more, it says that there is one.
    await page.evaluate(() => { location.hash = '#/add/wish'; });
    await page.getByTestId('gallery-input').setInputFiles(QA('07_burgundy_jumper_wood.png'));
    await page.getByRole('alertdialog', { name: 'You added this photo before' }).getByRole('button', { name: 'Add again' }).click();
    await page.getByRole('button', { name: 'Top', exact: true }).click();
    await page.getByRole('button', { name: /^Jumper/ }).click();
    await page.getByRole('button', { name: 'Save to wish list' }).click();
    await expect(page.getByRole('region', { name: 'You have one like it' }).getByRole('button')).toHaveCount(1);
    await shot(page, '46_have_one');
    await page.getByRole('button', { name: 'Delete item' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: /jumper/i }).first().click();
    await page.getByRole('button', { name: 'Delete item' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(count).toHaveText(`${before} ${before === 1 ? 'item' : 'items'}`);
  });

  test('many photos: sorted later, removed, and saved a part at a time', async () => {
    const photo = async (colour: string) => ({ name: `${colour}.png`, mimeType: 'image/png', buffer: Buffer.from((await page.evaluate((c) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 400 });
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#eee'; g.fillRect(0, 0, 300, 400);
      g.fillStyle = c; g.fillRect(70, 80, 160, 240);
      return canvas.toDataURL();
    }, colour)).split(',')[1], 'base64') });
    const [grey, blue, navy] = [await photo('#888888'), await photo('#4a6a90'), await photo('#1b2a4a')];
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByTestId('gallery-input').setInputFiles([grey, { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') }, blue, navy]);
    const toSort = page.getByRole('list', { name: 'Photos to sort' }).getByRole('button');
    await expect(page.locator('.snackbar')).toHaveText("1 photo couldn't be opened.");
    await expect(toSort).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Leaving asks nothing: they wait, also after the app was closed.
    await page.goBack();
    await expect(page.getByRole('region', { name: 'New photos' })).toContainText('3 new photos are waiting.');
    await page.reload();
    await page.getByRole('region', { name: 'New photos' }).getByRole('button', { name: 'Continue' }).click();
    await expect(toSort).toHaveCount(3);
    await toSort.nth(2).click();
    await page.getByRole('button', { name: 'Remove 1 photo' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(toSort).toHaveCount(2);
    await toSort.first().click();
    await page.getByRole('button', { name: 'Choose kind (1)' }).click();
    await otherwise(page);
    for (const answer of ['Top', 'T-shirt']) await page.getByRole('dialog').getByRole('button', { name: answer, exact: true }).click();
    await page.getByRole('button', { name: 'Save 1 item' }).click();
    await expect(page.locator('.snackbar')).toHaveText('Saved 1 item. 1 photo left to sort.');
    // More can join those that wait.
    await page.getByTestId('gallery-input').setInputFiles([grey, blue, await photo('#111111')]); // of which one is saved and one waits already
    await expect(page.locator('.snackbar')).toHaveText('2 photos were left out: you added them before.');
    await expect(toSort).toHaveCount(2);
    // One after the other, each with its photo, and the next comes by itself.
    await page.getByRole('button', { name: 'One by one' }).click();
    const asked = page.getByRole('dialog');
    await expect(asked).toContainText('1 of 2');
    await expect(asked.locator('.ask-photo img')).toBeVisible();
    await otherwise(page);
    for (const answer of ['Bottom', 'Jeans']) await asked.getByRole('button', { name: answer, exact: true }).click();
    await expect(asked).toContainText('2 of 2');
    await shot(page, '56_one_by_one');
    await asked.getByRole('button', { name: 'Skip' }).click();
    await expect(asked).toHaveCount(0);
    await expect(toSort).toHaveCount(1);
    await page.getByRole('button', { name: 'Select all' }).click();
    await page.getByRole('button', { name: 'Choose kind (1)' }).click();
    await otherwise(page);
    for (const answer of ['Bottom', 'Jeans']) await page.getByRole('dialog').getByRole('button', { name: answer, exact: true }).click();
    await page.getByRole('button', { name: 'Save 2 items' }).click();
    await expect(page.getByRole('region', { name: 'Just added' })).toContainText('2 pieces added');
    await nav(page, 'Wardrobe');
    await expect(page.getByRole('region', { name: 'New photos' })).toHaveCount(0);
    await page.setViewportSize({ width: 360, height: 780 });
  });

  test('several pieces on one photo become an item each', async () => {
    // Put together from photos of "Clothing dataset small" (CC0): a top, trousers, shorts and a pair of shoes.
    await nav(page, 'Wardrobe');
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByTestId('gallery-input').setInputFiles(QA('09_four_pieces.jpg'));
    const several = page.getByRole('button', { name: 'Several pieces? Make an item of each' });
    await several.click({ timeout: 60_000 });
    // It takes some seconds: the photo stays in sight, and one can think better of it.
    await expect(page.getByText('Finding the pieces…')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Garment photo' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'What is it?' })).toBeVisible();
    await several.click();
    const toSort = page.getByRole('list', { name: 'Photos to sort' }).getByRole('button');
    await expect(toSort).toHaveCount(4, { timeout: 60_000 });
    await expect(page.getByText('Looking at the photos…')).toHaveCount(0, { timeout: 60_000 });
    await shot(page, '59_one_photo_four_pieces');
    // Among others it is found too.
    await page.getByTestId('gallery-input').setInputFiles([QA('08_grey_tee_light.png'), QA('09_four_pieces.jpg')]);
    await page.getByRole('button', { name: 'Split the photo with several pieces' }).click({ timeout: 60_000 });
    await expect(page.getByText(/^1 photo was left out|photos were left out/)).toHaveCount(0);
    await expect(toSort).toHaveCount(5, { timeout: 60_000 });
    await page.getByRole('button', { name: 'Select all' }).click();
    await page.getByRole('button', { name: 'Remove 5 photos' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await nav(page, 'Wardrobe');
  });

  test('on a trip, Today knows the place and what is in the bag', async ({ browser }) => {
    const context = await browser.newContext({ ...test.info().project.use, viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
    const phone = await context.newPage();
    await mockOpenMeteo(phone);
    await phone.goto('./#/profile');
    const items = ['SHIRT', 'JEANS', 'SNEAKERS', 'POLO', 'SKIRT'].map((category, k) => ({ id: k + 1, uid: `u${k}`, imageId: 'none', category, colors: [{ argb: 0xff1f3a93, proportion: 1 }], createdAt: k }));
    await phone.getByTestId('import-input').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'wardrobe-match-backup', version: 2, exportedAt: '', profile: { onboardingComplete: true, location: { name: 'London', latitude: 51.5, longitude: -0.1 } }, items, images: {}, outfits: [], wears: [], ratings: [] })) });
    await expect(phone.getByText(/Backup restored/)).toBeVisible();
    await nav(phone, 'Today');
    await expect(phone.getByTestId('condition')).toHaveText('Cloudy now');
    await nav(phone, 'Plan');
    await phone.getByRole('button', { name: /^Plan a trip/ }).click();
    await phone.getByRole('button', { name: 'Plan outfits' }).click();
    await expect(phone.getByRole('region', { name: 'Your trip' })).toBeVisible();
    // A day's outfit can be another one, or chosen by hand; the packing list follows.
    const second = phone.locator('.outfit-card').nth(1);
    const before = await second.getAttribute('data-key');
    await phone.getByRole('button', { name: 'Show another' }).nth(1).click();
    await expect(second).not.toHaveAttribute('data-key', before!);
    await phone.getByRole('button', { name: 'Choose myself' }).nth(1).click();
    const pick = phone.getByRole('dialog', { name: /^What will you wear on/ });
    for (const name of [/polo/i, /skirt/i, /sneakers/i]) await pick.locator('.pick-grid').getByRole('button', { name }).click();
    await pick.getByRole('button', { name: 'Plan these 3 pieces' }).click();
    await expect(second).toHaveAttribute('data-key', '3-4-5');
    await expect(phone.locator('#pack-h ~ ul')).toContainText(/skirt/i);
    await phone.evaluate(() => { // to Rome, with one shirt, the jeans and the shoes
      const t = JSON.parse(localStorage.getItem('wm.trip')!);
      localStorage.setItem('wm.trip', JSON.stringify({ ...t, place: { ...t.place, name: 'Rome', latitude: 41.89, longitude: 12.48 }, days: t.days.slice(0, 4).map((d: object) => ({ ...d, itemIds: [1, 2, 3] })) }));
    });
    requests.length = 0;
    await nav(phone, 'Today');
    await expect(phone.getByTestId('on-trip')).toContainText('In Rome: only what you packed.');
    await expect.poll(() => requests.some((u) => /latitude=41\.89/.test(u))).toBe(true);
    await expect(phone.getByRole('main')).not.toContainText(/polo|skirt/i);
    await expect(phone.getByRole('button', { name: 'See my trip' })).toBeVisible();
    await shot(phone, '57_on_a_trip');
    // My week has the days there as they were packed for, and plans only the others.
    await nav(phone, 'Plan');
    await phone.getByRole('button', { name: /^(Plan|See) my week$/ }).click();
    const day = phone.getByTestId('week-day');
    await expect(day).toHaveCount(7);
    await expect(day.filter({ hasText: 'In Rome' })).toHaveCount(4);
    await expect(day.nth(3).getByRole('button', { name: 'See my trip' })).toBeVisible();
    await expect(day.nth(3)).not.toContainText(/polo|skirt/i);
    await expect(day.nth(4).getByRole('button', { name: 'Show another' })).toBeVisible();
    expect(await phone.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('wm.week')!).days).length)).toBe(3);
    await nav(phone, 'Today');
    requests.length = 0;
    await phone.getByRole('button', { name: "I'm not there" }).click();
    await expect(phone.getByTestId('on-trip')).toHaveCount(0);
    await expect.poll(() => requests.some((u) => /latitude=51\.5/.test(u))).toBe(true);
    await expect(phone.getByRole('main')).toContainText(/polo|skirt/i);
    await context.close();
  });

  test('opened again the next morning, every screen knows the new day', async ({ browser }) => {
    const context = await browser.newContext({ ...test.info().project.use, viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
    const phone = await context.newPage();
    await mockOpenMeteo(phone);
    const wake = async (time: string) => {
      await phone.clock.setSystemTime(new Date(time));
      await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    };
    await phone.clock.setSystemTime(new Date('2026-12-31T23:30:00'));
    await phone.goto('./#/profile');
    const items = ['SHIRT', 'JEANS', 'SNEAKERS'].map((category, k) => ({ id: k + 1, imageId: 'none', category, colors: [{ argb: 0xff1f3a93, proportion: 1 }], createdAt: k }));
    await phone.getByTestId('import-input').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'wardrobe-match-backup', version: 2, exportedAt: '', profile: { onboardingComplete: true, location: { name: 'London', latitude: 51.5, longitude: -0.1 } }, items, images: {}, outfits: [], wears: [], ratings: [] })) });
    await expect(phone.getByText(/Backup restored/)).toBeVisible();

    await nav(phone, 'Today');
    await expect(phone.getByTestId('condition')).toHaveText('Cloudy now');
    await phone.getByRole('button', { name: /Cloudy now/ }).click();
    await phone.getByRole('button', { name: 'Set manually' }).click();
    await phone.getByRole('button', { name: 'Snow', exact: true }).click();
    await phone.getByRole('button', { name: 'Use this weather' }).click();
    await expect(phone.getByTestId('condition')).toHaveText('Snow');
    await wake('2027-01-01T08:00:00');
    await expect(phone.getByTestId('condition'), 'weather set by hand is for that day').toHaveText('Cloudy now');

    await nav(phone, 'Plan');
    await phone.getByRole('button', { name: /^Wear history/ }).click();
    await phone.getByRole('button', { name: 'Log what you wore' }).waitFor();
    await expect(phone.getByRole('heading', { name: 'January 2027' })).toBeVisible();
    await wake('2027-02-01T08:00:00');
    await expect(phone.getByRole('heading', { name: 'February 2027' })).toBeVisible();
    await expect(phone.locator('.cal-day.today')).toHaveText('1');
    await expect(phone.locator('.cal-day.sel')).toHaveText('1'); // so "Log what you wore" is about today
    await phone.getByRole('button', { name: 'Log what you wore' }).click();
    await phone.locator('.pick-item').first().click();
    await wake('2027-02-02T00:01:00');
    await expect(phone.getByRole('button', { name: 'Log 1 piece' })).toBeVisible(); // midnight does not throw away the picks
    await context.close();
  });

  test('offers to install the app, and to back up a wardrobe that is only on this phone', async ({ browser }) => {
    const context = await browser.newContext({ ...test.info().project.use, viewport: { width: 360, height: 780 }, serviceWorkers: 'block', acceptDownloads: true });
    const phone = await context.newPage();
    await phone.goto('./');
    await expect(phone.getByRole('heading', { name: 'Your first outfit in three steps' })).toBeVisible();
    const install = phone.getByRole('region', { name: 'Install the app' });
    if (test.info().project.name === 'safari') await expect(install).toContainText('Add to Home Screen');
    else {
      await expect(install).toHaveCount(0); // the browser has not offered it
      await phone.evaluate(() => {
        const w = window as unknown as { asked: number };
        w.asked = 0;
        dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: () => { w.asked++; return Promise.resolve({ outcome: 'accepted' }); } }));
      });
      await install.getByRole('button', { name: 'Install' }).click();
      expect(await phone.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1);
      await expect(install).toHaveCount(0);
    }

    // Ten new pieces, typed in here because a restored backup counts as kept.
    await phone.evaluate(() => new Promise<void>((done, fail) => {
      const open = indexedDB.open('wardrobe-match');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('items', 'readwrite');
        for (let k = 1; k <= 10; k++) tx.objectStore('items').put({ id: k, uid: crypto.randomUUID(), imageId: 'none', name: null, category: 'SHIRT', colors: [], warmth: 2, formality: 'CASUAL', pattern: 'SOLID', waterResistant: false, seasons: [], favorite: false, createdAt: Date.now(), modifiedAt: Date.now() });
        tx.oncomplete = () => (open.result.close(), done());
        tx.onerror = () => fail(tx.error);
      };
    }));
    await phone.evaluate(() => localStorage.setItem('wm.profilePromptDismissed', '1'));
    await phone.goto('./?again#/wardrobe');
    const card = phone.getByRole('region', { name: 'Backup' });
    await expect(card).toContainText('10 pieces are only on this device');
    await shot(phone, '29_backup_reminder');
    const file = phone.waitForEvent('download');
    await card.getByRole('button', { name: 'Save a backup' }).click();
    expect((await file).suggestedFilename()).toMatch(/^wardrobe-match-backup-/);
    await expect(card).toHaveCount(0);
    await phone.reload();
    await expect(phone.getByText('10 items', { exact: true })).toBeVisible();
    await expect(card).toHaveCount(0);
    await context.close();
  });

  test('goes on removing backgrounds after the app was closed halfway, and fits a phone held sideways', async ({ browser }) => {
    const context = await browser.newContext({ ...test.info().project.use, viewport: { width: 740, height: 340 }, serviceWorkers: 'block' });
    const phone = await context.newPage();
    await mockOpenMeteo(phone);
    await phone.goto('./');
    // On a new phone the first screen says how the clothes come back, and their backgrounds go by themselves.
    await phone.getByRole('button', { name: 'I already have a wardrobe' }).click();
    const back = phone.getByRole('dialog', { name: 'Get your clothes back' });
    await expect(back.getByRole('button', { name: 'Choose backup file' })).toBeVisible();
    await back.getByTestId('restore-input').setInputFiles(fileURLToPath(new URL('../test-results/backup.json', import.meta.url)));
    await expect(phone.getByText(/Backup restored: 6 items/)).toBeVisible();
    await expect(back).toHaveCount(0);
    await phone.goto('./#/wardrobe');
    await expect(phone.locator('.grid .cutout img').first()).toBeVisible({ timeout: 60_000 });
    await phone.reload();
    await expect(phone.locator('.grid .cutout')).toHaveCount(6, { timeout: 60_000 });
    await expect(phone.getByRole('region', { name: 'Backgrounds' })).toHaveCount(0);

    await phone.goto('./#/today');
    const card = phone.locator('.stage').first();
    const nav = (await phone.getByRole('navigation', { name: 'Main' }).boundingBox())!;
    await expect(card.locator('.look img').first()).toBeVisible();
    const look = (await card.locator('.look').boundingBox())!;
    expect(look.y + look.height, 'the whole outfit is on the screen').toBeLessThanOrEqual(340);
    expect(look.x + look.width <= nav.x || look.y + look.height <= nav.y, 'the bar does not cover the clothes').toBe(true);
    const wear = (await card.getByRole('button', { name: 'Wear this' }).boundingBox())!;
    expect(wear.y + wear.height, 'nor the button').toBeLessThanOrEqual(nav.y);
    await context.close();
  });

  test('the content security policy is on and blocked nothing', async () => {
    expect(blocked).toEqual([]);
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
    const stoppedBy = await page.evaluate(() => new Promise<string>((done) => {
      document.addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective));
      fetch('https://example.com/').then(() => done('not blocked'), () => undefined);
    }));
    expect(stoppedBy).toBe('connect-src');
  });
});

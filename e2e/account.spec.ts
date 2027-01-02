// Accounts and sync in a real browser: two devices on one account, against a fake Supabase in memory that keeps
// the server's rules (newest edit wins, server_updated_at stamps). The real SQL is tested by scripts/test-supabase.sh.
import { expect, test, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ACCOUNTS_URL } from '../playwright.config';

const QA = (f: string) => fileURLToPath(new URL(`../test/qa-images/${f}`, import.meta.url));
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'test@example.com', app_metadata: { provider: 'email' }, user_metadata: {}, aud: 'authenticated' };
const PASSWORD = 'correct horse';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };

type Row = { id?: string; data: unknown; modified_at: string; server_updated_at: string; deleted?: boolean; photo_path?: string | null };

class FakeSupabase {
  tables = new Map<string, Map<string, Row>>(['items', 'outfits', 'wears', 'ratings', 'profiles'].map((t) => [t, new Map()]));
  photos = new Set<string>();
  deleted = false;
  down = false;
  /** What is asked of the shop-style pictures, and what comes back: a file, or why not. */
  shop = { asked: [] as string[], answer: '08_grey_tee_light.png' };
  private clock = 0;

  session() {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return { access_token: `${part({ alg: 'HS256' })}.${part({ sub: USER.id, exp })}.x`, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: USER };
  }

  async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const send = (json: unknown, status = 200) => route.fulfill({ status, headers: { ...CORS, 'x-supabase-api-version': '2024-01-01' }, json });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
    if (path === '/auth/v1/settings') return send({ external: { google: true, email: true } });
    if (this.down) return send({ message: 'The server is down' }, 500);
    // Google's own pages: which account, then whether it may. Each leaves a step in the history.
    if (path === '/auth/v1/authorize') {
      const page = (link: string, text: string) => route.fulfill({ contentType: 'text/html', body: `<a href="${link.replaceAll('&', '&amp;')}">${text}</a>` });
      return url.searchParams.has('chosen') ? page(`${url.searchParams.get('redirect_to')}?code=from-google`, 'Allow') : page(`${url}&chosen=1`, 'Choose account');
    }
    if (path === '/auth/v1/token' && req.postDataJSON().auth_code === 'from-google') return send(this.session());
    if (path === '/auth/v1/token') {
      const ok = !this.deleted && req.postDataJSON().password === PASSWORD;
      return ok ? send(this.session()) : send({ code: 'invalid_credentials', message: 'Invalid login credentials' }, 400);
    }
    if (this.deleted && path.startsWith('/auth/')) return send({ code: 'user_not_found', message: 'User from sub claim in JWT does not exist' }, 403);
    if (path === '/auth/v1/user') return send(USER);
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS });
    if (path === '/rest/v1/rpc/server_time') return send(new Date().toISOString());
    if (path === '/rest/v1/rpc/delete_account') {
      this.deleted = true;
      this.tables.forEach((t) => t.clear());
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (path === '/functions/v1/shop-photo') {
      this.shop.asked.push(`${req.headers().authorization?.slice(0, 7)} ${req.postDataBuffer()!.toString('latin1')}`);
      const a = this.shop.answer;
      return a.endsWith('.png') ? route.fulfill({ headers: { ...CORS, 'content-type': 'image/jpeg' }, body: readFileSync(QA(a)) }) : send({ why: a }, a === 'today' ? 429 : 422);
    }
    const table = this.tables.get(path.replace('/rest/v1/', ''));
    if (table && req.method() === 'POST') {
      for (const r of req.postDataJSON() as Row[]) {
        const key = r.id ?? 'profile';
        const old = table.get(key);
        if (old && r.modified_at < old.modified_at) continue;
        this.clock = Math.max(this.clock + 1, Date.now());
        table.set(key, { ...r, server_updated_at: new Date(this.clock).toISOString() });
      }
      return route.fulfill({ status: 201, headers: CORS });
    }
    if (table) {
      const since = url.searchParams.get('server_updated_at')?.replace('gte.', '') ?? '';
      return send([...table.values()].filter((r) => r.server_updated_at >= since).sort((a, b) => a.server_updated_at.localeCompare(b.server_updated_at)));
    }
    const photo = path.replace('/storage/v1/object/photos/', '');
    if (path === '/storage/v1/object/list/photos') return send([...this.photos].map((p) => ({ name: p.split('/')[1], id: p })));
    if (path === '/storage/v1/object/photos' && req.method() === 'DELETE') {
      for (const p of req.postDataJSON().prefixes as string[]) this.photos.delete(p);
      return send([]);
    }
    if (req.method() === 'POST' || req.method() === 'PUT') {
      this.photos.add(photo);
      return send({ Key: `photos/${photo}`, Id: photo });
    }
    return this.photos.has(photo) ? route.fulfill({ headers: { ...CORS, 'content-type': 'image/png' }, body: readFileSync(QA('08_grey_tee_light.png')) }) : send({ message: 'not found' }, 404);
  }
}

test.describe.serial('Accounts and sync', () => {
  const server = new FakeSupabase();
  let one: Page;
  let two: Page;
  const names = (p: Page) => p.locator('.grid .thumb').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')!.split(',')[0]));
  const go = (p: Page, path: string) => p.evaluate((h) => { location.hash = h; }, `#/${path}`);

  async function device(browser: Browser) {
    const context: BrowserContext = await browser.newContext({ ...test.info().project.use, viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
    await context.route(`${ACCOUNTS_URL}/**`, (r) => server.handle(r));
    const page = await context.newPage();
    // Every piece here has the same photo, which the app notices.
    await page.addLocatorHandler(page.getByRole('alertdialog', { name: 'You added this photo before' }), (d) => d.getByRole('button', { name: 'Add again' }).click());
    await page.goto('./');
    return page;
  }
  async function add(p: Page, name: string) {
    await go(p, 'add');
    await p.getByTestId('gallery-input').setInputFiles(QA('08_grey_tee_light.png'));
    await p.getByRole('button', { name: 'Top', exact: true }).click();
    await p.getByRole('button', { name: 'T-shirt', exact: true }).click();
    await expect(p.getByTestId('draft-colours').getByRole('button', { name: /main colour/ })).toBeVisible();
    for (const _ of [4, 5, 6, 7]) await p.getByRole('button', { name: 'Next' }).click();
    await p.getByLabel('Name (optional)').fill(name);
    await p.getByRole('button', { name: 'Save to wardrobe' }).click();
    await expect(p.getByRole('region', { name: 'Just added' })).toContainText(`${name} added`);
  }
  async function signIn(p: Page, password = PASSWORD) {
    await go(p, 'account');
    await p.getByLabel('Email').fill(USER.email);
    await p.getByLabel('Password').fill(password);
    await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  }
  async function sync(p: Page) {
    await go(p, 'account');
    await p.getByRole('button', { name: 'Sync now' }).click();
    await expect(p.getByTestId('sync-status')).toContainText(/Synced \d/);
    await go(p, 'wardrobe');
  }
  async function askToSignOut(p: Page) {
    await go(p, 'account');
    await p.getByRole('button', { name: 'Sign out' }).click();
    await p.getByText('Remove it from this device').click();
    await p.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  }

  test.beforeAll(async ({ browser }) => {
    one = await device(browser);
    two = await device(browser);
  });

  test('after signing in with Google, Back leads to where one was, not to the sign-in pages', async ({ browser }) => {
    const p = await device(browser);
    const google = p.getByRole('button', { name: 'Continue with Google' });
    await p.getByRole('link', { name: 'Wardrobe' }).click();
    await expect(p.getByRole('heading', { name: 'Wardrobe', level: 1 })).toBeVisible();
    await go(p, 'account');
    // Changing one's mind at Google: Back leads to the account screen, and once more to the wardrobe.
    await google.click();
    await expect(p.getByRole('link', { name: 'Choose account' })).toBeVisible();
    await p.goBack();
    await expect(google).toBeVisible();
    await p.waitForTimeout(500);
    await p.goBack();
    await expect(p).toHaveURL(/#\/wardrobe$/);
    await go(p, 'account');
    await google.click();
    await p.getByRole('link', { name: 'Choose account' }).click();
    await p.getByRole('link', { name: 'Allow' }).click();
    await expect(p.getByTestId('account-email')).toContainText(USER.email);
    await expect(p).toHaveURL(/#\/account$/);
    await expect(p.getByTestId('sync-status')).toContainText(/Synced/);
    await p.goBack();
    await expect(p).toHaveURL(/#\/wardrobe$/);
    await expect(p.getByRole('heading', { name: 'Wardrobe', level: 1 })).toBeVisible();
    await p.context().close();
  });

  test('a wrong password says so', async () => {
    await signIn(one, 'wrong password');
    await expect(one.getByRole('alert')).toHaveText('Invalid login credentials');
  });

  test('two devices are merged into one wardrobe, photos included', async () => {
    await add(one, 'From one');
    await add(two, 'From two');
    await signIn(one);
    await expect(one.getByTestId('sync-status')).toContainText(/Synced \d/);
    await signIn(two);
    await expect(two.getByTestId('sync-status')).toContainText(/Synced \d/);
    await sync(one);
    for (const p of [one, two]) {
      await go(p, 'wardrobe');
      await expect(p.getByText('2 items', { exact: true })).toBeVisible();
      expect((await names(p)).sort()).toEqual(['From one', 'From two']);
      await expect(p.locator('.thumb img')).toHaveCount(2);
    }
    // What came from the other device stands free too, without anyone asking for it.
    for (const p of [one, two]) await expect(p.locator('.thumb .cutout img')).toHaveCount(2, { timeout: 60_000 });
  });

  test('shop-style pictures: by themselves for what is added, of the piece without the room, and with a way back', async () => {
    test.slow();
    await go(one, 'wardrobe');
    await expect.poll(() => one.locator('.grid .cutout img').count(), { timeout: 60_000 }).toBeGreaterThan(0);
    // Nobody has to look for a switch: a piece is added, and its picture follows.
    await expect.poll(() => one.evaluate(() => document.querySelectorAll('.spinner').length), { timeout: 60_000 }).toBe(0);
    await go(one, 'add');
    await expect(one.getByText(/An AI then redraws the piece, and only that/)).toBeVisible(); // said before, not after
    const first = server.shop.asked.length;
    await add(one, 'Shop tee');
    await expect(one.getByRole('region', { name: 'Just added' })).toContainText('Making the shop picture', { timeout: 60_000 });
    await expect.poll(() => server.shop.asked.length, { timeout: 30_000 }).toBeGreaterThan(first);
    await expect(one.getByRole('region', { name: 'Just added' })).toContainText('Its picture is ready', { timeout: 60_000 });
    await go(one, 'profile');
    const on = one.getByRole('switch', { name: /Shop-style pictures/ });
    await expect(on).toBeChecked();
    await expect(one.getByText(/sent to Cloudflare/)).toBeVisible();
    const sent = server.shop.asked[first];
    expect(sent.startsWith('Bearer ')).toBe(true);
    expect(sent).toContain('t-shirt');
    expect(sent.length).toBeLessThan(600_000);
    const asked = server.shop.asked.length;

    await go(one, 'wardrobe');
    await one.locator('.grid .thumb').first().click();
    await expect(one.getByRole('button', { name: 'Undo picture changes' })).toBeVisible();
    await one.getByRole('button', { name: 'Undo picture changes' }).click();
    const again = one.getByRole('button', { name: 'Make a shop picture' });
    await expect(again).toBeVisible({ timeout: 30_000 });
    await one.reload(); // is not made again behind one's back
    await expect(again).toBeVisible();
    await one.waitForTimeout(1500);
    expect(server.shop.asked).toHaveLength(asked);

    server.shop.answer = '07_burgundy_jumper_wood.png';
    await again.click();
    await expect(one.locator('.snackbar')).toContainText('did not look like your piece', { timeout: 30_000 });
    server.shop.answer = 'today';
    await again.click();
    await expect(one.locator('.snackbar')).toContainText('No more shop pictures today');
    server.shop.answer = '08_grey_tee_light.png';
    await again.click();
    await expect(one.getByRole('button', { name: 'Undo picture changes' })).toBeVisible({ timeout: 30_000 });
    await go(one, 'profile');
    await on.uncheck();
    // The other device gets it too, without drawing it itself.
    const drawn = server.shop.asked.length;
    const piece = (p: Page) => p.locator('.grid .thumb').first();
    await sync(one);
    await sync(two);
    expect([...server.photos.keys()].some((k) => k.endsWith('.shop'))).toBe(true);
    await go(two, 'wardrobe');
    await piece(two).click();
    await expect(two.getByRole('button', { name: 'Undo picture changes' })).toBeVisible();
    await expect(two.locator('.detail-photo.cutout img')).toBeVisible();
    expect(server.shop.asked).toHaveLength(drawn);

    // With the switch off, and even with the whole photo on show, the piece itself offers it: what is sent is shown first.
    await go(one, 'wardrobe');
    await one.locator('.grid .thumb').first().click();
    await one.getByRole('button', { name: 'Show the photo again' }).click();
    const before = server.shop.asked.length;
    await one.waitForTimeout(600);
    await again.click();
    const sheet = one.getByRole('dialog', { name: 'Make a shop picture?' });
    await expect(sheet.getByText(/sent to Cloudflare/)).toBeVisible();
    await expect(sheet.locator('img')).toBeVisible({ timeout: 30_000 });
    expect(server.shop.asked).toHaveLength(before);
    await sheet.getByRole('button', { name: 'Make it' }).click();
    await expect(one.getByRole('button', { name: 'Undo picture changes' })).toBeVisible({ timeout: 30_000 });
    await go(one, 'profile');
    await expect(on).toBeChecked(); // new pieces are redrawn from now on

    // A piece that cannot be cut out: the home page asks for its whole photo, and sends nothing before.
    const whole = server.shop.asked.length;
    await one.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('wardrobe-match'); q.onsuccess = () => r(q.result); });
      const items = await new Promise<{ imageId: string; id: number }[]>((r) => { const q = db.transaction('items').objectStore('items').getAll(); q.onsuccess = () => r(q.result); });
      localStorage.setItem('wm.shopAsk', JSON.stringify([items[0].imageId]));
      const tx = db.transaction(['images', 'items'], 'readwrite');
      tx.objectStore('images').delete('cut:' + items[0].imageId);
      tx.objectStore('items').put({ ...items[0], shopAt: 0, modifiedAt: Date.now() + 1000 }); // newer than what the account has, or a sync brings its picture back
      await new Promise((r) => (tx.oncomplete = r));
      localStorage.setItem('wm.photosAsTheyAre', JSON.stringify([items[0].imageId]));
    });
    await one.reload();
    await go(one, 'today');
    const card = one.getByRole('region', { name: 'Just added' });
    await expect(card).toContainText('Help it with your finger, or let an AI draw it from the whole photo');
    await expect(card.getByRole('button', { name: 'Make a shop picture' })).toBeVisible();
    await card.getByRole('button', { name: 'Cut it out' }).click();
    await expect(one.getByRole('dialog', { name: 'What is missing?' }).locator('canvas')).toBeVisible({ timeout: 60_000 });
    await one.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    expect(server.shop.asked).toHaveLength(whole);
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
    await go(one, 'profile');
    await on.uncheck();

    // Clothes from before there were shop pictures: the home page offers them, also those still on their photo.
    await two.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('wardrobe-match'); q.onsuccess = () => r(q.result); });
      const items = await new Promise<{ imageId: string; shopAt?: number }[]>((r) => { const q = db.transaction('items').objectStore('items').getAll(); q.onsuccess = () => r(q.result); });
      const tx = db.transaction(['images', 'items'], 'readwrite');
      const [first, ...more] = items.slice(0, 2);
      tx.objectStore('images').delete('cut:' + first.imageId);
      for (const i of [first, ...more]) tx.objectStore('items').put({ ...i, createdAt: 1000, shopAt: undefined });
      await new Promise((r) => (tx.oncomplete = r));
    });
    await two.reload();
    await go(two, 'today');
    const offer = two.getByRole('region', { name: 'Shop pictures' });
    await expect(offer).toContainText(/Only the cut-out piece is sent to Cloudflare/);
    const unasked = server.shop.asked.length;
    await two.waitForTimeout(600);
    expect(server.shop.asked).toHaveLength(unasked); // nothing before the answer
    await expect(offer).toContainText('2 pieces');
    await offer.getByRole('button', { name: 'Make them' }).click();
    await expect(offer).toContainText('The shop pictures are ready', { timeout: 60_000 });
    expect(server.shop.asked).toHaveLength(unasked + 2);
    await offer.getByRole('button', { name: 'Close' }).click();
    await expect(offer).toHaveCount(0);
    await go(two, 'profile');
    await two.getByRole('switch', { name: /Shop-style pictures/ }).uncheck();
  });

  test('a change made offline is uploaded by itself when back online', async () => {
    await one.context().setOffline(true);
    await add(one, 'Offline tee');
    await go(one, 'account');
    await expect(one.getByTestId('sync-status')).toContainText('Offline', { timeout: 10_000 });
    await one.context().setOffline(false);
    await expect.poll(() => server.tables.get('items')!.size).toBe(4);
    await sync(two);
    await expect(two.getByText('4 items', { exact: true })).toBeVisible();
  });

  test('signing out warns before it loses changes that could not be uploaded', async () => {
    server.down = true;
    await add(two, 'Not uploaded');
    await askToSignOut(two);
    const warning = two.getByRole('alertdialog', { name: 'Sign out and lose changes?' });
    await expect(warning).toBeVisible();
    await warning.getByRole('button', { name: 'Cancel' }).click();
    await expect(two.getByTestId('account-email')).toBeVisible();
    server.down = false;
    await sync(two);
    expect(server.tables.get('items')!.size).toBe(5);
  });

  test('signing out can empty this device, and signing in brings everything back', async () => {
    const reloaded = two.waitForEvent('load');
    await askToSignOut(two);
    await reloaded;
    await expect(two.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await go(two, 'wardrobe');
    await expect(two.getByRole('heading', { name: 'Your wardrobe is empty' })).toBeVisible();
    await signIn(two);
    await expect(two.getByTestId('sync-status')).toContainText(/Synced \d/);
    await go(two, 'wardrobe');
    await expect(two.getByText('5 items', { exact: true })).toBeVisible();
  });

  test('deleting the account empties the server; the other device says so and keeps its wardrobe', async () => {
    await go(one, 'account');
    await one.getByRole('button', { name: 'Delete account…' }).click();
    await one.getByRole('button', { name: 'Continue' }).click();
    const reloaded = one.waitForEvent('load');
    await one.getByRole('alertdialog').getByRole('button', { name: 'Delete account' }).click();
    await reloaded;
    await expect(one.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    expect(server.photos.size).toBe(0);
    await go(two, 'account');
    await two.getByRole('button', { name: 'Sync now' }).click();
    await expect(two.getByTestId('account-deleted')).toBeVisible();
    await go(two, 'wardrobe');
    await expect(two.getByText('5 items', { exact: true })).toBeVisible();
  });

  test('an expired email link is explained', async () => {
    await one.goto('./?error=access_denied&error_code=otp_expired');
    await expect(one.getByTestId('link-problem')).toContainText('has expired');
    await expect(one).toHaveURL(/dress-me-web\/#\/account$/);
  });

  test('in the Android app it speaks of the app, and a new password is chosen where the link in the email opens', async ({ browser }) => {
    server.deleted = false; // the test before this one deleted the account
    const phone = await device(browser);
    await phone.addInitScript(() => { (window as unknown as { WardrobeApp: object }).WardrobeApp = {}; });
    for (const screen of ['account', 'profile', 'wardrobe']) {
      await phone.goto(`./?app#/${screen}`);
      await expect(phone.getByRole('heading').first()).toBeVisible();
      await expect(phone.locator('main')).not.toContainText(/browser/i);
    }
    await phone.goto('./#/account');
    await phone.getByRole('button', { name: 'Forgot password?' }).click();
    await expect(phone.getByRole('status').filter({ hasText: 'in your browser' })).toContainText(/#\/account there/);
    await expect(phone.getByRole('button', { name: 'Send reset link' })).toHaveCount(0);
    await phone.getByRole('button', { name: 'I have an account' }).click();
    await phone.getByLabel('Email').fill(USER.email);
    await phone.getByLabel('Password').fill(PASSWORD);
    await phone.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(phone.getByTestId('account-email')).toContainText(USER.email);
    await phone.context().close();
  });

  test('Google sign-in in the Android app asks to come straight back to the app', async ({ browser }) => {
    // Since version 1.2 the app takes the link itself. An older one cannot, and still needs the page in the browser.
    for (const [method, back] of [['signIn', 'com.wardrobematch.app://auth-callback'], ['openOutside', /^http.*\/dress-me-web\/$/]] as const) {
      const phone = await device(browser);
      await phone.addInitScript((m) => {
        const open = (u: string) => sessionStorage.setItem('outside', u);
        (window as unknown as { WardrobeApp: object }).WardrobeApp = m === 'signIn' ? { signIn: open, openOutside: () => undefined } : { openOutside: open };
      }, method);
      await phone.goto('./?app#/account');
      await phone.getByRole('button', { name: 'Continue with Google' }).click();
      const outside = () => phone.evaluate(() => sessionStorage.getItem('outside') ?? 'https://nothing.example/');
      await expect.poll(async () => new URL(await outside()).searchParams.get('redirect_to') ?? '').toMatch(back);
      await phone.context().close();
    }
  });

  test('Google sign-in begun in the Android app is finished there, by way of the browser', async ({ browser }) => {
    const phone = await device(browser);
    await phone.addInitScript(() => { (window as unknown as { WardrobeApp: object }).WardrobeApp = { openOutside: (u: string) => sessionStorage.setItem('outside', u) }; });
    await phone.goto('./?app#/account');
    await phone.getByRole('button', { name: 'Continue with Google' }).click();
    await expect.poll(() => phone.evaluate(() => sessionStorage.getItem('outside'))).toContain('/auth/v1/authorize?provider=google');
    // The browser, where somebody may be signed in already: it cannot use the code, and leaves it alone.
    const context = await browser.newContext({ ...test.info().project.use, userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/140.0 Mobile', serviceWorkers: 'block' });
    const used: string[] = [];
    await context.route(`${ACCOUNTS_URL}/**`, (r) => { used.push(r.request().postData() ?? ''); return server.handle(r); });
    const chrome = await context.newPage();
    for (const signedIn of [false, true]) {
      if (signedIn) {
        await signIn(chrome);
        await expect(chrome.getByTestId('account-email')).toBeVisible();
      }
      await chrome.goto('./?code=from-google');
      await expect(chrome.getByRole('link', { name: 'Open the Wardrobe app' })).toHaveAttribute('href', /^intent:\/\/signed-in\?code=from-google#Intent;scheme=io\.github\.mostafaahmed0\.wardrobe;package=/);
      await expect(chrome.getByTestId('account-email')).toHaveCount(signedIn ? 1 : 0);
    }
    expect(used.join()).not.toContain('from-google');
    // The app gets the code.
    await phone.goto('./?code=from-google');
    await expect(phone.getByTestId('account-email')).toContainText(USER.email);
    await expect(phone.getByRole('link', { name: 'Open the Wardrobe app' })).toHaveCount(0);
    await phone.goBack();
    await expect(phone).toHaveURL(/#\/today$/);
    await phone.context().close();
    await context.close();
  });

  test('the account screen opens even when the address changes before the app listens', async ({ browser }) => {
    const page = await device(browser);
    // The app starts listening late, as on a slow phone.
    await page.addInitScript(() => {
      const add = window.addEventListener.bind(window) as (...a: unknown[]) => void;
      let early = true;
      window.addEventListener = ((type: string, ...rest: unknown[]) => {
        if (type === 'hashchange' && early) {
          early = false;
          history.replaceState(null, '', `${location.pathname}#/account`);
        }
        add(type, ...rest);
      }) as typeof window.addEventListener;
    });
    await page.goto('./?x=1');
    await expect(page.getByRole('heading', { name: 'Account and sync' })).toBeVisible({ timeout: 5000 });
    await page.context().close();
  });

  test('a screen nobody tapped for simply appears', async ({ browser }) => {
    const page = await device(browser);
    await page.addInitScript(() => {
      const w = window as unknown as { slides: number };
      w.slides = 0;
      const start = document.startViewTransition?.bind(document);
      if (start) document.startViewTransition = ((f: () => void) => (w.slides++, start(f))) as typeof document.startViewTransition;
      // Said outright, because every script that Playwright runs in the page counts as a tap.
      Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: false, isActive: false } });
    });
    await page.goto('./?x=2');
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await go(page, 'account'); // as the app does after an email link
    await expect(page.getByRole('heading', { name: 'Account and sync' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { slides: number }).slides)).toBe(0);
    await page.context().close();
  });
});

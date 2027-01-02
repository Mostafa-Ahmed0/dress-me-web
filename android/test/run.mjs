// Uses the debug app on an emulator the way a person would, through the phone's own camera, gallery and dialogs.
// Needs a device in adb and the web app on localhost:4199 (npx vite preview --port 4199).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { _android } from 'playwright';

const PKG = 'io.github.mostafaahmed0.wardrobe';
const OUT = fileURLToPath(new URL('../build/shots/', import.meta.url));
const QA = (f) => fileURLToPath(new URL(`../../test/qa-images/${f}`, import.meta.url));
process.on('uncaughtException', (e) => { if (e.code !== 'EPIPE') { console.log(e); process.exit(1); } }); // the link to a page whose app was ended
mkdirSync(OUT, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 64e6 });
const sh = (c) => adb('shell', c).toString();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const picture = (n) => writeFileSync(`${OUT}${n}.png`, adb('exec-out', 'screencap', '-p'));
const front = () => /topResumedActivity=.*?\{\S+ \S+ (\S+)/.exec(sh('dumpsys activity activities'))?.[1] ?? '';
async function until(what, f, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) { throw new Error(`${what}: did not happen; in front: ${front()}\n${screen().map((n) => n.label || n.id).filter(Boolean).join(' | ')}`); }
    await wait(500);
  }
}
/** What the phone shows, outside the page. */
function screen() {
  let xml = '';
  try { sh('uiautomator dump /sdcard/ui.xml'); xml = sh('cat /sdcard/ui.xml'); } catch { /* moving */ }
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => {
    const at = (k) => new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] ?? '';
    const [x1, y1, x2, y2] = (at('bounds').match(/\d+/g) ?? []).map(Number);
    return { label: at('text') || at('content-desc'), id: at('resource-id'), x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  });
}
const tap = async (what, test) => {
  const n = await until(what, () => screen().find(test));
  sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`);
};
const back = () => sh('input keyevent 4');
let failed = 0;
const CHROME = 'signs in with Google'; // needs a phone with Chrome
const { ONLY } = process.env;
/** One thing a person does. The next ones are tried even if it fails. */
async function step(name, f) {
  if (ONLY ? !name.startsWith(ONLY) : name.startsWith(CHROME)) return;
  try {
    await f();
    console.log('ok  ', name);
  } catch (e) {
    failed++;
    console.log('FAILED', name, '\n      ', String(e.message).slice(0, 700).replaceAll('\n', '\n       '));
    picture(`failed_${failed}`);
    for (let i = 0; i < 4 && !front().startsWith(PKG); i++) { back(); await wait(800); }
    if (!front().startsWith(PKG)) sh(`am start -W -n ${PKG}/.MainActivity`);
  }
}
const inFront = (what, test) => until(what, () => test(front()));

adb('reverse', 'tcp:4199', 'tcp:4199');
for (const f of ['01_navy_jumper_light.png', '03_tan_chinos_light.png', '07_burgundy_jumper_wood.png']) adb('push', QA(f), '/sdcard/Download/');
sh('content call --uri content://media --method scan_volume --arg external_primary');
sh('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural');
// Chrome without its welcome, which only its first start shows.
sh('echo "chrome --disable-fre --no-first-run --no-default-browser-check" > /data/local/tmp/chrome-command-line');
sh('am set-debug-app --persistent com.android.chrome');
sh('settings put global development_settings_enabled 1'); // for Chrome to tell its address
sh(`pm clear ${PKG}`);
const [device] = await _android.devices();
const open = async () => {
  sh(`am start -W -n ${PKG}/.MainActivity`);
  const page = await (await device.webView({ pkg: PKG }, { timeout: 60_000 })).page();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  return page;
};
let page = await open();
const go = (h) => page.evaluate((x) => { location.hash = `#/${x}`; }, h);
await page.getByRole('heading', { name: 'Your first outfit in three steps' }).waitFor();
console.log('WebView', await page.evaluate(() => /Chrome\/(\d+)/.exec(navigator.userAgent)?.[1]), 'insets', await page.evaluate(() => innerWidth + 'x' + innerHeight));
if (await page.getByRole('region', { name: 'Install the app' }).count()) throw new Error('offers to install itself');
picture('01_first');
console.log('ok   opens');

async function save(slot, kind) {
  await page.getByRole('button', { name: slot, exact: true }).click();
  await page.getByRole('button', { name: kind, exact: true }).click();
  await page.getByTestId('draft-colours').getByRole('button', { name: /main colour/ }).waitFor();
  await page.getByRole('button', { name: 'Save to wardrobe' }).click();
}

await step('goes on under the bar one swipes to go home', async () => {
  const [, height] = /(\d+)x(\d+)/.exec(sh('wm size'))[0].split('x').map(Number);
  const see = () => page.evaluate(() => ({
    dpr: devicePixelRatio, tall: innerHeight, under: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom')),
    nav: innerHeight - document.querySelector('.bottom-nav').getBoundingClientRect().bottom,
  }));
  const v = await until('the page knows the bar', async () => { const s = await see(); return s.under > 0 && s; });
  const top = Number(/statusBars.*?frame=\[0,0\]\[\d+,(\d+)\]/.exec(sh('dumpsys window').replaceAll('\n', ' '))?.[1] ?? 0);
  console.log('     ', JSON.stringify(v), 'screen', height, 'status bar', top);
  if (top + v.tall * v.dpr < height - 4) throw new Error('the page ends above the bottom of the screen');
  if (v.nav < v.under - 1) throw new Error('the tabs lie under the bar');
  await go('today');
  picture('00_under_the_bar');
});

await step('adds a photo from the gallery', async () => {
  await go('add');
  await page.getByRole('button', { name: /gallery/i }).click();
  await inFront('the gallery opens', (a) => /documentsui|photopicker|providers.media/.test(a));
  await wait(2000);
  picture('02_gallery');
  await tap('the photo in the gallery', (n) => /navy_jumper|^photo taken/i.test(n.label));
  await wait(1500);
  const add = screen().find((n) => /^(add|select|open|done)\b/i.test(n.label)); // several can be chosen
  if (add) sh(`input tap ${Math.round(add.x)} ${Math.round(add.y)}`);
  await inFront('back in the app', (a) => a.startsWith(PKG));
  await save('Mid layer', 'Jumper / pullover / sweater');
});

await step('chooses several photos at once in the gallery', async () => {
  await go('add');
  await page.getByRole('button', { name: /gallery/i }).click();
  await inFront('the gallery opens', (a) => /documentsui|photopicker|providers.media/.test(a));
  await wait(2000);
  const isPhoto = (n) => /navy_jumper|tan_chinos|burgundy_jumper|^photo taken/i.test(n.label);
  const [one, ...others] = await until('three photos', () => { const l = screen().filter(isPhoto); return l.length > 2 && l.slice(0, 3); });
  const files = front().includes('documentsui'); // there, a long press starts choosing several
  sh(`input swipe ${Math.round(one.x)} ${Math.round(one.y)} ${Math.round(one.x)} ${Math.round(one.y)} ${files ? 1200 : 60}`);
  await wait(1000);
  for (const n of others) {
    sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`);
    await wait(1000);
  }
  picture('02_gallery_several');
  await tap('the button to take them', (n) => /^(add|select|open|done)\b/i.test(n.label));
  await inFront('back in the app', (a) => a.startsWith(PKG));
  await page.getByRole('list', { name: 'Photos to sort' }).getByRole('button').nth(1).waitFor();
  await page.getByText('1 photo was left out: you added it before.').waitFor(); // in the step before this one
  picture('02_sorting');
  await page.getByRole('button', { name: 'Select all' }).click();
  await page.getByRole('button', { name: 'Remove 2 photos' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('heading', { name: 'Add clothes' }).waitFor();
});

await step('takes a picture that another app shares', async () => {
  const id = /_id=(\d+)/.exec(sh(`content query --uri content://media/external/images/media --projection _id --where "_display_name='03_tan_chinos_light.png'"`))?.[1];
  if (!id) throw new Error('the picture is not in the gallery');
  // "am" gives the permission to read only for the data (-d); apps give it for what they share.
  const share = (uri, more = '') => sh(`am start -W -a android.intent.action.SEND -t image/png --eu android.intent.extra.STREAM ${uri} ${more} -n ${PKG}/.MainActivity`);
  const shop = `content://media/external/images/media/${id}`;
  await go('today');
  share(`content://${PKG}.files/shared/x.png`); // the app's own files are nobody's to share
  await wait(1500);
  if (await page.getByRole('heading', { name: 'Is it yours already?' }).count()) throw new Error('took its own file');
  console.log(share(shop, `-d ${shop} --grant-read-uri-permission`));
  await page.getByRole('heading', { name: 'Is it yours already?' }).waitFor();
  await page.getByRole('img', { name: 'The shared picture' }).waitFor();
  await wait(800);
  picture('02_shared');
  await page.getByRole('button', { name: /wish list/ }).click();
  await page.getByRole('heading', { name: 'What is it?' }).waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  if (await page.evaluate(() => window.WardrobeApp.arrived())) throw new Error('kept after it was dealt with');
});

await step('takes a photo with the camera', async () => {
  await go('add');
  await page.getByRole('button', { name: 'Take photo' }).click();
  await inFront('the camera opens', (a) => /camera/i.test(a));
  await until('a photo is taken', async () => {
    const s = screen();
    const done = s.find((n) => /done_button|confirm|btn_done/.test(n.id) || /^(done|ok)$/i.test(n.label));
    const other = done ?? s.find((n) => /^(next|got it|while using the app|don.t allow|deny)$/i.test(n.label)) ?? s.find((n) => /shutter_button/.test(n.id) || /^shutter/i.test(n.label));
    if (other) sh(`input tap ${Math.round(other.x)} ${Math.round(other.y)}`);
    await wait(2500);
    return front().startsWith(PKG);
  }, 90_000);
  await page.getByRole('heading', { name: 'What is it?' }).waitFor();
  picture('03_camera_photo');
  await go('wardrobe');
  await page.getByRole('alertdialog').getByRole('button').last().click({ timeout: 3000 }).catch(() => {});
});

await step('removes the backgrounds', async () => {
  await go('add');
  await page.getByTestId('gallery-input').setInputFiles(['02_white_shirt_dark.png', '04_jeans_wood.png', '05_black_shoes_light.png'].map(QA));
  for (const [i, answers] of [['Top', 'Shirt (button-up)'], ['Bottom', 'Jeans'], ['Shoes', 'Dress shoes']].entries()) {
    await page.getByRole('button', { name: new RegExp(`^Photo ${i + 1},`) }).click();
    await page.getByRole('button', { name: 'Choose kind (1)' }).click();
    for (const name of answers) await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Save 3 items' }).click();
  await page.getByRole('region', { name: 'Just added' }).waitFor();
  await go('wardrobe');
  await until('backgrounds are removed', async () => (await page.locator('.grid .cutout img').count()) === 4, 180_000);
  await page.evaluate(() => scrollTo(0, 60));
  await wait(500);
  picture('04_wardrobe');
  // Small and in the log, where it can be seen without fetching anything.
  const small = await page.evaluate(async (b64) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
    const c = Object.assign(document.createElement('canvas'), { width: 360, height: Math.round(360 * image.height / image.width) });
    c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7).split(',')[1];
  }, adb('exec-out', 'screencap', '-p').toString('base64'));
  console.log('PICTURE ' + small);
});

await step('makes room for the keyboard', async () => {
  await go('add');
  await page.getByTestId('gallery-input').setInputFiles(QA('08_grey_tee_light.png'));
  for (const answer of ['Top', 'T-shirt', 'Next', 'Next', 'Next', 'Next']) await page.getByRole('button', { name: answer, exact: true }).click();
  const field = page.getByLabel('Name (optional)');
  await field.scrollIntoViewIfNeeded();
  const tall = await page.evaluate(() => innerHeight);
  const box = await field.boundingBox();
  const { dpr, bar } = await page.evaluate(() => ({ dpr: devicePixelRatio, bar: screen.height - innerHeight })); // what is above the page
  sh(`input tap ${Math.round((box.x + box.width / 2) * dpr)} ${Math.round((box.y + box.height / 2 + bar) * dpr)}`);
  await until('the page gets shorter', () => page.evaluate((t) => innerHeight < t - 100, tall));
  await wait(800);
  picture('05_keyboard');
  const free = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return innerHeight - r.bottom; });
  if (free < 0) throw new Error('the field is under the keyboard');
  back();
  await until('the page is as tall as before', () => page.evaluate((t) => innerHeight === t, tall));
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await until('the form is closed', () => page.evaluate(() => !location.hash.startsWith('#/add')));
});

await step('gets the weather for where one is', async () => {
  sh('appops set com.android.shell android:mock_location allow');
  const providers = ['network', 'gps', 'fused'];
  for (const p of providers) sh(`cmd location providers add-test-provider ${p}; cmd location providers set-test-provider-enabled ${p} true`);
  const here = setInterval(() => providers.forEach((p) => sh(`cmd location providers set-test-provider-location ${p} --location 51.5,-0.12 --accuracy 500`)), 2000);
  await go('today');
  await page.getByRole('button', { name: /location/i }).first().click();
  await tap('the phone asks for the location', (n) => /while using the app|only this time/i.test(n.label));
  const weather = await page.locator('.weather-now').waitFor({ timeout: 40_000 }).then(() => true, () => false);
  clearInterval(here);
  picture('05_today');
  if (!weather) throw new Error((await page.locator('main').innerText()).slice(0, 300));
});

await step('reminds in the morning, once it is switched on', async () => {
  await go('profile');
  const card = page.getByRole('region', { name: 'Morning reminder' });
  await card.getByRole('switch').click();
  await tap('the phone asks for the permission', (n) => /^allow$/i.test(n.label));
  await card.getByLabel('Time').waitFor();
  await card.getByLabel('Time').fill('06:45');
  const alarms = () => sh('dumpsys alarm').split('\n');
  const alarm = () => alarms().some((l, i, all) => l.includes(`Alarm{`) && l.includes(PKG) && / 06:45:00/.test(all.slice(i, i + 5).join(' ')));
  await until('the alarm is set', alarm).catch((e) => { console.log(alarms().filter((l) => l.includes(PKG)).slice(0, 12).join('\n')); throw e; });
  await wait(500);
  picture('05_reminder');
  const today = sh('date +%Y-%m-%d').trim();
  const ring = () => sh(`su 0 am broadcast -n ${PKG}/.Morning -a ring`); // no need to wait for the morning
  const shown = () => sh('dumpsys notification --noredact').includes('White shirt, blue jeans');
  await page.evaluate((d) => window.WardrobeApp.remind('06:45', JSON.stringify({ [d]: '' })), today);
  ring();
  await wait(1500);
  if (sh('dumpsys notification --noredact').includes('Planned for today')) throw new Error('reminds of a day that is logged');
  await page.evaluate((d) => window.WardrobeApp.remind('06:45', JSON.stringify({ [d]: 'White shirt, blue jeans' })), today);
  ring();
  await until('the notification', shown, 10_000);
  sh('cmd statusbar expand-notifications');
  await wait(1500);
  picture('05_notification');
  await tap('the notification', (n) => n.label === 'White shirt, blue jeans');
  await until('Today opens', () => page.evaluate(() => location.hash === '#/today'));
  await go('profile');
  await card.getByRole('switch').click();
  await until('the alarm is gone', () => !alarm());
});

await step('Back closes what is on top', async () => {
  await go('today');
  await page.locator('.stage h2 button').first().click();
  await page.locator('dialog[open]').waitFor();
  back();
  await until('Back closes the sheet', async () => (await page.locator('dialog[open]').count()) === 0);
  if (!(await page.evaluate(() => location.hash)).includes('today')) throw new Error('Back also left the screen');
});

await step('shares an outfit', async () => {
  await go('today');
  await page.locator('.stage h2 button').first().click();
  await page.locator('dialog[open]').getByRole('button', { name: /share/i }).click();
  await inFront('the share menu opens', (a) => /chooser|resolver|intentresolver/i.test(a));
  await wait(1500);
  picture('06_share');
  back();
  await inFront('back in the app', (a) => a.startsWith(PKG));
  back();
});

await step('saves a backup', async () => {
  await go('profile');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const file = await until('the backup is in Downloads', () => /wardrobe-match-backup\S*\.json/.exec(sh('ls /sdcard/Download'))?.[0]);
  const backup = JSON.parse(adb('exec-out', 'cat', `/sdcard/Download/${file}`).toString());
  if (backup.items.length !== 4 || Object.keys(backup.images).length !== 4) throw new Error('the backup is not whole');
  picture('07_backup');
});

await step('Back goes back', async () => {
  await go('wardrobe');
  await page.locator('.grid .thumb').first().click();
  await until('an item opens', () => page.evaluate(() => location.hash.startsWith('#/item/')));
  await wait(800);
  back();
  await until('Back goes to the wardrobe', () => page.evaluate(() => location.hash === '#/wardrobe'));
});

await step('takes the end of a sign-in from the browser, and nothing else', async () => {
  const link = (q) => sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '${PKG}://signed-in?code=${q}' ${PKG}`);
  const address = () => page.evaluate(() => performance.getEntriesByType('navigation')[0].name);
  link('javascript:alert(1)');
  await wait(2000);
  if ((await address()).includes('alert')) throw new Error('took something that is no code');
  link('12345678-abcd-4321-abcd-1234567890ab');
  await until('the page gets the code', async () => (await address().catch(() => '')).endsWith('?code=12345678-abcd-4321-abcd-1234567890ab'));
  sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'com.wardrobematch.app://auth-callback/?error=server_error' ${PKG}`);
  await until('the page hears that it failed', async () => (await address().catch(() => '')).endsWith('?error=failed'));
});

await step('signs in with Google in a window of its own, which closes by itself', async () => {
  const task = (what) => new RegExp(`ActivityRecord\\{\\S+ \\S+ ${what}\\S* t(\\d+)`).exec(sh('dumpsys activity activities'))?.[1];
  // As a page from before version 1.2 asks for it, which the phone may still keep: back to the web app.
  await page.evaluate(() => window.WardrobeApp.openOutside('https://example.com/authorize?provider=google&redirect_to=https%3A%2F%2Fweb.example%2F&code_challenge=a%2Bb%26c'));
  await inFront('a window of the browser', (f) => /chrome.*CustomTab/i.test(f));
  picture('07_sign_in');
  adb('forward', 'tcp:9333', 'localabstract:chrome_devtools_remote');
  const tab = await until('its address', async () => (await fetch('http://127.0.0.1:9333/json/list').then((r) => r.json()).catch(() => [])).find((t) => t.url.includes('/authorize')));
  const asks = Object.fromEntries(new URL(tab.url).searchParams);
  if (asks.redirect_to !== 'com.wardrobematch.app://auth-callback' || asks.provider !== 'google' || asks.code_challenge !== 'a+b&c') throw new Error(`opened ${tab.url}`);
  if (task('com.android.chrome/') !== task(`${PKG}/`)) throw new Error('the window is not part of the app');
  sh("am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'com.wardrobematch.app://auth-callback/?code=87654321-abcd-4321-abcd-1234567890ab'");
  await inFront('the app again', (f) => f.startsWith(PKG));
  await until('the page gets the code', () => page.evaluate(() => performance.getEntriesByType('navigation')[0].name.endsWith('?code=87654321-abcd-4321-abcd-1234567890ab')).catch(() => false));
  await until('the window is gone', () => !task('com.android.chrome/')); // the phone clears it away when it has time
});

await step('opens without a connection, clothes kept', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await wait(3000);
  adb('reverse', '--remove-all');
  sh(`am force-stop ${PKG}`);
  await wait(1000);
  page = await open();
  await page.locator('.stage .look img').first().waitFor();
  await go('wardrobe');
  await page.getByText('4 items', { exact: true }).waitFor();
  picture('08_offline');
});

await device.close().catch(() => {}); // from here on the phone's own view is enough, and the app is ended
await step('explains a first start without internet, and tries again', async () => {
  sh('cmd uimode night yes');
  await wait(4000);
  picture('09_dark');
  sh('cmd uimode night no');

  sh(`pm clear ${PKG}`);
  sh(`am start -W -n ${PKG}/.MainActivity`);
  await until('says that the first time needs the internet', () => screen().some((n) => n.label === 'No internet connection'));
  picture('10_first_offline');
  adb('reverse', 'tcp:4199', 'tcp:4199');
  await tap('Try again', (n) => n.label === 'Try again');
  await until('the page after all', () => screen().some((n) => /Your first outfit/.test(n.label)));
});

if (failed) throw new Error(`${failed} did not work`);
process.exit(0);

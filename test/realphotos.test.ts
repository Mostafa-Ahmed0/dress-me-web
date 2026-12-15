// Real-photo check of colour extraction. Runs only when photo folders exist locally (they are gitignored):
//   qa/realphotos/  Wikimedia Commons photos + manifest.json (scripts/realphoto/fetch-commons.mjs)
//                   and labels.json (hand-reviewed: { "<file>": { "expected": "<family>" | null, "skip": true } })
//   qa/myphotos/    your own photos, named "<family>__anything.jpg", e.g. "navy__winter-jumper.jpg"
//
// Each photo is decoded and downscaled in real Chromium exactly as the app does (photo.ts: 1600 -> 384 ->
// 128 px canvas, high-quality smoothing), then GarmentColorAnalysis runs on the 128 px buffer. A photo
// passes when the dominant colour's family is the expected one (or a close neighbour, e.g. navy/blue).
// Writes qa/realphotos-report.html (photo + detected swatches) and qa/realphotos-report.json.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { nameOf } from '../src/engine/analyzer';
import { extractColors } from '../src/image/garment';

const FAMILY: Record<string, string[]> = {
  black: ['black', 'charcoal'],
  grey: ['dark grey', 'grey', 'light grey', 'slate'],
  white: ['white', 'off-white', 'ivory', 'cream'],
  beige: ['beige', 'stone', 'khaki', 'tan', 'camel', 'taupe', 'dark khaki'],
  brown: ['mocha', 'brown', 'chocolate brown', 'cognac', 'dark brown'],
  navy: ['navy', 'dark denim', 'indigo'],
  blue: ['grey blue', 'denim blue', 'light denim', 'dusty blue', 'royal blue', 'cobalt blue', 'blue', 'sky blue', 'light blue', 'ice blue'],
  teal: ['petrol blue', 'teal', 'turquoise', 'aqua'],
  green: ['mint', 'sage', 'olive', 'army green', 'khaki green', 'forest green', 'bottle green', 'emerald', 'green', 'lime'],
  yellow: ['butter yellow', 'lemon', 'yellow', 'mustard', 'ochre', 'gold'],
  orange: ['orange', 'burnt orange', 'rust', 'terracotta', 'apricot', 'peach', 'coral'],
  red: ['red', 'brick red', 'burgundy', 'wine', 'raspberry'],
  pink: ['blush', 'light pink', 'pink', 'dusty pink', 'dusty rose', 'hot pink', 'fuchsia'],
  purple: ['lavender', 'lilac', 'mauve', 'purple', 'violet', 'plum', 'aubergine'],
};
// Families a person would accept as "the same colour" for a garment (shading, dye, lighting).
const NEIGHBOURS: Record<string, string[]> = {
  black: ['grey', 'navy'], grey: ['black', 'white'], white: ['grey', 'beige'], beige: ['white', 'brown'],
  brown: ['beige', 'black'], navy: ['blue', 'black'], blue: ['navy', 'teal'], teal: ['blue', 'green'],
  green: ['teal'], yellow: ['orange', 'beige'], orange: ['yellow', 'red'], red: ['pink', 'orange'],
  pink: ['red', 'purple'], purple: ['pink', 'navy'],
};
const familyOf = (name: string) => Object.keys(FAMILY).find((f) => FAMILY[f].includes(name)) ?? '?';

interface Case { file: string; path: string; expected: string; set: string }

function cases(): Case[] {
  const out: Case[] = [];
  const rp = 'qa/realphotos';
  if (existsSync(join(rp, 'manifest.json'))) {
    const manifest: { file: string; expected: string }[] = JSON.parse(readFileSync(join(rp, 'manifest.json'), 'utf8'));
    const labels: Record<string, { expected?: string | null; skip?: boolean }> = existsSync(join(rp, 'labels.json'))
      ? JSON.parse(readFileSync(join(rp, 'labels.json'), 'utf8')) : {};
    for (const m of manifest) {
      const l = labels[m.file] ?? {};
      if (l.skip) continue;
      out.push({ file: m.file, path: join(rp, m.file), expected: l.expected ?? m.expected, set: 'commons' });
    }
  }
  const mp = 'qa/myphotos';
  if (existsSync(mp)) {
    for (const f of readdirSync(mp)) {
      const m = /^([a-z]+)__.+\.(jpe?g|png|webp)$/i.exec(f);
      if (m && FAMILY[m[1].toLowerCase()]) out.push({ file: f, path: join(mp, f), expected: m[1].toLowerCase(), set: 'mine' });
    }
  }
  return out;
}

const all = cases();
const hex = (c: number) => '#' + (c & 0xffffff).toString(16).toUpperCase().padStart(6, '0');

// Opt-in (REAL_PHOTOS=1): needs photos downloaded with scripts/realphoto/fetch-commons.mjs (or your own in qa/myphotos) and Chromium.
describe.runIf(!!process.env.REAL_PHOTOS && all.length > 0)('real photos', () => {
  it('dominant colour family matches the label', async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent('<html><body></body></html>');
    const rows: Record<string, unknown>[] = [];
    let exact = 0;
    let close = 0;
    for (const c of all) {
      const b64 = readFileSync(c.path).toString('base64');
      const { w, h, px } = await page.evaluate(async (data) => {
        const blob = await (await fetch('data:image/jpeg;base64,' + data)).blob();
        const src = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        const draw = (s: CanvasImageSource, sw: number, sh: number, max: number) => {
          const k = Math.min(1, max / Math.max(sw, sh));
          const cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(sw * k));
          cv.height = Math.max(1, Math.round(sh * k));
          const ctx = cv.getContext('2d', { willReadFrequently: true })!;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(s, 0, 0, cv.width, cv.height);
          return cv;
        };
        const big = draw(src, src.width, src.height, 1600);
        const mid = draw(big, big.width, big.height, 384);
        const small = draw(mid, mid.width, mid.height, 128);
        const d = small.getContext('2d')!.getImageData(0, 0, small.width, small.height).data;
        return { w: small.width, h: small.height, px: Array.from(d) };
      }, b64);
      const pixels = new Uint32Array(w * h);
      for (let i = 0; i < pixels.length; i++) pixels[i] = ((px[i * 4 + 3] << 24) | (px[i * 4] << 16) | (px[i * 4 + 1] << 8) | px[i * 4 + 2]) >>> 0;
      const colors = extractColors(pixels, w, h, 5);
      const names = colors.map((x) => nameOf(x.argb));
      const fam = familyOf(names[0]);
      const ok = fam === c.expected ? 'exact' : NEIGHBOURS[c.expected]?.includes(fam) ? 'close' : 'miss';
      if (ok === 'exact') exact++;
      if (ok !== 'miss') close++;
      rows.push({ ...c, path: resolve(c.path), ok, got: fam, colors: colors.map((x, i) => ({ hex: hex(x.argb), name: names[i], p: +x.proportion.toFixed(2) })) });
    }
    await browser.close();

    const n = all.length;
    const summary = { photos: n, exact, exactOrClose: close, exactRate: +(exact / n).toFixed(3), acceptRate: +(close / n).toFixed(3) };
    writeFileSync('qa/realphotos-report.json', JSON.stringify({ summary, rows }, null, 2));
    const order = { miss: 0, close: 1, exact: 2 } as Record<string, number>;
    const html = rows
      .sort((a, b) => order[a.ok as string] - order[b.ok as string])
      .map((r) => {
        const sw = (r.colors as { hex: string; name: string; p: number }[])
          .map((x) => `<div><span style="background:${x.hex}"></span>${x.name} ${Math.round(x.p * 100)}%</div>`).join('');
        return `<figure class="${r.ok}"><img src="${pathToFileURL(r.path as string)}"><figcaption><b>${r.file}</b><br>expected ${r.expected}, got ${r.got} (${r.ok})${sw}</figcaption></figure>`;
      }).join('');
    writeFileSync('qa/realphotos-report.html', `<!doctype html><meta charset="utf-8"><title>Real-photo report</title><style>
body{font:12px system-ui;margin:8px}figure{display:inline-block;width:180px;margin:4px;vertical-align:top;border:3px solid #2a2}
figure.close{border-color:#e90}figure.miss{border-color:#d22}img{width:100%;height:160px;object-fit:contain;background:#eee}
span{display:inline-block;width:12px;height:12px;margin-right:4px;border:1px solid #888;vertical-align:middle}</style>
<h3>${exact}/${n} exact, ${close}/${n} exact or close</h3>${html}`);
    console.log('REAL PHOTOS', JSON.stringify(summary));
    // Quality bar: at least 80% of labelled photos get an acceptable dominant colour family.
    expect(close / n).toBeGreaterThanOrEqual(0.8);
  }, 600000);
});

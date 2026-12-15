// Downloads openly licensed clothing photos from Wikimedia Commons (official API, no scraping)
// for the real-photo colour-extraction check (test/realphotos.test.ts).
//
//   node scripts/realphoto/fetch-commons.mjs [outDir]      (default: qa/realphotos)
//
// Photos are NOT committed (qa/realphotos/ is gitignored): they belong to their authors. The manifest
// keeps the source page, author and licence of each file. Only files whose licence is CC0, public domain,
// CC BY or CC BY-SA are kept. Each query names the colour family the garment is expected to have; the
// labels are then reviewed by hand in labels.json (set "skip": true for unusable photos).
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2] ?? 'qa/realphotos';
const PER_QUERY = 4;
const UA = 'WardrobeMatchColourTest/1.0 (offline colour-extraction test; non-commercial)';

// [colour word in title, garment word in title, expected colour family, category]
const QUERIES = [
  ['black', 't-shirt', 'black', 'T_SHIRT'], ['black', 'jacket', 'black', 'JACKET'], ['black', 'shoes', 'black', 'SHOES'],
  ['black', 'dress', 'black', 'DRESS'],
  ['white', 'shirt', 'white', 'SHIRT'], ['white', 'sneakers', 'white', 'SNEAKERS'], ['white', 't-shirt', 'white', 'T_SHIRT'],
  ['grey', 'sweater', 'grey', 'SWEATER'], ['gray', 'hoodie', 'grey', 'HOODIE'], ['grey', 'suit', 'grey', 'SUIT'],
  ['navy', 'blazer', 'navy', 'BLAZER'], ['navy', 'sweater', 'navy', 'SWEATER'],
  ['blue', 'jeans', 'blue', 'JEANS'], ['blue', 'shirt', 'blue', 'SHIRT'], ['blue', 'dress', 'blue', 'DRESS'],
  ['beige', 'trousers', 'beige', 'TROUSERS'], ['trench', 'coat', 'beige', 'COAT'], ['khaki', 'pants', 'beige', 'TROUSERS'],
  ['brown', 'boots', 'brown', 'BOOTS'], ['brown', 'leather jacket', 'brown', 'JACKET'],
  ['red', 'dress', 'red', 'DRESS'], ['red', 'sweater', 'red', 'SWEATER'], ['red', 'jacket', 'red', 'JACKET'],
  ['burgundy', 'dress', 'red', 'DRESS'],
  ['green', 'jacket', 'green', 'JACKET'], ['green', 'dress', 'green', 'DRESS'], ['olive', 'jacket', 'green', 'JACKET'],
  ['yellow', 'raincoat', 'yellow', 'RAINCOAT'], ['yellow', 'dress', 'yellow', 'DRESS'],
  ['pink', 'dress', 'pink', 'DRESS'], ['pink', 'hoodie', 'pink', 'HOODIE'],
  ['purple', 'dress', 'purple', 'DRESS'], ['orange', 'jacket', 'orange', 'JACKET'],
];

const OK_LICENCE = /^(cc0|public domain|pd|cc by(-sa)? [0-9.]+|cc-by(-sa)?-[0-9.]+)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (html) => (html ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

// Polite fetch: waits and retries when Commons answers 429 (rate limited).
async function get(url) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!res) { await sleep(5000); continue; }
    if (res.status !== 429 || attempt >= 5) return res;
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    console.log(`rate limited, waiting ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

async function api(params) {
  const url = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  const res = await get(url);
  if (!res.ok) throw new Error(`Commons API ${res.status}`);
  return res.json();
}

mkdirSync(OUT, { recursive: true });
const manifestPath = join(OUT, 'manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : [];
const seen = new Set(manifest.map((m) => m.title));

const done = new Set(manifest.map((m) => m.query));
for (const [colour, garment, family, category] of QUERIES) {
  if (done.has(`${colour} ${garment}`)) continue; // resume: query already fetched
  const words = garment.split(' ').map((w) => `intitle:${JSON.stringify(w)}`).join(' ');
  const data = await api({
    action: 'query', generator: 'search', gsrnamespace: '6', gsrlimit: '25',
    gsrsearch: `intitle:${JSON.stringify(colour)} ${words} filemime:image/jpeg`,
    prop: 'imageinfo', iiprop: 'url|extmetadata|size', iiurlwidth: '800',
  });
  let kept = 0;
  for (const p of data.query?.pages ?? []) {
    if (kept >= PER_QUERY) break;
    const ii = p.imageinfo?.[0];
    const meta = ii?.extmetadata ?? {};
    const licence = strip(meta.LicenseShortName?.value);
    if (!ii?.thumburl || !OK_LICENCE.test(licence) || seen.has(p.title)) continue;
    if (ii.width < 300 || ii.height < 300) continue;
    const res = await get(ii.thumburl);
    if (!res.ok) continue;
    const file = `${String(manifest.length + 1).padStart(3, '0')}_${family}_${category.toLowerCase()}.jpg`;
    writeFileSync(join(OUT, file), Buffer.from(await res.arrayBuffer()));
    manifest.push({
      file, title: p.title, source: ii.descriptionurl, author: strip(meta.Artist?.value).slice(0, 120), licence,
      query: `${colour} ${garment}`, expected: family, category,
    });
    seen.add(p.title);
    kept++;
    await sleep(1000);
  }
  console.log(`${colour} ${garment}: ${kept}`);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)); // after each query, so a rerun resumes
  await sleep(1500);
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(`${manifest.length} photos in ${OUT}`);

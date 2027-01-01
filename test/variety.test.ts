// Six weeks of wearing the first suggestion: the whole wardrobe should get its turn, without poor outfits.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as engine from '../src/engine/engine';
import { makeOutfit, newItem, outfitKey, type Category, type ClothingItem, type WearEntry, type WeatherSnapshot } from '../src/engine/model';
import type { AppData } from '../src/ui/store';

const C = { white: 0xfff4f4f0, navy: 0xff1f2a44, grey: 0xff8a8d91, black: 0xff1c1c1e, olive: 0xff5b6236, tan: 0xffb99b6b, blue: 0xff8fb0d6, red: 0xff8c2f39 };
const wardrobe = (times = 1): ClothingItem[] => {
  const all: [Category, number][] = [];
  for (let t = 0; t < times; t++) {
    for (const c of [C.white, C.navy, C.grey, C.olive, C.red]) all.push(['T_SHIRT', c]);
    for (const c of [C.white, C.blue, C.tan]) all.push(['SHIRT', c]);
    for (const c of [C.navy, C.grey, C.tan]) all.push(['CHINOS', c]);
    all.push(['JEANS', C.navy], ['JEANS', C.black], ['SNEAKERS', C.white], ['BOOTS', C.black]);
  }
  return all.map(([category, argb], i) => newItem({ id: i + 1, category, colors: [{ argb: argb | 0, proportion: 1 }] }));
};

describe('wearing the first suggestion every day', () => {
  let ui: typeof import('../src/ui/rank'), wear: typeof import('../src/ui/wear');
  beforeAll(async () => {
    vi.stubGlobal('indexedDB', undefined);
    ui = await import('../src/ui/rank');
    wear = await import('../src/ui/wear');
  });
  const weather = { temperatureC: 20, feelsLikeC: 20, precipitationProbability: 0, isRaining: false, windKph: 5, condition: 'CLOUDY' };
  const ctx = { profile: { skinTone: null, undertone: null, favoriteColors: [], avoidColors: [] }, weather, targetFormality: null } as unknown as Parameters<typeof engine.outfitsForWeather>[1];
  const live = async (items: ClothingItem[], days: number) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const wears: WearEntry[] = [], keys: string[] = [];
    let lost = 0;
    for (let d = 0; d < days; d++) {
      vi.setSystemTime(new Date(2027, 4, 1 + d, 9));
      const data = { items, owned: items, wears, ratings: [], saved: [] } as unknown as AppData;
      const list = async () => ui.rank(await ui.pool(data, items, (from, n) => engine.outfitsForWeather(from, ctx, n), ctx.weather), data, null, ctx.weather);
      const first = (await list())[0];
      lost += engine.outfitsForWeather(items, ctx, 1)[0].score.total - first.score.total;
      keys.push(outfitKey(first));
      wears.push({ id: d + 1, date: wear.localDay(), itemIds: first.items.map((i) => i.id), createdAt: d });
      expect((await list()).map(outfitKey), 'worn today and still on the list').toContain(outfitKey(first));
      expect((await list()).length).toBeLessThanOrEqual(11);
    }
    vi.useRealTimers();
    const again = keys.filter((k, i) => i > 0 && k === keys[i - 1]).length;
    const worn = new Set(wears.flatMap((w) => w.itemIds));
    return { again, outfits: new Set(keys).size, worn: items.filter((i) => !['SNEAKERS', 'BOOTS'].includes(i.category) && worn.has(i.id)).length, lost: lost / days };
  };
  it('moves what was worn lately down, scores unchanged', () => {
    const [a, b] = wardrobe().slice(0, 2).map((i, n) => ({ ...makeOutfit([i]), score: { ...makeOutfit([i]).score, total: 90 - 4 * n } }));
    const clothes = [...a.items, ...b.items];
    const data = { items: clothes, owned: clothes, ratings: [], wears: [{ id: 1, date: wear.localDay(), itemIds: [a.items[0].id], createdAt: 1 }] } as unknown as AppData;
    expect(ui.rank([a, b], data, null).map((o) => o.score.total)).toEqual([86, 90]);
    expect(ui.rank([a, b], { ...data, wears: [] }, null)).toEqual([a, b]);
  });
  it('gives many outfits, most of the clothes a turn, and good ones only', async () => {
    const r = await live(wardrobe(), 42);
    expect(r.outfits).toBeGreaterThanOrEqual(10);
    expect(r.worn).toBeGreaterThanOrEqual(9); // of 13 tops and bottoms
    expect(r.lost).toBeLessThan(6);
  });
  it('never gives the same outfit two days in a row, even from a few pieces', async () => {
    const few = wardrobe().filter((_, i) => [0, 1, 5, 8, 11, 13].includes(i)); // two T-shirts, a shirt, chinos, jeans and sneakers
    const r = await live(few, 28);
    expect(r.again).toBe(0);
    expect(r.outfits).toBeGreaterThanOrEqual(4); // of 6, not all of them good
  });
  it('also with a big wardrobe', async () => {
    const r = await live(wardrobe(8), 14);
    expect(r.outfits).toBeGreaterThanOrEqual(10);
    expect(r.lost).toBeLessThan(6);
  }, 30_000);

  it('hardly ever shows bare legs or feet on a cool day if there is something else, and does on a warm one', async () => {
    const kinds: Category[] = ['T_SHIRT', 'T_SHIRT', 'T_SHIRT', 'SHIRT', 'SHIRT', 'SWEATER', 'HOODIE', 'LIGHT_JACKET', 'SHORTS', 'SHORTS', 'CHINOS', 'JEANS', 'SANDALS', 'SNEAKERS', 'BOOTS'];
    const items = kinds.map((category, i) => newItem({ id: i + 1, category, colors: [{ argb: Object.values(C)[i % 8] | 0, proportion: 1 }] }));
    const bareDays = async (t: number) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const sky = { ...weather, temperatureC: t, feelsLikeC: t } as WeatherSnapshot;
      const wears: WearEntry[] = [];
      for (let d = 0; d < 14; d++) {
        vi.setSystemTime(new Date(2027, 4, 1 + d, 9));
        const data = { items, owned: items, wears, ratings: [], saved: [] } as unknown as AppData;
        const first = ui.rank(await ui.pool(data, items, (from, n) => engine.outfitsForWeather(from, { ...ctx, weather: sky }, n), sky), data, null, sky)[0];
        wears.push({ id: d + 1, date: wear.localDay(), itemIds: first.items.map((i) => i.id), createdAt: d });
      }
      vi.useRealTimers();
      return wears.filter((w) => w.itemIds.some((id) => ['SHORTS', 'SANDALS'].includes(kinds[id - 1]))).length;
    };
    expect(await bareDays(16)).toBeLessThanOrEqual(1);
    expect(await bareDays(18)).toBeLessThanOrEqual(4);
    expect(await bareDays(25)).toBeGreaterThanOrEqual(6);
  });

  it('keeps to the occasion: nothing sporty for a formal one, however often the suit was worn', async () => {
    const kinds: Category[] = ['T_SHIRT', 'T_SHIRT', 'SHIRT', 'SHIRT', 'HOODIE', 'BLAZER', 'SHORTS', 'JEANS', 'CHINOS', 'TROUSERS', 'SNEAKERS', 'BOOTS', 'DRESS_SHOES'];
    const items = kinds.map((category, i) => newItem({ id: i + 1, category, colors: [{ argb: Object.values(C)[i % 8] | 0, proportion: 1 }] }));
    for (const t of [12, 25]) {
      vi.useFakeTimers({ toFake: ['Date'] });
      const sky = { ...weather, temperatureC: t, feelsLikeC: t } as WeatherSnapshot;
      const wears: WearEntry[] = [], seen = new Set<Category>();
      for (let d = 0; d < 10; d++) {
        vi.setSystemTime(new Date(2027, 4, 1 + d, 9));
        const data = { items, owned: items, wears, ratings: [], saved: [] } as unknown as AppData;
        const first = ui.rank(await ui.pool(data, items, (from, n) => engine.outfitsForWeather(from, { ...ctx, weather: sky, targetFormality: 'FORMAL' }, n), sky), data, 'FORMAL', sky)[0];
        first.items.forEach((i) => seen.add(i.category));
        wears.push({ id: d + 1, date: wear.localDay(), itemIds: first.items.map((i) => i.id), createdAt: d });
      }
      vi.useRealTimers();
      for (const c of ['T_SHIRT', 'HOODIE', 'SHORTS', 'SNEAKERS'] as Category[]) expect([...seen], `${c} at ${t} degrees`).not.toContain(c);
    }
  });
});

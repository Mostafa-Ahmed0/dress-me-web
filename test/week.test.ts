// Planning a week: variety between days, choices that stay, and what the user turned down.
import { describe, expect, it } from 'vitest';
import { UNSCORED, emptyProfile, makeOutfit, newItem, outfitKey, type Category, type ClothingItem, type Outfit } from '../src/engine/model';
import { atAGlance, keptFor, onDay, wornOutfit, chooseWeek, weatherTurned, type WeekDay } from '../src/ui/week';
import { applyWeek, encodeWeek, firstFree, laterDays, loadWeek, onlyMine, planDay, saveWeek, settleDay, takenBy, turnDown, unplanDay } from '../src/data/week';

let id = 0;
const piece = (category: Category): ClothingItem => newItem({ id: ++id, category });
const [t1, t2, t3] = [piece('T_SHIRT'), piece('SHIRT'), piece('POLO')];
const [b1, b2] = [piece('JEANS'), piece('CHINOS')];
const shoes = piece('SNEAKERS');
const items = [t1, t2, t3, b1, b2, shoes];
const outfit = (total: number, ...of: ClothingItem[]): Outfit => makeOutfit([...of, shoes], { ...UNSCORED, total });
const all = () => [outfit(90, t1, b1), outfit(88, t2, b1), outfit(86, t3, b1), outfit(85, t1, b2), outfit(84, t2, b2), outfit(82, t3, b2)];
const dates = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'];
const day = (i: number, o: Partial<WeekDay> = {}): WeekDay => ({ date: dates[i], occasion: null, candidates: all(), fixed: null, skipped: [], ...o });
const plan = (days: WeekDay[], wears: { date: string; itemIds: number[] }[] = []) =>
  chooseWeek(days, { items, ratings: [], wears: wears.map((w, i) => ({ ...w, id: i, createdAt: 0 })) });
const tops = (p: (Outfit | null)[]) => p.map((o) => o?.items[0].id);

describe('a day at a glance', () => {
  const [puffer, jumper, dress, scarf] = [piece('PUFFER'), piece('SWEATER'), piece('DRESS'), piece('SCARF')];
  const shown = (...of: ClothingItem[]) => atAGlance(of).map((i) => i.category);
  it('shows what tells the days apart, not the coat they share', () => {
    expect(shown(puffer, scarf, t1, b1, shoes)).toEqual(['T_SHIRT', 'JEANS']);
    expect(shown(puffer, shoes, b1, jumper, t1)).toEqual(['SWEATER', 'JEANS']);
    expect(shown(puffer, shoes, dress)).toEqual(['DRESS', 'PUFFER']);
    expect(shown(shoes, dress)).toEqual(['DRESS', 'SNEAKERS']);
  });
  it('shows what was worn instead of what was planned', () => {
    const days = { [dates[0]]: { itemIds: [t1.id, b1.id, shoes.id] }, [dates[1]]: { itemIds: [t2.id, b2.id, shoes.id, 999] } };
    const wears = [{ id: 1, date: dates[0], itemIds: [t3.id, b2.id, shoes.id], createdAt: 0 }, { id: 2, date: dates[2], itemIds: [t1.id, b2.id, shoes.id], createdAt: 0 }];
    expect(dates.map((d) => onDay(d, days, wears, items).map((i) => i.id))).toEqual([[t3.id, b2.id, shoes.id], [], [t1.id, b2.id, shoes.id], []]);
  });
  it('bears with two pieces for the legs, logged for one day or saved before one of them was called something else', async () => {
    const wears = [{ id: 1, date: dates[0], itemIds: [t1.id, b1.id, b2.id, shoes.id], createdAt: 0 }];
    expect(wornOutfit(wears, items, dates[0])).toHaveLength(4);
    const both = makeOutfit([t1, b1, b2, shoes]);
    const engine = await import('../src/engine/engine');
    expect(engine.scoreOutfit(both, { profile: emptyProfile(), weather: null, targetFormality: null }).total).toBeGreaterThan(0);
  });
  it('shows what was worn even if a piece was put away since, but plans nothing with it', () => {
    const planned = { [dates[1]]: { itemIds: [t1.id, b1.id, shoes.id] } };
    const wears = [{ id: 1, date: dates[0], itemIds: [t1.id, b1.id, shoes.id], createdAt: 0 }];
    const inUse = items.filter((i) => i !== t1);
    expect(dates.slice(0, 2).map((d) => onDay(d, planned, wears, inUse, items).length)).toEqual([3, 0]);
  });
  it('shows what there is of an outfit that lost pieces', () => {
    expect(shown(shoes)).toEqual(['SNEAKERS']);
    expect(shown()).toEqual([]);
  });
});

describe('planning again', () => {
  it('leaves the days the user chose', () => {
    const mine = { itemIds: [1, 2], skipped: [], mine: true };
    expect(onlyMine({ a: mine, b: { itemIds: [3], skipped: [] } })).toEqual({ a: mine });
  });
});

describe('planning a week', () => {
  it('does not repeat a top while another good one is free', () => {
    const p = plan([day(0), day(1), day(2)]);
    expect(new Set(tops(p)).size).toBe(3);
    expect(tops(p)[0]).toBe(t1.id); // the best one first
  });
  it('gives trousers a rest, but less strictly than tops', () => {
    const p = plan([day(0), day(1)]);
    expect(p.map((o) => o!.items[1].id)).toEqual([b1.id, b2.id]);
  });
  it('keeps a choice made before and plans the other days around it', () => {
    const kept = outfit(70, t2, b1);
    const p = plan([day(0), day(1, { fixed: kept }), day(2)]);
    expect(p[1]).toBe(kept);
    expect(tops(p)[0]).not.toBe(t2.id);
    expect(tops(p)[2]).not.toBe(t2.id);
  });
  it('does not offer what was turned down for that day, until nothing else is left', () => {
    const [first] = plan([day(0)]);
    expect(outfitKey(plan([day(0, { skipped: [outfitKey(first!)] })])[0]!)).not.toBe(outfitKey(first!));
    expect(plan([day(0, { skipped: all().map(outfitKey) })])[0]).not.toBeNull();
  });
  it('takes what was worn in the last days into account', () => {
    expect(tops(plan([day(0)], [{ date: '2026-12-29', itemIds: [t1.id, b1.id, shoes.id] }]))[0]).not.toBe(t1.id);
  });
  it('never picks clothes that do not suit the weather just for variety', () => {
    const suits = makeOutfit([t1, b1, shoes], { ...UNSCORED, total: 90, weatherFit: 0.9 });
    const cold = makeOutfit([t2, b2, shoes], { ...UNSCORED, total: 80, weatherFit: 0.4 });
    expect(plan([0, 1, 2].map((i) => day(i, { candidates: [suits, cold] })))).toEqual([suits, suits, suits]);
    expect(weatherTurned(0.9, 0.85)).toBe(false);
    expect(weatherTurned(0.9, 0.5)).toBe(true);
    expect(weatherTurned(undefined, 0.1)).toBe(false);
  });
  it('shows for today what was worn, if that was a full outfit, and the last one if there were two', () => {
    const items = [t1, t2, b1, b2, shoes];
    const wear = (id: number, ids: number[], date = '2026-12-16') => ({ id, itemIds: ids, date, createdAt: id });
    const day = (...w: ReturnType<typeof wear>[]) => wornOutfit(w, items, '2026-12-16')?.map((i) => i.id) ?? null;
    expect(day(wear(1, [t1.id, b1.id, shoes.id]))).toEqual([t1.id, b1.id, shoes.id]);
    expect(day(wear(2, [t2.id, b2.id, shoes.id]), wear(1, [t1.id, b1.id, shoes.id]))).toEqual([t2.id, b2.id, shoes.id]);
    expect(day(wear(1, [t1.id, b1.id, shoes.id], '2026-12-15')), 'yesterday').toBeNull();
    expect(day(wear(1, [t1.id])), 'only a top was logged').toBeNull();
    expect(day(wear(1, [t1.id, b1.id, 999])), 'a piece is gone').toBeNull();
  });

  it('repeats when there is only one outfit, and leaves a day empty without any', () => {
    const only = outfit(90, t1, b1);
    expect(plan([day(0, { candidates: [only] }), day(1, { candidates: [only] }), day(2, { candidates: [] })])).toEqual([only, only, null]);
  });
});

describe('what the account gets of the week', () => {
  it('leaves out a day whose outfit lost a piece, not just the piece', () => {
    const stored = JSON.stringify({ days: { '2027-01-06': { itemIds: [1, 2], skipped: [], mine: true }, '2027-01-07': { itemIds: [1], skipped: [], mine: true } }, occasions: {} });
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => stored, setItem: () => undefined, removeItem: () => undefined };
    expect(encodeWeek((id) => (id === 1 ? 'a' : undefined)).days).toEqual({ '2027-01-07': ['a'] });
  });
});

describe('a day further ahead', () => {
  const today = '2027-01-01', far = '2027-01-23';
  const fresh = () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  };
  it('has an outfit and a name, and is listed until it is over; without a name, until the week reaches it', () => {
    fresh();
    saveWeek(planDay(planDay(loadWeek(), far, [1, 2], ' A wedding '), '2027-01-03', [1], ''), today);
    expect(laterDays(loadWeek(), today)).toEqual([{ date: far, itemIds: [1, 2], name: 'A wedding' }]);
    expect(laterDays(loadWeek(), far)).toHaveLength(1);
    expect(laterDays(planDay(loadWeek(), far, [1, 2], ''), '2027-01-16')).toHaveLength(1);
    expect(laterDays(planDay(loadWeek(), far, [1, 2], ''), '2027-01-17')).toEqual([]);
    expect(loadWeek().names).toEqual({ [far]: 'A wedding' });
    saveWeek(unplanDay(loadWeek(), far), today);
    expect(laterDays(loadWeek(), today)).toEqual([]);
    expect(loadWeek().names).toEqual({});
  });
  it('is forgotten once it is over', () => {
    fresh();
    saveWeek(planDay(loadWeek(), far, [1], 'A wedding'), today);
    saveWeek(loadWeek(), '2027-01-24');
    expect(loadWeek()).toMatchObject({ days: {}, names: {} });
  });
  it('reaches the other devices, and one that does not know names does not lose them', () => {
    fresh();
    saveWeek(planDay(loadWeek(), far, [1, 2], 'A wedding'), today);
    const sent = encodeWeek((id) => 'u' + id);
    expect(sent).toMatchObject({ days: { [far]: ['u1', 'u2'] }, names: { [far]: 'A wedding' } });
    fresh();
    applyWeek(sent, (u) => Number(u.slice(1)));
    expect(laterDays(loadWeek(), today)).toEqual([{ date: far, itemIds: [1, 2], name: 'A wedding' }]);
    applyWeek({ days: { [far]: ['u1'] }, occasions: {} }, (u) => Number(u.slice(1)));
    expect(laterDays(loadWeek(), today)).toEqual([{ date: far, itemIds: [1], name: 'A wedding' }]);
    applyWeek({ days: { [far]: ['u1'] }, occasions: {}, names: { [far]: 7, x: 'y' } as never }, (u) => Number(u.slice(1)));
    expect(loadWeek().names).toEqual({});
  });
});

describe('a day that is planned already', () => {
  const week = planDay(planDay({ days: { '2027-03-03': { itemIds: [5], skipped: [] } }, occasions: {} } as never, '2027-03-01', [1, 2], "Anna's wedding"), '2027-03-02', [3]);
  it('is told by its name, or as one without', () => {
    expect(takenBy(week, '2027-03-01')).toBe("Anna's wedding");
    expect(takenBy(week, '2027-03-02')).toBe('');
    expect(takenBy(week, '2027-03-03')).toBeNull(); // the app's own idea: nothing is lost
  });
  it('is not suggested for another plan', () => {
    expect(firstFree(week, '2027-03-01')).toBe('2027-03-03');
    expect(firstFree(week, '2027-02-28')).toBe('2027-02-28');
  });
});

describe('a planned outfit with a piece in the wash', () => {
  const clean = items.filter((i) => i !== b1), ids = [t1.id, b1.id, shoes.id];
  const there = (plan: Parameters<typeof keptFor>[0], owned = items) => keptFor(plan, clean, owned)?.map((i) => i.id) ?? null;
  it('stays if the user chose it, and makes way if the app did', () => {
    expect(there({ itemIds: ids, skipped: [], mine: true })).toEqual(ids);
    expect(there({ itemIds: ids, skipped: [] })).toBeNull();
    expect(there({ itemIds: [t1.id, b2.id, shoes.id], skipped: [] })).toEqual([t1.id, b2.id, shoes.id]);
  });
  it('makes way if a piece is gone for good, or if there is none', () => {
    expect(there({ itemIds: ids, skipped: [], mine: true }, clean)).toBeNull();
    expect(there({ itemIds: [], skipped: [], mine: true })).toBeNull();
    expect(there(undefined)).toBeNull();
  });
});

describe('turning down the outfit of a day', () => {
  const empty = { days: {}, occasions: {} };
  const wedding = planDay(empty, '2027-03-01', [1, 2], "Anna's wedding");
  it('leaves a day with a name the user\'s own, so that the name is not lost with the next sync', () => {
    const w = settleDay(turnDown(wedding, '2027-03-01', '1-2'), '2027-03-01', [3, 4], .8);
    expect(w.days['2027-03-01']).toEqual({ itemIds: [3, 4], skipped: ['1-2'], fit: .8, mine: true });
    expect(takenBy(w, '2027-03-01')).toBe("Anna's wedding");
  });
  it('gives any other day back to the app', () => {
    const w = settleDay(turnDown(planDay(empty, '2027-03-01', [1, 2]), '2027-03-01', '1-2'), '2027-03-01', [3, 4], .8);
    expect(w.days['2027-03-01']).toEqual({ itemIds: [3, 4], skipped: ['1-2'], fit: .8 });
  });
});

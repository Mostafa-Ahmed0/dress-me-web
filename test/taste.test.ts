// Learning from thumbs: how ratings re-order outfits, what is said about them, and how they are stored and synced.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

// Node has no FileReader; the export reads photos with it.
(globalThis as { FileReader?: unknown }).FileReader = class {
  result = '';
  onload = () => undefined as void;
  readAsDataURL(b: Blob) {
    void b.arrayBuffer().then((x) => {
      this.result = `data:${b.type};base64,${Buffer.from(x).toString('base64')}`;
      this.onload();
    });
  }
};

import { exportBackup, importBackup } from '../src/data/backup';
import { addItem, allItems, allRatings, clearAll, deleteItem, rateOutfit } from '../src/data/db';
import { UNSCORED, makeOutfit, newItem, type Category, type ClothingItem, type Outfit, type Rating } from '../src/engine/model';
import type { PushRow, RemoteRow, RemoteSync } from '../src/sync/engine';
import { runSync } from '../src/sync/engine';
import { browserLocalSync } from '../src/sync/local';
import { byTaste, learned, ratingOf, tasteRound } from '../src/ui/taste';

const NAVY = 0xff1b2a41;
const TAN = 0xffc19a6b;
const RED = 0xffc8202f;
const piece = (id: number, category: Category, argb: number): ClothingItem => newItem({ id, category, colors: [{ argb, proportion: 1 }] });
const [navyTee, redTee, tanChinos, jeans, shoes] = [piece(1, 'T_SHIRT', NAVY), piece(2, 'T_SHIRT', RED), piece(3, 'CHINOS', TAN), piece(4, 'JEANS', NAVY), piece(5, 'SNEAKERS', 0xfff8f8f6)];
const items = [navyTee, redTee, tanChinos, jeans, shoes];
const outfit = (total: number, weatherFit: number | null, ...of: ClothingItem[]): Outfit => makeOutfit(of, { ...UNSCORED, total, weatherFit });
let n = 0;
const rated = (liked: boolean, of: ClothingItem[], occasion: Rating['occasion'] = null): Rating => ({ id: ++n, itemIds: of.map((i) => i.id), liked, occasion, createdAt: n });
const ids = (list: Outfit[]) => list.map((o) => o.items.map((i) => i.id).join('-'));

describe('ranking by taste', () => {
  const a = outfit(80, 0.9, redTee, jeans, shoes);
  const b = outfit(77, 0.9, navyTee, tanChinos, shoes);

  it('changes nothing without thumbs', () => {
    expect(byTaste([a, b], items, [], null)).toEqual([a, b]);
  });
  it('moves outfits with liked pieces up, without changing their score', () => {
    const out = byTaste([a, b], items, [rated(true, [navyTee, jeans, shoes]), rated(true, [navyTee, tanChinos, piece(9, 'BOOTS', TAN)])], null);
    expect(ids(out)).toEqual(['1-3-5', '2-4-5']);
    expect(out[0].score.total).toBe(77);
  });
  it('puts an outfit turned down last, however well it scores', () => {
    expect(ids(byTaste([outfit(99, 1, redTee, jeans, shoes), b], items, [rated(false, [redTee, jeans, shoes])], null))).toEqual(['1-3-5', '2-4-5']);
  });
  it('counts a thumb given for another occasion less', () => {
    const near = [outfit(80, 0.9, redTee, jeans, shoes), outfit(73, 0.9, navyTee, tanChinos, shoes)];
    const like = (o: Rating['occasion']) => [rated(true, [navyTee, tanChinos, piece(9, 'BOOTS', TAN)], o)];
    expect(ids(byTaste(near, items, like('CASUAL'), 'CASUAL'))[0]).toBe('1-3-5');
    expect(ids(byTaste(near, items, like('FORMAL'), 'CASUAL'))[0]).toBe('2-4-5');
  });
  it('never lifts an outfit that is much worse for the weather', () => {
    const cold = outfit(77, 0.4, navyTee, tanChinos, shoes);
    expect(ids(byTaste([a, cold], items, [rated(true, [navyTee, jeans, shoes]), rated(true, [navyTee, tanChinos, shoes])], null))[0]).toBe('2-4-5');
  });
  it('finds the thumb for exactly these pieces, in any order', () => {
    const r = rated(true, [navyTee, jeans, shoes]);
    expect(ratingOf([r], [5, 1, 4])).toBe(r);
    expect(ratingOf([r], [5, 1])).toBeUndefined();
  });
});

describe('what the thumbs taught', () => {
  it('names pieces and colour pairs with a clear lean, and nothing after a single thumb', () => {
    expect(learned(items, [rated(true, [navyTee, tanChinos, shoes])])).toEqual({ more: [], less: [] });
    const r = learned(items, [
      rated(true, [navyTee, tanChinos, shoes]), rated(true, [navyTee, tanChinos, piece(9, 'BOOTS', TAN)]), rated(true, [navyTee, tanChinos]),
      rated(false, [redTee, jeans, shoes]), rated(false, [redTee, tanChinos, shoes]), rated(false, [redTee, jeans]),
    ]);
    expect(r.more).toContain('navy with camel');
    const loafers = piece(8, 'LOAFERS', NAVY);
    expect(learned([...items, loafers], [1, 2, 3].map(() => rated(true, [navyTee, tanChinos, loafers]))).more).toContain('navy loafers');
    expect(r.less.some((x) => /red/.test(x))).toBe(true);
  });
});

describe('the round of outfits to rate', () => {
  it('shows different outfits first, and none that is already rated', () => {
    const boots = piece(6, 'BOOTS', TAN);
    const pool = [outfit(90, 1, navyTee, tanChinos, shoes), outfit(89, 1, navyTee, tanChinos, boots), outfit(70, 1, redTee, jeans, boots), outfit(60, 1, redTee, tanChinos, shoes)];
    const picked = tasteRound(pool, [rated(true, [redTee, tanChinos, shoes])], 3);
    expect(ids(picked)).toEqual(['1-3-5', '2-4-6', '1-3-6']);
  });
});

describe('storing thumbs', () => {
  const ITEMS = ['T_SHIRT', 'JEANS', 'SNEAKERS'] as const;
  let own: number[] = [];
  const server = new Map<string, RemoteRow>();
  let clock = Date.parse('2026-12-01T00:00:00Z');
  const remote: RemoteSync = {
    pull: async (table, since) => [...server].filter(([k, r]) => k.startsWith(table + '|') && (!since || r.server_updated_at >= since)).map(([, r]) => r),
    push: async (table, rows: PushRow[]) => rows.forEach((r) => server.set(`${table}|${r.id}`, { ...r, server_updated_at: new Date((clock += 10)).toISOString() })),
    uploadPhoto: async () => undefined, removePhoto: async () => undefined, downloadPhoto: async () => null,
  };
  const sync = () => runSync(browserLocalSync, remote, 'u');
  beforeEach(async () => {
    await clearAll();
    server.clear();
    browserLocalSync.setState({ userId: null, cursors: {} });
    own = [];
    for (const category of ITEMS) own.push(await addItem(newItem({ category }), new Blob(['x'])));
  });

  it('keeps one thumb per outfit: a second one replaces it, null takes it back', async () => {
    await rateOutfit(own, true, 'CASUAL');
    await rateOutfit([...own].reverse(), false, null);
    expect((await allRatings()).map((r) => [r.liked, r.occasion])).toEqual([[false, null]]);
    await rateOutfit(own, null, null);
    expect(await allRatings()).toEqual([]);
  });

  it('forgets a thumb when one of its pieces is deleted', async () => {
    await rateOutfit(own, true, null);
    await deleteItem(own[0]);
    expect(await allRatings()).toEqual([]);
  });

  it('syncs thumbs, changes and removals between devices', async () => {
    await rateOutfit(own, true, 'FORMAL');
    await sync();
    expect([...server].filter(([k]) => k.startsWith('ratings|')).map(([, r]) => r.data)).toMatchObject([{ v: 1, liked: true, occasion: 'FORMAL' }]);
    // The same account on an empty device.
    await clearAll();
    browserLocalSync.setState({ userId: null, cursors: {} });
    await sync();
    const here = (await allItems()).map((i) => i.id).sort();
    const [r] = await allRatings();
    expect([...r.itemIds].sort()).toEqual(here);
    await rateOutfit(r.itemIds, null, null);
    await sync();
    expect([...server].find(([k]) => k.startsWith('ratings|'))![1].deleted).toBe(true);
  });

  it('is part of a backup; an older backup without thumbs still works', async () => {
    await rateOutfit(own, false, null);
    const file = await exportBackup();
    await clearAll();
    await importBackup(file);
    expect((await allRatings()).map((r) => r.liked)).toEqual([false]);
    const old = JSON.parse(await file.text());
    delete old.ratings;
    await importBackup(new Blob([JSON.stringify(old)]));
    expect(await allRatings()).toEqual([]);
  });
});

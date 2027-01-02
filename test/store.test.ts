// UI state helpers (src/ui/store.ts) on the real storage layer (fake-indexeddb).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

import { newItem, wearable } from '../src/engine/model';
import { addItem, allItems, allSavedOutfits, allWears, changeWear, db, deleteWear, getImage, loadProfile, logWear, saveOutfit, setAway, setCutout, setFavorite, changeItems, deleteItems, toggleSavedOutfit } from '../src/data/db';
import { pickPiece } from '../src/ui/pick';
import { holdReload, reloadWhenSafe } from '../src/ui/reload';
import { photoUrl, prunePhotoUrls, updateProfile } from '../src/ui/store';

afterEach(() => vi.restoreAllMocks());

describe('profile changes', () => {
  it('two quick changes both stick (each starts from the stored profile)', () => {
    updateProfile((p) => ({ ...p, favoriteColors: [...p.favoriteColors, 1] }));
    updateProfile((p) => ({ ...p, favoriteColors: [...p.favoriteColors, 2] }));
    expect(loadProfile().favoriteColors).toEqual([1, 2]);
  });
});

describe('photo URLs', () => {
  const photo = new Blob(['x'], { type: 'image/jpeg' });

  it('looks a missing photo up again once it has arrived', async () => {
    expect(await photoUrl('late')).toBeNull();
    await addItem(newItem({ category: 'T_SHIRT', imageId: 'late' }), photo);
    expect(await photoUrl('late')).toMatch(/^blob:/);
  });

  it('frees the URLs of deleted items only', async () => {
    await addItem(newItem({ category: 'JEANS', imageId: 'gone' }), photo);
    const kept = await photoUrl('late');
    const gone = await photoUrl('gone');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const inUse = (await allItems()).map((i) => i.imageId).filter((id) => id !== 'gone');
    prunePhotoUrls(new Set(inUse));
    await Promise.resolve();
    expect(revoke.mock.calls).toEqual([[gone]]);
    expect(await photoUrl('late')).toBe(kept);
  });
});

describe('the same outfit from two devices', () => {
  // Each device made its own record; after a sync both are here.
  it('is no longer saved after one tap', async () => {
    await toggleSavedOutfit([1, 2]);
    await (await db()).add('outfits', { itemIds: [2, 1], name: null, createdAt: 2, uid: 'other-device', modifiedAt: 2 } as never);
    await toggleSavedOutfit([1, 2]);
    expect(await allSavedOutfits()).toEqual([]);
    expect(await (await db()).get('pending', 'outfits:other-device')).toMatchObject({ deleted: true });
  });

  it('changes what was logged for a day, without leaving the same outfit twice', async () => {
    const day = '2026-11-20';
    const a = await logWear([41, 42], day), b = await logWear([43], day);
    const on = async () => (await allWears()).filter((w) => w.date === day).sort((x, y) => x.id - y.id).map((w) => [w.id, w.itemIds]);
    const before = (await allWears()).find((w) => w.id === a)!;
    await changeWear(a, [42, 44, 44]);
    expect(await on()).toEqual([[a, [42, 44]], [b, [43]]]);
    const after = (await allWears()).find((w) => w.id === a)!;
    expect(after).toMatchObject({ uid: before.uid, createdAt: before.createdAt });
    expect(after.modifiedAt).toBeGreaterThan(before.modifiedAt!);
    expect((await (await db()).getAll('pending')).some((p) => p.uid === before.uid && !p.deleted)).toBe(true);
    await changeWear(b, [44, 42]);
    expect(await on()).toEqual([[a, [42, 44]]]);
    await changeWear(b, [1]); // gone meanwhile, such as by a sync
    expect(await on()).toHaveLength(1);
    await deleteWear(a);
  });
  it('is no longer logged after one tap', async () => {
    const id = await logWear([1, 2], '2026-12-30');
    await logWear([3], '2026-12-30');
    await (await db()).add('wears', { itemIds: [2, 1], date: '2026-12-30', createdAt: 2, uid: 'other-wear', modifiedAt: 2 } as never);
    await (await db()).add('wears', { itemIds: [1, 2], date: '2026-12-29', createdAt: 2, uid: 'day-before', modifiedAt: 2 } as never);
    await deleteWear(id);
    expect((await allWears()).map((w) => [w.date, w.itemIds])).toEqual([['2026-12-30', [3]], ['2026-12-29', [1, 2]]]);
  });
});

describe('reloading for a new version', () => {
  it('waits until nothing unsaved is open', () => {
    const reload = vi.fn();
    const a = holdReload();
    const b = holdReload();
    reloadWhenSafe(reload);
    a();
    a(); // releasing twice counts once
    expect(reload).not.toHaveBeenCalled();
    b();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('happens at once otherwise', () => {
    const reload = vi.fn();
    reloadWhenSafe(reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('another tab', () => {
  it('hears about changes made in this one', async () => {
    vi.resetModules();
    const other = await import('../src/data/db');
    const heard = vi.fn();
    other.onChange(heard);
    await addItem(newItem({ category: 'BELT' }), new Blob(['x']));
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
  });
});

describe('browsers that cannot store photo files (Safari in private browsing)', () => {
  it('still keep photos and cut-outs, and read the ones stored as files before', async () => {
    const d = await db();
    await d.put('images', { id: 'before', blob: new Blob(['old photo'], { type: 'image/jpeg' }) });
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: object, key?: IDBValidKey) {
      if (Object.values(value).some((v) => v instanceof Blob)) throw new DOMException('Error preparing Blob/File data to be stored in object store', 'UnknownError');
      return put.call(this, value, key);
    });
    const id = await addItem(newItem({ category: 'HAT', imageId: 'hat' }), new Blob(['photo'], { type: 'image/jpeg' }));
    await setCutout('hat', new Blob(['cut'], { type: 'image/webp' }));
    const stored = await getImage('hat');
    expect([await stored!.text(), stored!.type]).toEqual(['photo', 'image/jpeg']);
    expect((await getImage('cut:hat'))!.type).toBe('image/webp');
    expect(await (await getImage('before'))!.text()).toBe('old photo');
    expect(id).toBeGreaterThan(0);
  });
});

describe('clothes in the wash', () => {
  it('are left out of what can be worn, and come back together', async () => {
    const ids = [await addItem(newItem({ category: 'SHIRT', name: 'a' }), new Blob(['x'])), await addItem(newItem({ category: 'SHIRT', name: 'b' }), new Blob(['x']))];
    await setAway(ids, true);
    const mine = (await allItems()).filter((i) => ids.includes(i.id));
    expect(wearable(mine)).toEqual([]);
    await setAway(ids, false);
    expect(wearable((await allItems()).filter((i) => ids.includes(i.id)))).toHaveLength(2);
  });
});

describe('several clothes together', () => {
  it('become favourites and are deleted, and only those', async () => {
    const ids: number[] = [];
    for (const name of ['a', 'b', 'c']) ids.push(await addItem(newItem({ category: 'SCARF', name }), new Blob(['x'])));
    const mine = async () => (await allItems()).filter((i) => ids.includes(i.id)).map((i) => [i.name, i.favorite]).sort();
    await setFavorite(ids.slice(0, 2), true);
    expect(await mine()).toEqual([['a', true], ['b', true], ['c', false]]);
    await setFavorite(ids.slice(0, 1), false);
    await deleteItems(ids.slice(1));
    expect(await mine()).toEqual([['a', false]]);
  });
});

describe('changing several clothes', () => {
  it('sets only what was asked for, and leaves those alone that have it already', async () => {
    const a = await addItem(newItem({ category: 'BELT', name: 'x', warmth: 4, formality: 'FORMAL' }), new Blob(['x']));
    const b = await addItem(newItem({ category: 'BELT', name: 'y', warmth: 1, formality: 'CASUAL', seasons: ['SUMMER'] }), new Blob(['x']));
    const at = async (id: number) => (await allItems()).find((i) => i.id === id)!;
    const before = (await at(b)).modifiedAt;
    await changeItems([a, b], { seasons: ['SUMMER'] });
    expect(await at(a)).toMatchObject({ name: 'x', warmth: 4, formality: 'FORMAL', seasons: ['SUMMER'] });
    expect((await at(b)).modifiedAt).toBe(before);
    await changeItems([a, b], { formality: 'CASUAL', seasons: [] });
    expect([(await at(a)).formality, (await at(b)).seasons]).toEqual(['CASUAL', []]);
  });
});

describe('own outfits', () => {
  const saved = async () => (await allSavedOutfits()).map((o) => [o.itemIds, o.name]);
  it('are saved with a name, once per set of pieces, and can be changed', async () => {
    for (const o of await allSavedOutfits()) await toggleSavedOutfit(o.itemIds);
    const id = await saveOutfit([11, 12], ' Friday ');
    expect(await saved()).toEqual([[[11, 12], 'Friday']]);
    expect(await saveOutfit([12, 11], 'Office')).toBe(id); // the same pieces: renamed, not doubled
    expect(await saved()).toEqual([[[12, 11], 'Office']]);
    await saveOutfit([11, 12], '');
    expect(await saved()).toEqual([[[11, 12], 'Office']]); // saved again without a name: it keeps the one it has
    await saveOutfit([11, 13], '', id);
    expect(await saved()).toEqual([[[11, 13], null]]);
    const o = (await allSavedOutfits())[0];
    expect(await (await db()).get('pending', `outfits:${o.uid}`)).toMatchObject({ deleted: false, modifiedAt: o.modifiedAt });
  });
  it('get their name back when the bookmark is tapped off and on again', async () => {
    await saveOutfit([31, 32], 'Interview');
    await toggleSavedOutfit([32, 31]);
    expect((await saved()).map((o) => o[1])).not.toContain('Interview');
    await toggleSavedOutfit([31, 32]);
    expect((await saved())[0]).toEqual([[31, 32], 'Interview']);
    await toggleSavedOutfit([31, 32]);
  });
  it('merge when one is changed into another', async () => {
    const other = await saveOutfit([21, 22], 'Other');
    const first = (await allSavedOutfits()).find((o) => o.id !== other)!;
    await saveOutfit([22, 21], 'Merged', first.id);
    expect(await saved()).toEqual([[[22, 21], 'Merged']]);
  });
});

describe('picking pieces', () => {
  it('swaps the piece of the same kind, but takes several accessories', () => {
    const [tee, shirt, hat, bag] = (['T_SHIRT', 'SHIRT', 'HAT', 'BAG'] as const).map((category, i) => newItem({ category, id: i + 1 }));
    const all = [tee, shirt, hat, bag];
    expect(pickPiece([1], shirt, all)).toEqual([2]);
    expect(pickPiece([2], shirt, all)).toEqual([]);
    expect(pickPiece([1, 3], bag, all)).toEqual([1, 3, 4]);
  });
  it('lets a dress stand in for top and bottom, and the other way round', () => {
    const [tee, jeans, dress] = (['T_SHIRT', 'JEANS', 'DRESS'] as const).map((category, i) => newItem({ category, id: i + 1 }));
    expect(pickPiece([1, 2], dress, [tee, jeans, dress])).toEqual([3]);
    expect(pickPiece([3], jeans, [tee, jeans, dress])).toEqual([2]);
  });
});

// Last: it leaves the database closed.
describe('a newer version of the app in another tab', () => {
  it('is not kept waiting by this one, which reloads when nothing unsaved is open', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    const open = (await db()).version;
    const release = holdReload();
    const upgraded = new Promise<string>((done, failed) => {
      const r = indexedDB.open('wardrobe-match', open + 1);
      r.onsuccess = () => { r.result.close(); done('open'); };
      r.onerror = () => failed(r.error);
    });
    const soon = () => Promise.race([upgraded, new Promise((r) => setTimeout(() => r('still waiting'), 300))]);
    expect(await soon()).toBe('still waiting'); // an edit is open here: it can still be saved
    expect(reload).not.toHaveBeenCalled();
    release();
    expect(await soon()).toBe('open');
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

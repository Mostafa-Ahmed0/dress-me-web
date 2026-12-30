// UI state helpers (src/ui/store.ts) on the real storage layer (fake-indexeddb).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

import { newItem } from '../src/engine/model';
import { addItem, allItems, allSavedOutfits, allWears, db, deleteWear, loadProfile, logWear, toggleSavedOutfit } from '../src/data/db';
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

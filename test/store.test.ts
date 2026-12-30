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
import { addItem, allItems, loadProfile } from '../src/data/db';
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

// Import of a backup file: incomplete records are repaired, unusable files change nothing.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

import { BACKUP_FORMAT, backupFileName, importBackup } from '../src/data/backup';
import { addItem, allItems, allSavedOutfits, allWears, clearAll, clearProfile, loadProfile } from '../src/data/db';
import { newItem } from '../src/engine/model';

const file = (o: object) => new Blob([JSON.stringify({ format: BACKUP_FORMAT, version: 2, exportedAt: '', profile: {}, items: [], images: {}, outfits: [], ...o })]);
const tee = (o: object = {}) => ({ ...newItem({ category: 'T_SHIRT', id: 1, imageId: 'a' }), ...o });

describe('importing a backup', () => {
  beforeEach(async () => {
    await clearAll();
    clearProfile();
  });

  it('fills in fields that are missing or unknown', async () => {
    const { seasons: _s, formality: _f, warmth: _w, ...rest } = tee();
    void [_s, _f, _w];
    await importBackup(file({ items: [{ ...rest, pattern: 'TARTAN', colors: [{ argb: 0xff112233, proportion: 0.5 }, { argb: 'red' }] }] }));
    const [it] = await allItems();
    expect(it).toMatchObject({ seasons: [], formality: 'CASUAL', warmth: newItem({ category: 'T_SHIRT' }).warmth, pattern: 'SOLID', colors: [{ argb: 0xff112233, proportion: 0.5 }] });
  });

  it('ignores profile values it cannot use', async () => {
    await importBackup(file({ profile: { favoriteColors: null, avoidColors: [0xff000000, 'x'], undertone: 'GREEN', temperatureUnit: 'KELVIN', location: { name: 'X', latitude: '1' }, skinTone: 'pale' } }));
    expect(loadProfile()).toMatchObject({ favoriteColors: [], avoidColors: [0xff000000], undertone: null, temperatureUnit: 'CELSIUS', location: null, skinTone: null });
  });

  it('drops outfits and wear entries that point at nothing', async () => {
    await importBackup(file({ items: [tee()], outfits: [{ id: 1, itemIds: [1, 99], name: null, createdAt: 1 }, { id: 2, itemIds: [99], name: null, createdAt: 1 }], wears: [{ id: 1, itemIds: [1], date: '2026-12-01', createdAt: 1 }, { id: 2, itemIds: [1], date: 'soon', createdAt: 1 }] }));
    expect((await allSavedOutfits()).map((o) => o.itemIds)).toEqual([[1]]);
    expect((await allWears()).map((w) => w.date)).toEqual(['2026-12-01']);
  });

  it('changes nothing and says so when the file cannot be stored', async () => {
    await addItem(newItem({ category: 'JEANS' }), new Blob(['x']));
    const twice = [tee({ uid: 'same' }), tee({ id: 2, uid: 'same' })];
    await expect(importBackup(file({ items: twice }))).rejects.toThrow('Nothing was changed');
    await expect(importBackup(file({ items: [tee()], images: { a: 'not a photo' } }))).rejects.toThrow('Nothing was changed');
    expect((await allItems()).map((i) => i.category)).toEqual(['JEANS']);
  });

  it('names the file after the local day', () => {
    expect(backupFileName(new Date(2026, 11, 31, 0, 5))).toBe('wardrobe-match-backup-2026-12-31.json');
    expect(backupFileName(new Date(2026, 11, 31, 23, 55))).toBe('wardrobe-match-backup-2026-12-31.json');
  });
});

// Import of a backup file: incomplete records are repaired, unusable files change nothing.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
// Node has no FileReader; the export only asks it for data URLs.
(globalThis as { FileReader?: unknown }).FileReader = class {
  result = '';
  onload = () => undefined;
  readAsDataURL(b: Blob) {
    void b.arrayBuffer().then((a) => {
      this.result = `data:${b.type};base64,${Buffer.from(a).toString('base64')}`;
      this.onload();
    });
  }
};

import { BACKUP_FORMAT, backupFileName, exportBackup, importBackup } from '../src/data/backup';
import { loadWeek, saveWeek } from '../src/data/week';
import { addItem, allItems, allSavedOutfits, allWears, clearAll, clearProfile, db, loadProfile } from '../src/data/db';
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

  it('keeps prices, if they are prices', async () => {
    await importBackup(file({ items: [{ ...tee(), price: 49.95 }, { ...tee(), id: 2, uid: undefined, price: 'free' }] }));
    expect((await allItems()).map((i) => i.price).sort()).toEqual([49.95, undefined]);
  });

  it('keeps notes, cut to the length the app takes', async () => {
    await importBackup(file({ items: [{ ...tee(), note: 'Arket, M' }, { ...tee(), id: 2, uid: undefined, note: 7 }, { ...tee(), id: 3, uid: undefined, note: 'x'.repeat(9000) }] }));
    expect((await allItems()).map((i) => i.note?.length).sort()).toEqual([500, 8, undefined]);
  });

  it('keeps the exact kind, if there is such a one', async () => {
    await importBackup(file({ items: [{ ...tee(), category: 'TROUSERS', kind: 'JOGGERS' }, { ...tee(), id: 2, uid: undefined, kind: 'SPACESUIT' }] }));
    expect((await allItems()).map((i) => i.kind).sort()).toEqual(['JOGGERS', undefined]);
  });

  it('keeps what is put away apart', async () => {
    await importBackup(file({ items: [{ ...tee(), stored: true }, { ...tee(), id: 2, uid: undefined, stored: 'yes' }] }));
    expect((await allItems()).filter((i) => i.stored != null).map((i) => i.stored)).toEqual([true]);
  });

  it('keeps what is only wished for apart', async () => {
    await importBackup(file({ items: [{ ...tee(), wanted: true }, { ...tee(), id: 2, uid: undefined, wanted: 'yes' }] }));
    expect((await allItems()).filter((i) => i.wanted != null).map((i) => i.wanted)).toEqual([true]);
  });

  it('sends a picture made for a piece to the account again, and keeps the wish to have none', async () => {
    const images = { a: 'data:image/jpeg;base64,YQ==', 'cut:a': 'data:image/webp;base64,Yg==', b: 'data:image/jpeg;base64,YQ==', c: 'data:image/jpeg;base64,YQ==', 'cut:gone': 'data:image/webp;base64,Yg==' };
    await importBackup(file({ images, items: [{ ...tee(), shopAt: 5 }, { ...tee(), id: 2, uid: undefined, imageId: 'b', shopAt: 5 }, { ...tee(), id: 3, uid: undefined, imageId: 'c', shopAt: -1 }] }));
    const items = (await allItems()).sort((x, y) => x.id - y.id);
    expect(items[0].shopAt, 'newer than what other devices have').toBe(items[0].modifiedAt);
    expect(items.slice(1).map((i) => i.shopAt), 'without its picture there is none').toEqual([undefined, -1]);
    const pending = await (await db()).getAll('pending');
    expect(pending.filter((p) => p.shop).map((p) => p.uid)).toEqual([items[0].uid]);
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

  it('replaces sync ids that the account server would refuse', async () => {
    const good = 'AAAAAAAA-0000-4000-8000-000000000001';
    await importBackup(file({ items: [tee({ uid: 'not-a-uuid' }), tee({ id: 2, uid: good })], outfits: [{ id: 1, uid: 'x', itemIds: [1], name: null, createdAt: 1 }] }));
    const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    const uids = (await allItems()).map((i) => i.uid!);
    for (const u of [...uids, (await allSavedOutfits())[0].uid!]) expect(u).toMatch(uuid);
    expect(uids).toContain(good.toLowerCase()); // the server's spelling, or the item would come back twice
  });

  it('changes nothing and says so when the file cannot be stored', async () => {
    await addItem(newItem({ category: 'JEANS' }), new Blob(['x']));
    const uid = crypto.randomUUID();
    const twice = [tee({ uid }), tee({ id: 2, uid })];
    await expect(importBackup(file({ items: twice }))).rejects.toThrow('Nothing was changed');
    await expect(importBackup(file({ items: [tee()], images: { a: 'not a photo' } }))).rejects.toThrow('Nothing was changed');
    expect((await allItems()).map((i) => i.category)).toEqual(['JEANS']);
  });

  it('brings back the outfits and occasions chosen for the week', async () => {
    const top = await addItem(newItem({ category: 'T_SHIRT' }), new Blob(['x']));
    const jeans = await addItem(newItem({ category: 'JEANS' }), new Blob(['x']));
    saveWeek({ days: { '2027-01-06': { itemIds: [top, jeans], skipped: [], mine: true }, '2027-01-07': { itemIds: [top], skipped: [] } }, occasions: { 5: 'FORMAL' } }, '2027-01-01');
    const backup = await exportBackup();
    await clearAll();
    clearProfile();
    await importBackup(backup);
    const ids = (await allItems()).sort((a, b) => (a.category === 'T_SHIRT' ? -1 : b.category === 'T_SHIRT' ? 1 : 0)).map((i) => i.id);
    expect(loadWeek()).toMatchObject({ days: { '2027-01-06': { itemIds: ids, mine: true } }, occasions: { 5: 'FORMAL' } });
    expect(Object.keys(loadWeek().days)).toEqual(['2027-01-06']);
    // Backups made before this, or with a damaged plan, still come in.
    await importBackup(file({ items: [tee()], week: { days: { '2027-01-06': [null], x: 3 }, occasions: 'no' } }));
    expect(loadWeek()).toEqual({ days: {}, occasions: {}, names: {} });
    await importBackup(file({ items: [tee()] }));
    expect(loadWeek()).toEqual({ days: {}, occasions: {} });
  });

  it('names the file after the local day', () => {
    expect(backupFileName(new Date(2026, 11, 31, 0, 5))).toBe('wardrobe-match-backup-2026-12-31.json');
    expect(backupFileName(new Date(2026, 11, 31, 23, 55))).toBe('wardrobe-match-backup-2026-12-31.json');
  });
});

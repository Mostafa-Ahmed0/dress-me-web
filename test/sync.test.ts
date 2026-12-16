// Accounts and sync: the sync engine with the real IndexedDB adapter (fake-indexeddb) against an in-memory
// server that applies the same rules as supabase/migrations (newest edit wins, server_updated_at stamps).
// The SQL itself (row level security, the trigger) is tested by scripts/test-supabase.sh.
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RemoteRow, RemoteSync, RemoteTable, PushRow } from '../src/sync/engine';
import { photoPath, runSync } from '../src/sync/engine';
import { decodeItem, encodeItem, fromHex, toHex, type ItemData, type OutfitData } from '../src/sync/format';
import { newItem, type ClothingItem } from '../src/engine/model';

// ---------------------------------------------------------------- environment

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

// ---------------------------------------------------------------- fake server

class FakeServer {
  rows = new Map<string, RemoteRow & { user: string }>();
  photos = new Map<string, Blob>();
  private clock = Date.parse('2026-12-01T00:00:00Z');
  private key = (user: string, table: RemoteTable, id: string) => `${user}|${table}|${id}`;

  write(user: string, table: RemoteTable, r: PushRow) {
    const k = this.key(user, table, r.id);
    const old = this.rows.get(k);
    if (old && Date.parse(r.modified_at) < Date.parse(old.modified_at)) return; // older edit: ignored
    this.clock += 10;
    this.rows.set(k, { ...r, photo_path: r.photo_path ?? null, user, server_updated_at: new Date(this.clock).toISOString() });
  }
  all(user: string, table: RemoteTable) {
    return [...this.rows.entries()].filter(([k]) => k.startsWith(`${user}|${table}|`)).map(([, v]) => v);
  }
  get(user: string, table: RemoteTable, id: string) {
    return this.rows.get(this.key(user, table, id));
  }
  remote(user: string): RemoteSync {
    return {
      pull: async (table, since) =>
        this.all(user, table)
          .filter((r) => !since || Date.parse(r.server_updated_at) >= Date.parse(since))
          .sort((a, b) => Date.parse(a.server_updated_at) - Date.parse(b.server_updated_at)),
      push: async (table, rows) => rows.forEach((r) => this.write(user, table, r)),
      uploadPhoto: async (path, blob) => void this.photos.set(path, blob),
      removePhoto: async (path) => void this.photos.delete(path),
      downloadPhoto: async (path) => this.photos.get(path) ?? null,
    };
  }
}

// ---------------------------------------------------------------- tests

type Db = typeof import('../src/data/db');
let D: Db;
let local: typeof import('../src/sync/local').browserLocalSync;
const USER = 'user-a';
const server = new FakeServer();
const photo = (s: string) => new Blob([s], { type: 'image/jpeg' });
const blobText = (b: Blob | undefined | null) => (b ? b.text() : Promise.resolve(null));
const item = (name: string, rgb: number): ClothingItem => ({ ...newItem({ category: 'T_SHIRT' }), name, colors: [{ argb: (0xff000000 | rgb) >>> 0, proportion: 1 }] });
const sync = () => runSync(local, server.remote(USER), USER);
const later = (ms = 60_000) => new Date(Date.now() + ms).toISOString();

describe('sync', () => {
  beforeAll(async () => {
    // A browser that used the app before sync existed: version 2 database with one item and one wear entry.
    const old = await openDB('wardrobe-match', 2, {
      upgrade(d) {
        d.createObjectStore('items', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('images', { keyPath: 'id' });
        d.createObjectStore('outfits', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('wears', { keyPath: 'id', autoIncrement: true }).createIndex('date', 'date');
      },
    });
    await old.put('images', { id: 'img-old', blob: photo('old photo') });
    const { id: _x, ...rest } = { ...item('old navy tee', 0x1f2a44), imageId: 'img-old' };
    void _x;
    const oldId = (await old.add('items', rest as never)) as number;
    await old.add('wears', { date: '2026-11-30', itemIds: [oldId], createdAt: 1 } as never);
    old.close();
    D = await import('../src/data/db');
    local = (await import('../src/sync/local')).browserLocalSync;
  });

  it('upgrades a version 2 database: every record gets a sync id, nothing pending yet', async () => {
    const [it] = await D.allItems();
    expect(it.uid).toMatch(/^[0-9a-f-]{36}$/);
    expect(it.modifiedAt).toBeGreaterThan(0);
    expect((await D.allWears())[0].uid).toBeTruthy();
    expect(await local.pending()).toEqual([]);
  });

  it('first sign-in pushes everything, photos and profile included', async () => {
    D.saveProfile({ ...D.loadProfile(), favoriteColors: [0xff1f2a44], undertone: 'WARM' });
    const r = await sync();
    expect(r.firstSync).toBe(true);
    const [it] = await D.allItems();
    const row = server.get(USER, 'items', it.uid!)!;
    expect((row.data as ItemData).name).toBe('old navy tee');
    expect((row.data as ItemData).colors[0].color).toBe('#1F2A44');
    expect(row.photo_path).toBe(photoPath(USER, it.uid!));
    expect(await blobText(server.photos.get(row.photo_path!))).toBe('old photo');
    expect(server.all(USER, 'wears')).toHaveLength(1);
    expect((server.all(USER, 'wears')[0].data as OutfitData).items).toEqual([it.uid]);
    expect(server.all(USER, 'profiles')[0].data).toMatchObject({ undertone: 'WARM', favoriteColors: ['#1F2A44'] });
    expect(await local.pending()).toEqual([]);
    expect(D.profileSyncState().dirty).toBe(false);
  });

  it('pushes local adds, edits, saved outfits and deletions', async () => {
    const id = await D.addItem(item('white shirt', 0xf4f4f0), photo('shirt'));
    const shirt = (await D.getItem(id))!;
    await D.updateItem({ ...shirt, favorite: true });
    const [oldTee] = (await D.allItems()).filter((i) => i.name === 'old navy tee');
    await D.toggleSavedOutfit([id, oldTee.id]);
    await sync();
    expect((server.get(USER, 'items', shirt.uid!)!.data as ItemData).favorite).toBe(true);
    expect(await blobText(server.photos.get(photoPath(USER, shirt.uid!)))).toBe('shirt');
    const outfit = server.all(USER, 'outfits')[0];
    expect(new Set((outfit.data as OutfitData).items)).toEqual(new Set([shirt.uid, oldTee.uid]));

    await D.deleteItem(id);
    await sync();
    expect(server.get(USER, 'items', shirt.uid!)!.deleted).toBe(true);
    expect(server.photos.has(photoPath(USER, shirt.uid!))).toBe(false);
    // The saved outfit lost its shirt (one garment left), synced as an edit.
    expect((server.get(USER, 'outfits', outfit.id)!.data as OutfitData).items).toEqual([oldTee.uid]);
  });

  it('pulls changes made on another device: new item with photo, outfit by uid, profile', async () => {
    const other = server.remote(USER);
    const uid = crypto.randomUUID();
    const [tee] = await D.allItems();
    await other.uploadPhoto(photoPath(USER, uid), photo('chinos photo'));
    await other.push('items', [{ id: uid, data: encodeItem({ ...item('tan chinos', 0xc19a6b), category: 'CHINOS' }), deleted: false, modified_at: later(), photo_path: photoPath(USER, uid) }]);
    await other.push('outfits', [{ id: crypto.randomUUID(), data: { v: 1, name: 'Friday', items: [uid, tee.uid], createdAt: 5 }, deleted: false, modified_at: later() }]);
    await other.push('profiles', [{ id: USER, data: { v: 1, skinTone: '#C68E6A', undertone: 'COOL', favoriteColors: [], avoidColors: ['#FF00FF'], temperatureUnit: 'FAHRENHEIT', location: null, onboardingComplete: true }, deleted: false, modified_at: later() }]);
    await sync();
    const chinos = (await D.allItems()).find((i) => i.uid === uid)!;
    expect(chinos.name).toBe('tan chinos');
    expect(chinos.category).toBe('CHINOS');
    expect(await blobText(await D.getImage(chinos.imageId))).toBe('chinos photo');
    const friday = (await D.allSavedOutfits()).find((o) => o.name === 'Friday')!;
    expect(new Set(friday.itemIds)).toEqual(new Set([chinos.id, tee.id]));
    const p = D.loadProfile();
    expect(p.undertone).toBe('COOL');
    expect(p.skinTone).toBe(fromHex('#C68E6A'));
    expect(p.temperatureUnit).toBe('FAHRENHEIT');
    expect(await local.pending()).toEqual([]); // pulling is not a local change
  });

  it('a deletion on another device removes the item here, with its photo and outfit references', async () => {
    const chinos = (await D.allItems()).find((i) => i.name === 'tan chinos')!;
    await server.remote(USER).push('items', [{ id: chinos.uid!, data: null, deleted: true, modified_at: later(120_000), photo_path: null }]);
    await sync();
    expect(await D.getItem(chinos.id)).toBeUndefined();
    expect(await D.getImage(chinos.imageId)).toBeUndefined();
    expect((await D.allSavedOutfits()).every((o) => !o.itemIds.includes(chinos.id))).toBe(true);
  });

  it('newest edit wins in both directions', async () => {
    const [tee] = (await D.allItems()).filter((i) => i.name === 'old navy tee');
    // Local edit, then an OLDER edit from another device arrives: local is kept and pushed.
    await D.updateItem({ ...tee, name: 'navy tee (edited here)' });
    await server.remote(USER).push('items', [{ id: tee.uid!, data: encodeItem({ ...tee, name: 'older remote edit' }), deleted: false, modified_at: new Date(Date.now() - 3_600_000).toISOString(), photo_path: photoPath(USER, tee.uid!) }]);
    await sync();
    expect((await D.getItem(tee.id))!.name).toBe('navy tee (edited here)');
    expect((server.get(USER, 'items', tee.uid!)!.data as ItemData).name).toBe('navy tee (edited here)');

    // A local edit, then a NEWER edit from another device: the remote one wins.
    await D.updateItem({ ...(await D.getItem(tee.id))!, name: 'local, older' });
    await server.remote(USER).push('items', [{ id: tee.uid!, data: encodeItem({ ...tee, name: 'remote, newer' }), deleted: false, modified_at: later(600_000), photo_path: photoPath(USER, tee.uid!) }]);
    await sync();
    expect((await D.getItem(tee.id))!.name).toBe('remote, newer');
    expect((server.get(USER, 'items', tee.uid!)!.data as ItemData).name).toBe('remote, newer');
    expect(await local.pending()).toEqual([]);
  });

  it('importing a backup replaces the account copy too', async () => {
    // The tests above wrote "remote" edits up to 10 minutes ahead; the import happens an hour later.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 3_600_000);
    const before = (await D.allItems()).map((i) => i.uid!);
    const backup = {
      format: 'wardrobe-match-backup', version: 2, exportedAt: '', profile: D.loadProfile(),
      items: [{ ...item('imported scarf', 0x8b0000), category: 'SCARF', id: 1, imageId: 'img-x' }],
      images: { 'img-x': 'data:image/jpeg;base64,' + btoa('scarf') }, outfits: [], wears: [],
    };
    const { importBackup } = await import('../src/data/backup');
    await importBackup(new Blob([JSON.stringify(backup)]));
    await sync();
    for (const uid of before) expect(server.get(USER, 'items', uid)!.deleted).toBe(true);
    const live = server.all(USER, 'items').filter((r) => !r.deleted);
    expect(live.map((r) => (r.data as ItemData).name)).toEqual(['imported scarf']);
    expect(await blobText(server.photos.get(live[0].photo_path!))).toBe('scarf');
  });

  it('signing in to a different account merges this device into it', async () => {
    const r = await runSync(local, server.remote('user-b'), 'user-b');
    expect(r.firstSync).toBe(true);
    expect(server.all('user-b', 'items').map((x) => (x.data as ItemData).name)).toEqual(['imported scarf']);
  });

  it('a device whose clock runs behind still wins with a later edit (server clock offset)', async () => {
    const { clockOffset, setClockOffset } = await import('../src/data/clock');
    const truth = Date.now();
    const [scarf] = await D.allItems();
    // Another device, with a correct clock, edits the scarf now.
    await server.remote('user-b').push('items', [{ id: scarf.uid!, data: encodeItem({ ...scarf, name: 'renamed elsewhere' }), deleted: false, modified_at: new Date(truth).toISOString(), photo_path: photoPath('user-b', scarf.uid!) }]);
    // This device's clock is two minutes behind; the server reports the true time.
    vi.setSystemTime(truth - 120_000 + 1_000);
    const remote: RemoteSync = { ...server.remote('user-b'), serverTime: async () => Date.now() + 120_000 };
    await runSync(local, remote, 'user-b');
    expect(Math.abs(clockOffset() - 120_000)).toBeLessThan(1_000);
    expect((await D.getItem(scarf.id))!.name).toBe('renamed elsewhere');
    // A later edit here must beat the other device's, although this clock still reads earlier.
    await D.updateItem({ ...(await D.getItem(scarf.id))!, name: 'renamed here, later' });
    await runSync(local, remote, 'user-b');
    expect((server.get('user-b', 'items', scarf.uid!)!.data as ItemData).name).toBe('renamed here, later');
    setClockOffset(0);
  });

  it('a server without server_time() keeps syncing', async () => {
    const remote: RemoteSync = { ...server.remote('user-b'), serverTime: async () => { throw new Error('function public.server_time() does not exist'); } };
    await expect(runSync(local, remote, 'user-b')).resolves.toBeTruthy();
  });
});

afterAll(() => vi.useRealTimers());

describe('sync format', () => {
  it('round-trips colours between signed and unsigned ARGB', () => {
    expect(toHex(0xff1f2a44)).toBe('#1F2A44');
    expect(toHex(-14734780)).toBe('#1F2A44'); // Kotlin Int for 0xFF1F2A44
    expect(fromHex('#1f2a44')).toBe(0xff1f2a44);
  });
  it('shares the wire format with Android (same JSON as SyncEngineTest.kt)', () => {
    const shared =
      '{"v":1,"name":"Navy tee","category":"T_SHIRT","colors":[{"color":"#1F2A44","proportion":0.75}],' +
      '"warmth":1,"formality":"CASUAL","pattern":"STRIPED","waterResistant":false,"seasons":["SUMMER"],"favorite":true,"createdAt":1765800000000}';
    const it0: ClothingItem = {
      ...newItem({ category: 'T_SHIRT' }), name: 'Navy tee', colors: [{ argb: 0xff1f2a44, proportion: 0.75 }], warmth: 1,
      formality: 'CASUAL', pattern: 'STRIPED', waterResistant: false, seasons: ['SUMMER'], favorite: true, createdAt: 1765800000000,
    };
    expect(encodeItem(it0)).toEqual(JSON.parse(shared));
  });
  it('rejects items it cannot use', () => {
    const base = { id: 1, imageId: 'x', uid: 'u', modifiedAt: 1 };
    expect(decodeItem({ ...encodeItem(item('a', 0)), category: 'JETPACK' as never }, base)).toBeNull();
    expect(decodeItem({ ...encodeItem(item('a', 0)), warmth: 9 }, base)!.warmth).toBe(5);
  });
});

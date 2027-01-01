// Accounts and sync: the sync engine with the real IndexedDB adapter (fake-indexeddb) against an in-memory
// server that applies the same rules as supabase/migrations (newest edit wins, server_updated_at stamps).
// The SQL itself (row level security, the trigger) is tested by scripts/test-supabase.sh.
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteRow, RemoteSync, RemoteTable, PushRow } from '../src/sync/engine';
import { MAX_UPLOAD, fitForUpload, supabaseRemote } from '../src/sync/remote';
import { localDay } from '../src/ui/wear';
import { photoPath, runSync, shopPath } from '../src/sync/engine';
import { decodeItem, decodeProfile, encodeItem, encodeProfile, fromHex, toHex, type ItemData, type OutfitData } from '../src/sync/format';
import { emptyProfile, newItem, UNSCORED, type ClothingItem } from '../src/engine/model';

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

  it('an edit here that beats a deletion elsewhere sends the photo again', async () => {
    const [scarf] = await D.allItems();
    const path = photoPath('user-b', scarf.uid!);
    const deletedAt = scarf.modifiedAt! + 1_000;
    await server.remote('user-b').push('items', [{ id: scarf.uid!, data: null, deleted: true, modified_at: new Date(deletedAt).toISOString(), photo_path: null }]);
    await server.remote('user-b').removePhoto(path);
    vi.setSystemTime(deletedAt + 1_000);
    await D.updateItem({ ...scarf, name: 'kept scarf' });
    await runSync(local, server.remote('user-b'), 'user-b');
    expect(server.get('user-b', 'items', scarf.uid!)).toMatchObject({ deleted: false, photo_path: path });
    expect(await blobText(server.photos.get(path))).toBe('scarf');
  });

  it('an edit after the clock was corrected backwards is not lost', async () => {
    const { setClockOffset } = await import('../src/data/clock');
    const [scarf] = await D.allItems();
    setClockOffset(-300_000); // this clock turned out to run five minutes ahead
    await D.updateItem({ ...scarf, name: 'edited after the correction' });
    await runSync(local, server.remote('user-b'), 'user-b');
    await runSync(local, server.remote('user-b'), 'user-b');
    expect((server.get('user-b', 'items', scarf.uid!)!.data as ItemData).name).toBe('edited after the correction');
    expect((await D.getItem(scarf.id))!.name).toBe('edited after the correction');
    setClockOffset(0);
  });

  it('a first sync lowers edit times that are in the future', async () => {
    const [scarf] = await D.allItems();
    vi.setSystemTime(scarf.modifiedAt! - 3_600_000);
    await runSync(local, server.remote('user-c'), 'user-c');
    expect((await D.getItem(scarf.id))!.modifiedAt).toBe(Date.now());
    expect(Date.parse(server.get('user-c', 'items', scarf.uid!)!.modified_at)).toBe(Date.now());
    vi.setSystemTime(scarf.modifiedAt! + 60_000);
  });

  it('an item deleted by a sync is not brought back by a form that was still open', async () => {
    const id = await D.addItem(item('short-lived', 0x112233), photo('x'));
    const open = (await D.getItem(id))!;
    await D.deleteItem(id);
    await D.updateItem({ ...open, name: 'saved too late' });
    expect(await D.getItem(id)).toBeUndefined();
    expect((await local.pending()).find((p) => p.uid === open.uid)!.deleted).toBe(true);
  });

  it('a backup import keeps unpushed deletions, and changes nothing if it fails', async () => {
    const { exportBackup, importBackup } = await import('../src/data/backup');
    vi.stubGlobal('FileReader', class {
      result = ''; onload?: () => void;
      readAsDataURL(b: Blob) { void b.arrayBuffer().then((a) => { this.result = `data:image/jpeg;base64,${Buffer.from(a).toString('base64')}`; this.onload!(); }); }
    });
    const deleted = (await local.pending()).find((p) => p.deleted)!;
    const names = (await D.allItems()).map((i) => i.name);
    const data = JSON.parse(await (await exportBackup()).text());
    const file = (d: unknown) => new Blob([JSON.stringify(d)]);

    await expect(importBackup(file({ ...data, items: [{ ...data.items[0], category: 'JETPACK' }] }))).rejects.toThrow(/Nothing was changed/);
    await expect(importBackup(file({ ...data, items: [data.items[0], { ...data.items[0], id: null }] }))).rejects.toThrow();
    expect((await D.allItems()).map((i) => i.name)).toEqual(names);

    await importBackup(file(data));
    expect((await D.allItems()).map((i) => i.name)).toEqual(names);
    expect(await blobText(await D.getImage((await D.allItems())[0].imageId))).toBe('scarf');
    expect((await local.pending()).find((p) => p.uid === deleted.uid)?.deleted).toBe(true);
    vi.unstubAllGlobals();
  });

  it('a row changed while a long pull is running does not make it skip another', async () => {
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n).toISOString();
    const rows = Array.from({ length: 1100 }, (_, i) => ({ id: `r${i}`, server_updated_at: at(i) }));
    let calls = 0;
    const query = () => {
      let since = '';
      let range = [0, Infinity];
      const q = {
        select: () => q, order: () => q,
        gte: (_: string, v: string) => ((since = v), q),
        limit: (n: number) => ((range = [0, n]), q),
        range: (a: number, b: number) => ((range = [a, b + 1]), q),
        then: (done: (r: object) => void) => {
          const data = rows.filter((r) => r.server_updated_at >= since).sort((a, b) => (a.server_updated_at < b.server_updated_at ? -1 : 1)).slice(...range).map((r) => ({ ...r }));
          if (++calls === 1) rows[3].server_updated_at = at(5000); // another device edits a row already pulled
          done({ data, error: null });
        },
      };
      return q;
    };
    const got = await supabaseRemote({ from: query } as never, 'u').pull('items', null);
    expect(got.length).toBe(1100);
    expect(new Set(got.map((r) => r.id)).size).toBe(1100);
    expect(got.at(-1)).toMatchObject({ id: 'r3', server_updated_at: at(5000) });
  });

  it('a photo that cannot be downloaded right now fails the sync; a missing one does not', async () => {
    const sb = (error: object) => ({ storage: { from: () => ({ download: async () => ({ data: null, error }) }) } }) as never;
    await expect(supabaseRemote(sb({ message: 'Object not found', status: 400 }), 'u').downloadPhoto('p')).resolves.toBeNull();
    await expect(supabaseRemote(sb({ message: 'Failed to fetch' }), 'u').downloadPhoto('p')).rejects.toThrow('Failed to fetch');
  });
});

afterAll(() => vi.useRealTimers());

describe('sync format', () => {
  describe('many photos', () => {
    const COUNT = 50;
    let user = '';
    let active = 0;
    let most = 0;
    /** A photo transfer that takes a moment, counting how many run at once. */
    const transfer = async <T>(fn: () => Promise<T>, ms = 5) => {
      most = Math.max(most, ++active);
      try {
        await new Promise((r) => setTimeout(r, ms));
        return await fn();
      } finally {
        active--;
      }
    };
    beforeEach(async () => {
      user = crypto.randomUUID();
      active = most = 0;
      await D.clearAll();
      local.setState({ userId: null, cursors: {} });
    });
    const fillServer = async () => {
      for (let i = 0; i < COUNT; i++) {
        const id = crypto.randomUUID();
        server.photos.set(photoPath(user, id), photo(`photo ${i}`));
        await server.remote(user).push('items', [{ id, data: encodeItem(item(`tee ${i}`, i)), deleted: false, modified_at: new Date().toISOString(), photo_path: photoPath(user, id) }]);
      }
    };
    const expectAllHere = async () => {
      const items = await D.allItems();
      expect(items).toHaveLength(COUNT);
      for (const it of items) expect(await blobText(await D.getImage(it.imageId))).toBe(it.name!.replace('tee', 'photo'));
    };

    it('downloads several at once, each to its own item', async () => {
      await fillServer();
      const r = server.remote(user);
      await runSync(local, { ...r, downloadPhoto: (p) => transfer(() => r.downloadPhoto(p)) }, user);
      expect(most).toBeGreaterThan(1);
      expect(most).toBeLessThanOrEqual(6);
      await expectAllHere();
    });

    it('keeps what arrived when the connection drops, and continues from there', async () => {
      await fillServer();
      const r = server.remote(user);
      let n = 0;
      const drops = { ...r, downloadPhoto: async (p: string) => { if (++n > 30) throw new Error('offline'); return r.downloadPhoto(p); } };
      await expect(runSync(local, drops, user)).rejects.toThrow('offline');
      const kept = (await D.allItems()).length;
      expect(kept).toBeGreaterThan(0);
      let again = 0;
      await runSync(local, { ...r, downloadPhoto: async (p) => (again++, r.downloadPhoto(p)) }, user);
      expect(again).toBe(COUNT - kept);
      await expectAllHere();
    });

    it('uploads several at once, each to its own item', async () => {
      for (let i = 0; i < COUNT; i++) await D.addItem(item(`tee ${i}`, i), photo(`photo ${i}`));
      const r = server.remote(user);
      await runSync(local, { ...r, uploadPhoto: (p, b) => transfer(() => r.uploadPhoto(p, b)) }, user);
      expect(most).toBeGreaterThan(1);
      expect(most).toBeLessThanOrEqual(6);
      const rows = server.all(user, 'items');
      expect(rows).toHaveLength(COUNT);
      for (const row of rows) expect(await blobText(server.photos.get(row.photo_path!))).toBe((row.data as ItemData).name!.replace('tee', 'photo'));
      expect(await local.pending()).toEqual([]);
    });

    it('has no transfer still running once a failed sync ends', async () => {
      for (let i = 0; i < COUNT; i++) await D.addItem(item(`tee ${i}`, i), photo(`photo ${i}`));
      const r = server.remote(user);
      let n = 0;
      const fails = { ...r, uploadPhoto: (p: string, b: Blob) => (++n === 3 ? transfer(() => Promise.reject(new Error('offline')), 1) : transfer(() => r.uploadPhoto(p, b), 20)) };
      await expect(runSync(local, fails, user)).rejects.toThrow('offline');
      expect(active).toBe(0);
    });
  });

  it('"in the wash" syncs both ways, and an edit on Android does not bring the item back', async () => {
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const id = await D.addItem(item('shirt', 0x222222), photo('p'));
    await D.setAway([id], true);
    await runSync(local, server.remote(user), user);
    const { uid } = (await D.getItem(id))!;
    expect(server.get(user, 'items', uid!)!.data).toMatchObject({ away: true });
    const elsewhere = (data: object, ms: number) => server.remote(user).push('items', [{ id: uid!, data, deleted: false, modified_at: later(ms), photo_path: photoPath(user, uid!) }]);
    const { away: _away, ...android } = encodeItem((await D.getItem(id))!);
    void _away;
    await elsewhere({ ...android, name: 'renamed' }, 60_000);
    await runSync(local, server.remote(user), user);
    expect(await D.getItem(id)).toMatchObject({ name: 'renamed', away: true });
    await elsewhere({ ...android, away: false }, 120_000);
    await runSync(local, server.remote(user), user);
    expect((await D.getItem(id))!.away).toBe(false);
  });

  it('what is put away syncs both ways, and a device that does not know of it leaves it there', async () => {
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const id = await D.addItem(item('ski jacket', 0x222222), photo('p'));
    await D.setStored([id], true);
    await runSync(local, server.remote(user), user);
    const { uid } = (await D.getItem(id))!;
    expect(server.get(user, 'items', uid!)!.data).toMatchObject({ stored: true });
    const elsewhere = (data: object, ms: number) => server.remote(user).push('items', [{ id: uid!, data, deleted: false, modified_at: later(ms), photo_path: photoPath(user, uid!) }]);
    const { stored: _stored, ...older } = encodeItem((await D.getItem(id))!);
    void _stored;
    await elsewhere({ ...older, name: 'renamed' }, 60_000);
    await runSync(local, server.remote(user), user);
    expect(await D.getItem(id)).toMatchObject({ name: 'renamed', stored: true });
    await elsewhere({ ...older, stored: false }, 120_000);
    await runSync(local, server.remote(user), user);
    expect((await D.getItem(id))!.stored).toBe(false);
  });

  it('the price syncs both ways, and a device that does not know prices does not lose it', async () => {
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const id = await D.addItem(item('coat', 0x222222), photo('p'));
    await D.setPrice(id, 120);
    await runSync(local, server.remote(user), user);
    const { uid } = (await D.getItem(id))!;
    expect(server.get(user, 'items', uid!)!.data).toMatchObject({ price: 120 });
    const elsewhere = (data: object, ms: number) => server.remote(user).push('items', [{ id: uid!, data, deleted: false, modified_at: later(ms), photo_path: photoPath(user, uid!) }]);
    const { price: _price, ...older } = encodeItem((await D.getItem(id))!);
    void _price;
    await elsewhere({ ...older, name: 'renamed' }, 60_000);
    await runSync(local, server.remote(user), user);
    expect(await D.getItem(id)).toMatchObject({ name: 'renamed', price: 120 });
    await elsewhere({ ...older, price: 0 }, 120_000); // taken out on another device
    await runSync(local, server.remote(user), user);
    expect((await D.getItem(id))!.price).toBe(0);
  });

  it("what the user chose for the week reaches the other devices, the app's own suggestions do not", async () => {
    const W = await import('../src/data/week');
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const ids = [await D.addItem(item('tee', 0x111111), photo('1')), await D.addItem(item('jeans', 0x222222), photo('2'))];
    const uids = await Promise.all(ids.map(async (id) => (await D.getItem(id))!.uid!));
    await runSync(local, server.remote(user), user);
    const today = '2027-01-04'; // a Monday
    const week = () => (server.all(user, 'profiles')[0].data as { week: unknown }).week;

    // The app's own plan is not worth a sync; a choice is.
    W.saveWeek({ days: { '2027-01-05': { itemIds: ids, skipped: [] } }, occasions: {} }, today);
    expect(D.profileSyncState().dirty).toBe(false);
    W.saveWeek({ days: { ...W.loadWeek().days, '2027-01-06': { itemIds: ids, skipped: [], mine: true } }, occasions: { 5: 'FORMAL' } }, today);
    expect(D.profileSyncState().dirty).toBe(true);
    await runSync(local, server.remote(user), user);
    expect(week()).toEqual({ days: { '2027-01-06': uids }, occasions: { 5: 'FORMAL' }, names: {} });

    const elsewhere = (data: object, ms: number) => server.remote(user).push('profiles', [{ id: user, data, deleted: false, modified_at: later(ms) }]);
    const base = encodeProfile(D.loadProfile());
    // A device that does not know the week leaves it alone.
    await elsewhere({ ...base, undertone: 'COOL' }, 60_000);
    await runSync(local, server.remote(user), user);
    expect(D.loadProfile().undertone).toBe('COOL');
    expect(W.loadWeek().days['2027-01-06']).toMatchObject({ itemIds: ids, mine: true });
    // Another choice, another occasion on Tuesdays, and the old choice taken back; a day with an unknown piece is left out.
    await elsewhere({ ...base, week: { days: { '2027-01-07': [uids[1]], '2027-01-08': ['nobody'], nonsense: uids }, occasions: { 2: 'CASUAL', 5: 'FORMAL', 3: 'PYJAMAS' } } }, 120_000);
    await runSync(local, server.remote(user), user);
    expect(W.loadWeek()).toEqual({ days: { '2027-01-07': { itemIds: [ids[1]], skipped: [], mine: true } }, occasions: { 2: 'CASUAL', 5: 'FORMAL' }, names: {} });
    expect(D.profileSyncState().dirty).toBe(false);
  });

  it('a planned trip reaches the other devices, and the newest change of it wins whatever else is in the profile', async () => {
    const T = await import('../src/data/trip');
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const ids = [await D.addItem(item('tee', 0x111111), photo('1')), await D.addItem({ ...item('jeans', 0x222222), category: 'JEANS' }, photo('2'))];
    const uids = await Promise.all(ids.map(async (id) => (await D.getItem(id))!.uid!));
    await runSync(local, server.remote(user), user);
    const today = localDay();
    const weather = { temperatureC: 20, feelsLikeC: 20, precipitationProbability: 0, isRaining: false, windKph: 5, condition: 'CLEAR' as const, locationName: 'Rome', fetchedAt: 1, isManualOverride: false, dailyMinC: 15, dailyMaxC: 24 };
    const place = { name: 'Rome', latitude: 41.9, longitude: 12.5 };
    const day = { date: today, weather, itemIds: ids, score: { ...UNSCORED, total: 80 } };
    T.saveTrip({ place, style: 'LIGHT', occasion: null, packed: [ids[0]], days: [day] });
    await runSync(local, server.remote(user), user);
    const sent = () => (server.all(user, 'profiles')[0].data as { trip: { at: number; days: { items: string[] }[]; packed: string[] } }).trip;
    expect(sent()).toMatchObject({ place, packed: [uids[0]], days: [{ date: today, items: uids, score: { total: 80 } }] });

    const elsewhere = (data: object, ms: number) => server.remote(user).push('profiles', [{ id: user, data, deleted: false, modified_at: later(ms) }]);
    const base = encodeProfile(D.loadProfile());
    // Saved by a device that does not know trips: it stays here, and goes back to the account.
    await elsewhere({ ...base, undertone: 'COOL' }, 60_000);
    await runSync(local, server.remote(user), user);
    await runSync(local, server.remote(user), user);
    expect(D.loadProfile().undertone).toBe('COOL');
    expect(sent().packed).toEqual([uids[0]]);
    // Ticked off elsewhere, where there is also a piece that is not here (any more).
    const theirs = { ...sent(), at: sent().at + 1000, packed: uids, days: [{ ...day, items: [...uids, 'nobody'] }] };
    await elsewhere({ ...base, trip: theirs }, 120_000);
    await runSync(local, server.remote(user), user);
    expect(T.loadTrip(today)).toMatchObject({ packed: ids, place });
    expect(T.restoreTrip(T.loadTrip(today)!, await D.allItems()).days[0].outfit).toMatchObject({ score: { total: 0 } });
    // An older state of it does not come back, nor does nonsense.
    await elsewhere({ ...base, trip: { ...theirs, at: 5, packed: [] } }, 180_000);
    await runSync(local, server.remote(user), user);
    expect(T.loadTrip(today)!.packed).toEqual(ids);
    await elsewhere({ ...base, trip: { ...theirs, at: theirs.at + 9e6, place: { name: 7 } } }, 240_000);
    await runSync(local, server.remote(user), user);
    expect(T.loadTrip(today)!.place.name).toBe('Rome');
    // Removed elsewhere.
    await elsewhere({ ...base, trip: { at: Date.now() + 9e7, until: today } }, 300_000);
    await runSync(local, server.remote(user), user);
    expect(T.loadTrip(today)).toBeNull();
    await runSync(local, server.remote(user), user);
    expect(D.profileSyncState().dirty).toBe(false);
  });

  it('the note syncs both ways, and a device that does not know notes does not lose it', async () => {
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const id = await D.addItem(item('coat', 0x222222), photo('n'));
    await D.setNote(id, 'Arket, size 50');
    await runSync(local, server.remote(user), user);
    const { uid } = (await D.getItem(id))!;
    expect(server.get(user, 'items', uid!)!.data).toMatchObject({ note: 'Arket, size 50' });
    const elsewhere = (data: object, ms: number) => server.remote(user).push('items', [{ id: uid!, data, deleted: false, modified_at: later(ms), photo_path: photoPath(user, uid!) }]);
    const { note: _note, ...older } = encodeItem((await D.getItem(id))!);
    void _note;
    await elsewhere({ ...older, name: 'renamed' }, 60_000);
    await runSync(local, server.remote(user), user);
    expect(await D.getItem(id)).toMatchObject({ name: 'renamed', note: 'Arket, size 50' });
    await elsewhere({ ...older, note: '' }, 120_000); // taken out on another device
    await runSync(local, server.remote(user), user);
    expect((await D.getItem(id))!.note).toBe('');
  });

  it('a kind within a category syncs, and a device that does not know it does not lose it', async () => {
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const id = await D.addItem({ ...item('joggers', 0x222222), category: 'TROUSERS', kind: 'JOGGERS' }, photo('k'));
    await runSync(local, server.remote(user), user);
    const { uid } = (await D.getItem(id))!;
    expect(server.get(user, 'items', uid!)!.data).toMatchObject({ category: 'TROUSERS', kind: 'JOGGERS' });
    const elsewhere = (data: object, ms: number) => server.remote(user).push('items', [{ id: uid!, data, deleted: false, modified_at: later(ms), photo_path: photoPath(user, uid!) }]);
    const { kind: _kind, ...older } = encodeItem((await D.getItem(id))!);
    void _kind;
    await elsewhere({ ...older, name: 'renamed' }, 60_000);
    await runSync(local, server.remote(user), user);
    expect(await D.getItem(id)).toMatchObject({ name: 'renamed', kind: 'JOGGERS' });
    await elsewhere({ ...older, kind: '' }, 120_000); // plain trousers after all
    await runSync(local, server.remote(user), user);
    expect((await D.getItem(id))!.kind).toBe('');
  });

  it('the wish list syncs, also when a piece was bought, and a device that does not know it does not lose it', async () => {
    const user = crypto.randomUUID();
    await D.clearAll();
    local.setState({ userId: null, cursors: {} });
    const id = await D.addItem({ ...item('coat', 0x222222), wanted: true }, photo('w'));
    await runSync(local, server.remote(user), user);
    const { uid } = (await D.getItem(id))!;
    expect(server.get(user, 'items', uid!)!.data).toMatchObject({ wanted: true });
    const { wanted: _wanted, ...older } = encodeItem((await D.getItem(id))!);
    void _wanted;
    const elsewhere = (data: object, ms: number) => server.remote(user).push('items', [{ id: uid!, data, deleted: false, modified_at: later(ms), photo_path: photoPath(user, uid!) }]);
    await elsewhere({ ...older, name: 'renamed' }, 60_000);
    await runSync(local, server.remote(user), user);
    expect(await D.getItem(id)).toMatchObject({ name: 'renamed', wanted: true });
    await elsewhere({ ...older, wanted: false }, 120_000); // bought
    await runSync(local, server.remote(user), user);
    expect((await D.getItem(id))!.wanted).toBe(false);
  });

  describe('shop-style pictures', () => {
    const user = crypto.randomUUID();
    const cut = async (id: number) => { const b = await D.getImage(D.cutoutId((await D.getItem(id))!.imageId)); return b && blobText(b); };
    const newDevice = async () => {
      await D.clearAll();
      local.setState({ userId: user, cursors: {} });
      await runSync(local, server.remote(user), user);
      return (await D.allItems())[0];
    };
    const elsewhere = (it: ClothingItem, change: object, ms: number) => server.remote(user).push('items', [{ id: it.uid!, data: { ...encodeItem(it), ...change }, deleted: false, modified_at: later(ms), photo_path: photoPath(user, it.uid!) }]);

    it('reach a new device, so that they are not drawn twice', async () => {
      await D.clearAll();
      local.setState({ userId: null, cursors: {} });
      const id = await D.addItem(item('jumper', 0x335544), photo('as taken'));
      await D.setCutout((await D.getItem(id))!.imageId, photo('drawn'));
      await D.setShopAt((await D.getItem(id))!.imageId, 'made');
      await runSync(local, server.remote(user), user);
      const there = await newDevice();
      expect(there.shopAt).toBeGreaterThan(0);
      expect(await blobText(await D.getImage(there.imageId))).toBe('as taken');
      expect(await cut(there.id)).toBe('drawn');
    });

    it('go everywhere when the user goes back to the photo, which is then cut out again there', async () => {
      const told: number[] = [];
      (await import('../src/sync/local')).whenPhotosArrive((items) => told.push(...items.map((i) => i.id)));
      const [it] = await D.allItems();
      await elsewhere(it, { shopAt: -1 }, 60_000);
      await runSync(local, server.remote(user), user);
      expect((await D.getItem(it.id))!.shopAt).toBe(-1);
      expect(await cut(it.id)).toBeUndefined();
      expect(await blobText(await D.getImage((await D.getItem(it.id))!.imageId))).toBe('as taken');
      expect(told).toEqual([it.id]);
    });

    it('arrive for a piece that is here already, and stay when a device that does not know them saves it', async () => {
      const [it] = await D.allItems();
      server.photos.set(shopPath(photoPath(user, it.uid!)), photo('drawn again'));
      await elsewhere(it, { shopAt: 99 }, 120_000);
      await runSync(local, server.remote(user), user);
      expect(await cut(it.id)).toBe('drawn again');
      const { shopAt: _shopAt, ...older } = encodeItem((await D.getItem(it.id))!);
      void _shopAt;
      await server.remote(user).push('items', [{ id: it.uid!, data: { ...older, name: 'renamed' }, deleted: false, modified_at: later(180_000), photo_path: photoPath(user, it.uid!) }]);
      await runSync(local, server.remote(user), user);
      expect(await D.getItem(it.id)).toMatchObject({ name: 'renamed', shopAt: 99 });
      expect(await cut(it.id)).toBe('drawn again');
    });

    it('that are missing on the server leave the piece as it was', async () => {
      const [it] = await D.allItems();
      server.photos.delete(shopPath(photoPath(user, it.uid!)));
      await elsewhere(it, { shopAt: 500 }, 240_000);
      await runSync(local, server.remote(user), user);
      expect(await D.getItem(it.id)).toMatchObject({ shopAt: 99 });
      expect(await cut(it.id)).toBe('drawn again');
    });

    it('go with the piece', async () => {
      const [it] = await D.allItems();
      server.photos.set(shopPath(photoPath(user, it.uid!)), photo('x'));
      await D.deleteItem(it.id);
      await runSync(local, server.remote(user), user);
      expect([...server.photos.keys()].filter((k) => k.includes(it.uid!))).toEqual([]);
    });
  });

  describe('changing the photo of an item', () => {
    it('keeps the item, drops the old photo and its cut-out, and uploads the new one', async () => {
      const user = crypto.randomUUID();
      await D.clearAll();
      local.setState({ userId: null, cursors: {} });
      const id = await D.addItem(item('coat', 0x111111), photo('blurry'));
      await runSync(local, server.remote(user), user);
      const before = (await D.getItem(id))!;
      await D.setCutout(before.imageId, photo('cut'));
      await D.replacePhoto(id, photo('sharp'));
      const after = (await D.getItem(id))!;
      expect(after).toMatchObject({ uid: before.uid, name: 'coat' });
      expect(await blobText(await D.getImage(after.imageId))).toBe('sharp');
      expect(await D.getImage(before.imageId)).toBeUndefined();
      expect((await D.allCutouts()).size).toBe(0);
      await runSync(local, server.remote(user), user);
      expect(await blobText(server.photos.get(photoPath(user, after.uid!)))).toBe('sharp');
    });

    it('reaches a device that already has the old photo, once', async () => {
      const user = crypto.randomUUID();
      await D.clearAll();
      local.setState({ userId: null, cursors: {} });
      const id = await D.addItem(item('coat', 0x111111), photo('old'));
      await runSync(local, server.remote(user), user);
      const mine = (await D.getItem(id))!;
      await D.setCutout(mine.imageId, photo('cut of the old one'));
      const path = photoPath(user, mine.uid!);
      const elsewhere = async (o: object, ms: number) => server.remote(user).push('items', [{ id: mine.uid!, data: { ...encodeItem(mine), ...o }, deleted: false, modified_at: later(ms), photo_path: path }]);
      let downloads = 0;
      const r = server.remote(user);
      const counted = { ...r, downloadPhoto: async (p: string) => (downloads++, r.downloadPhoto(p)) };
      server.photos.set(path, photo('new'));
      await elsewhere({ photoAt: Date.now() + 1000 }, 60_000);
      await runSync(local, counted, user);
      const now = (await D.getItem(id))!;
      expect(await blobText(await D.getImage(now.imageId))).toBe('new');
      expect(now.imageId).not.toBe(mine.imageId); // screens cache pictures by this id
      expect((await D.allCutouts()).size).toBe(0);
      // Android does not know photoAt: an edit made there comes without it and must change nothing here.
      await elsewhere({ name: 'edited on Android' }, 120_000);
      await runSync(local, counted, user);
      expect(downloads).toBe(1);
      expect(await D.getItem(id)).toMatchObject({ name: 'edited on Android', photoAt: now.photoAt, imageId: now.imageId });
    });
  });

  it('makes a photo that is too large for the server smaller, step by step', async () => {
    const sized = (n: number) => new Blob([new Uint8Array(n)], { type: 'image/jpeg' });
    const shrink = vi.fn(async (_p: Blob, edge: number) => sized(edge * 2000));
    const small = sized(1000);
    expect(await fitForUpload(small, shrink)).toBe(small);
    expect(shrink).not.toHaveBeenCalled();
    expect((await fitForUpload(sized(MAX_UPLOAD + 1), shrink)).size).toBeLessThanOrEqual(MAX_UPLOAD);
    // One that cannot be read is sent as it is: the server's answer is then the error to report.
    const odd = sized(MAX_UPLOAD + 1);
    expect(await fitForUpload(odd, async () => { throw new Error('not an image'); })).toBe(odd);
  });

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
  it('falls back on unknown values like Android', () => {
    const base = { id: 1, imageId: 'x', uid: 'u', modifiedAt: 1 };
    const odd = { ...encodeItem({ ...item('a', 0), category: 'TROUSERS' }), formality: 'GALA', pattern: 'PAISLEY', seasons: ['SUMMER', 'MONSOON'] };
    expect(decodeItem(odd as never, base)).toMatchObject({ formality: 'FORMAL', pattern: 'SOLID', seasons: ['SUMMER'] });
    const me = { ...emptyProfile(), temperatureUnit: 'FAHRENHEIT' as const };
    const p = decodeProfile({ ...encodeProfile(me), undertone: 'OLIVE', temperatureUnit: 'KELVIN' } as never, me);
    expect(p).toMatchObject({ undertone: null, temperatureUnit: 'FAHRENHEIT' });
  });
  it('rejects items it cannot use', () => {
    const base = { id: 1, imageId: 'x', uid: 'u', modifiedAt: 1 };
    expect(decodeItem({ ...encodeItem(item('a', 0)), category: 'JETPACK' as never }, base)).toBeNull();
    expect(decodeItem({ ...encodeItem(item('a', 0)), warmth: 9 }, base)!.warmth).toBe(5);
  });
});

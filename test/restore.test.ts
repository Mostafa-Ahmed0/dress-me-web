// After a restore the backgrounds go by themselves, as they do when an account brings the clothes.
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
const mem = vi.hoisted(() => new Map<string, string>());
vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }));
const cut = vi.hoisted(() => [] as string[]);
vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, cutOut: async (photo: Blob) => (cut.push(await photo.text()), new Blob(['cut'])) }));

const files = vi.hoisted(() => [] as File[]);
vi.mock('../src/ui/phone', async (original) => ({ ...(await original<object>()), saveFile: async (f: File) => void files.push(f) }));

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

import { exportBackup } from '../src/data/backup';
import { addItem, db, clearAll, cutoutId, getImage, getItem, setCutout } from '../src/data/db';
import { newItem } from '../src/engine/model';
import { keepPhotos, setByItself, showPhoto, withWayBack } from '../src/ui/clear';
import { restoreBackup } from '../src/ui/restore';
import { saveBackupFile } from '../src/ui/keep';
import { backToPhoto, keepTouchedUp, shopMark } from '../src/ui/shop';
import { photoUrl, refreshCutouts } from '../src/ui/store';

const add = async (name: string) => (await getItem(await addItem(newItem({ category: 'JEANS' }), new Blob([name]))))!;
beforeEach(async () => {
  await clearAll();
  mem.clear();
  cut.length = 0;
  await refreshCutouts();
});
it('takes the backgrounds away, but not where the user wants the photo', async () => {
  await add('jeans');
  const kept = await add('kept');
  const file = await exportBackup();
  await clearAll();
  keepPhotos([kept.imageId]);
  expect(await restoreBackup(file)).toBe('Backup restored: 2 items.');
  await vi.waitFor(() => expect(cut).toEqual(['jeans']));
  expect(JSON.parse(mem.get('wm.photosAsTheyAre')!)).toEqual([kept.imageId]);
});
it('also over a wardrobe whose backgrounds were gone already', async () => {
  const jeans = await add('jeans');
  const file = await exportBackup();
  await setCutout(jeans.imageId, new Blob(['cut']));
  await refreshCutouts();
  await restoreBackup(file);
  await vi.waitFor(() => expect(cut).toEqual(['jeans']));
});
it('leaves the photos to someone who wants none of it', async () => {
  await add('jeans');
  const file = await exportBackup();
  setByItself(false);
  expect(await restoreBackup(file)).toBe('Backup restored: 1 item.');
  await new Promise((r) => setTimeout(r, 20));
  expect(cut).toEqual([]);
});
it('brings back the picture that the user touched up, and shows it', async () => {
  const jeans = await add('jeans');
  await keepTouchedUp(jeans.imageId, new Blob(['by hand']));
  const file = await exportBackup();
  await setCutout(jeans.imageId, new Blob(['another']));
  await refreshCutouts();
  await photoUrl(cutoutId(jeans.imageId)); // on the screen at the moment
  await restoreBackup(file);
  await new Promise((r) => setTimeout(r, 20));
  expect(cut, 'nothing to take away').toEqual([]);
  expect(await (await fetch((await photoUrl(cutoutId(jeans.imageId)))!)).text()).toBe('by hand');
  expect(shopMark((await getItem(jeans.id))!), 'so no other is drawn over it').toBe('made');
  await clearAll(); // and on a new phone
  await restoreBackup(file);
  expect(await (await getImage(cutoutId(jeans.imageId)))!.text()).toBe('by hand');
});
it('a picture that was given up comes back with Undo', async () => {
  const jeans = await add('jeans');
  const id = jeans.imageId;
  await keepTouchedUp(id, new Blob(['by hand']));
  await refreshCutouts();
  const item = (await getItem(jeans.id))!;
  for (const change of [() => showPhoto(item), () => backToPhoto(item)]) {
    const undo = await withWayBack(item, change);
    expect(await (await getImage(cutoutId(id)))?.text()).not.toBe('by hand');
    await undo();
    expect(await (await getImage(cutoutId(id)))!.text()).toBe('by hand');
    expect(shopMark((await getItem(jeans.id))!)).toBe('made');
    expect(JSON.parse(mem.get('wm.photosAsTheyAre')!), 'the photo is no longer wanted').toEqual([]);
  }
});
it('Undo leaves a piece alone that is gone by then', async () => {
  const jeans = await add('jeans');
  await keepTouchedUp(jeans.imageId, new Blob(['by hand']));
  const undo = await withWayBack((await getItem(jeans.id))!, () => showPhoto(jeans));
  await clearAll();
  await undo();
  expect(await getImage(cutoutId(jeans.imageId))).toBeUndefined();
});
it('says what is wrong with a file', async () => {
  expect(await restoreBackup(new Blob(['x']))).toBe("That file isn't a Wardrobe Match backup.");
});
it('says when photos are missing from the backup, as on a new phone where they are still arriving', async () => {
  await add('jeans');
  const late = await add('late');
  expect(await saveBackupFile(true)).toBe('Backup exported.');
  expect(mem.has('wm.keptAt')).toBe(true);
  mem.clear();
  await (await db()).delete('images', late.imageId);
  expect(await saveBackupFile(true)).toBe("Backup exported, but without 1 photo that isn't on this device yet. Export again once all your clothes show.");
  expect(files).toHaveLength(2);
  expect(mem.has('wm.keptAt'), 'so it still counts as not safe').toBe(false);
  // Without an account nothing more will arrive: no reason to ask again and again.
  expect(await saveBackupFile()).toBe('Backup exported.');
  expect(mem.has('wm.keptAt')).toBe(true);
});

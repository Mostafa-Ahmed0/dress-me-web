// After a restore the backgrounds go by themselves, as they do when an account brings the clothes.
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
const mem = vi.hoisted(() => new Map<string, string>());
vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }));
const cut = vi.hoisted(() => [] as string[]);
vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, cutOut: async (photo: Blob) => (cut.push(await photo.text()), new Blob(['cut'])) }));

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
import { addItem, clearAll, getItem, setCutout } from '../src/data/db';
import { newItem } from '../src/engine/model';
import { keepPhotos, setByItself } from '../src/ui/clear';
import { restoreBackup } from '../src/ui/restore';
import { refreshCutouts } from '../src/ui/store';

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
it('says what is wrong with a file', async () => {
  expect(await restoreBackup(new Blob(['x']))).toBe("That file isn't a Wardrobe Match backup.");
});

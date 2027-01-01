// Clothes that were there before shop pictures: which of them the app offers to redraw, and that it then does.
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';
import * as D from '../src/data/db';
import { drawOlder, keepPhotos, olderOnes } from '../src/ui/clear';

vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, cutOut: async () => new Blob(['cut']) }));

beforeEach(async () => {
  await D.clearAll();
  const mem = new Map([['wm.shopSince', '5000']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) });
});
const add = async (createdAt: number) => (await D.getItem(await D.addItem({ ...newItem({ category: 'JEANS' }), createdAt }, new Blob(['photo']))))!;

it('offers what was there before, with or without its background, but not what the user keeps as a photo', async () => {
  const [old, plain, kept] = [await add(1000), await add(1000), await add(1000)];
  const fresh = await add(6000);
  const own = { ...(await add(1000)), shopAt: -1 }; // went back to the photo
  await D.setCutout(old.imageId, new Blob(['cut']));
  keepPhotos([kept.imageId]);
  expect(olderOnes([old, plain, kept, fresh, own]).map((i) => i.id)).toEqual([old.id, plain.id]);
});

it('takes the backgrounds away that are still there, and offers nothing twice', async () => {
  const plain = await add(1000);
  await drawOlder([plain]);
  expect((await D.allCutouts()).size).toBe(1);
  expect(olderOnes([plain])).toEqual([]);
});

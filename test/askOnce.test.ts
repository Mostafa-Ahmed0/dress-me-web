// A piece that cannot be cut out is asked about on the device it was added with, not on every device of the account.
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';
import * as D from '../src/data/db';
import { clearBackgrounds, clearByItself, drawOlder } from '../src/ui/clear';
import { toAsk } from '../src/ui/shop';

vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, cutOut: async () => null }));

beforeEach(async () => {
  await D.clearAll();
  const mem = new Map([['wm.shopSince', '5000']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) });
});
const add = async (createdAt = 6000) => (await D.getItem(await D.addItem({ ...newItem({ category: 'JEANS' }), createdAt }, new Blob(['photo']))))!;
const settled = () => clearBackgrounds([]);

it('asks where the piece was added, not where it came to by syncing', async () => {
  const [mine, synced] = [await add(), await add()];
  clearByItself([mine], true);
  clearByItself([synced]);
  await settled();
  expect(toAsk([mine, synced]).map((i) => i.id)).toEqual([mine.id]);
});

it('asks about older clothes once shop pictures of them are wanted here', async () => {
  const old = await add(1000);
  await drawOlder([old]);
  expect(toAsk([old])).toHaveLength(1);
});

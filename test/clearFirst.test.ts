// In which order backgrounds are taken away.
import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';

const order = vi.hoisted(() => [] as string[]);
const first = vi.hoisted(() => { let end = () => {}; const done = new Promise<void>((r) => (end = r)); return { done, end: () => end() }; });
vi.mock('../src/image/cutoutClient', () => ({
  canCutOut: () => true,
  cutOut: async (photo: Blob) => {
    order.push(await photo.text());
    if (order.length === 1) await first.done; // until the new piece is there, however slow the machine
    return new Blob(['cut']);
  },
}));
const drawing = vi.hoisted(() => ({ asked: [] as number[] }));
vi.mock('../src/ui/shop', () => ({ addedHere: () => undefined, isFromHere: () => false, askAbout: () => undefined, forgetRefusal: () => undefined, drawShopPictures: async () => void drawing.asked.push(order.length) }));

it('a piece just added does not wait for the photos of a whole wardrobe, and is drawn as soon as it is free', async () => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) });
  const D = await import('../src/data/db');
  const { clearBackgrounds, clearByItself } = await import('../src/ui/clear');
  const add = async (name: string) => (await D.getItem(await D.addItem(newItem({ category: 'JEANS' }), new Blob([name]))))!;
  const old = [await add('old 1'), await add('old 2'), await add('old 3')];
  const all = clearBackgrounds(old);
  const fresh = await add('new');
  clearByItself([fresh], true);
  first.end();
  await all;
  expect(order).toHaveLength(4);
  expect(order.indexOf('new')).toBe(1); // after the one that was being done
  expect(drawing.asked).toEqual([1, 2, 3, 4]);
});

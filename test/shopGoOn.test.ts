// The shop pictures that are made by themselves go on: past a piece that fails, and after a connection was lost.
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { newItem, type Category } from '../src/engine/model';
import * as D from '../src/data/db';
import { addedHere, drawOne, drawShopPictures, drawingNow, shopMark, drawOnReturn } from '../src/ui/shop';

const service = vi.hoisted(() => ({ asked: [] as string[], fails: (_: string): boolean => false }));
vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, cutOut: async () => new Blob(['cut']) }));
vi.mock('../src/sync/account', () => ({
  accountState: () => ({ user: { id: 'me' } }),
  callFunction: async (_: string, form: FormData) => {
    const kind = String(form.get('kind'));
    service.asked.push(kind);
    return service.fails(kind) ? new Response('', { status: 502 }) : new Response('drawn');
  },
}));

beforeEach(async () => {
  await D.clearAll();
  createdAt = 0;
  service.asked = [];
  service.fails = () => false;
  const mem = new Map([['wm.shopPictures', '1']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100, close: () => undefined }));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { canvas: this, fillRect: () => undefined, drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(64).fill(255) }) }; }
    async convertToBlob() { return new Blob(['jpeg']); }
  });
});
let createdAt = 0;
const add = async (...kinds: Category[]) => {
  for (const category of kinds) {
    const item = (await D.getItem(await D.addItem({ ...newItem({ category }), createdAt }, new Blob(['photo']))))!;
    await D.setCutout(item.imageId, new Blob(['cut']));
  }
};
const made = async () => (await D.allItems()).filter((i) => shopMark(i) === 'made').map((i) => i.category).sort();

it('a piece whose picture fails does not keep the others from theirs', async () => {
  await add('SWEATER', 'JEANS', 'BLAZER');
  service.fails = (kind) => kind === 'jeans';
  await drawShopPictures();
  expect(await made()).toEqual(['BLAZER', 'SWEATER']);
  // Nor is it asked for again with every piece that is added.
  await add('SHORTS');
  await drawShopPictures();
  expect(service.asked.filter((k) => k === 'jeans')).toHaveLength(1);
  expect(await made()).toEqual(['BLAZER', 'SHORTS', 'SWEATER']);
});

it('a service that is down is not asked for every piece, and is asked again on coming back to the app', async () => {
  const on: Record<string, () => void> = {};
  const page = { visibilityState: 'visible', addEventListener: (e: string, f: () => void) => void (on[e] = f) } as unknown as Document;
  const win = { addEventListener: (e: string, f: () => void) => void (on[e] = f) } as unknown as Window;
  let time = 0;
  drawOnReturn(page, win, () => time);
  await add('SWEATER', 'JEANS', 'BLAZER', 'SHORTS');
  service.fails = () => true;
  await drawShopPictures();
  expect(service.asked).toHaveLength(2);

  service.fails = () => false;
  on.visibilitychange(); // a moment later: too early
  await new Promise((r) => setTimeout(r, 30));
  expect(service.asked).toHaveLength(2);
  time = 11 * 60_000;
  on.visibilitychange();
  await vi.waitFor(async () => expect(await made()).toHaveLength(4));
});

it('goes on when the connection is back', async () => {
  const on: Record<string, () => void> = {};
  const target = { visibilityState: 'visible', addEventListener: (e: string, f: () => void) => void (on[e] = f) };
  drawOnReturn(target as unknown as Document, target as unknown as Window, () => 0);
  await add('SWEATER');
  service.fails = () => true;
  await drawShopPictures();
  service.fails = () => false;
  on.online();
  await vi.waitFor(async () => expect(await made()).toEqual(['SWEATER']));
});

it('a piece from another device is left to that device at first', async () => {
  localStorage.removeItem('wm.shopPictures');
  localStorage.setItem('wm.shopSince', '0');
  createdAt = Date.now();
  await add('SWEATER', 'JEANS');
  const [jumper] = (await D.allItems()).filter((i) => i.category === 'SWEATER');
  addedHere([jumper.imageId]);
  await drawShopPictures();
  expect(service.asked).toEqual(['sweater']);
  // That device may have been closed in the middle of it.
  const real = Date.now;
  Date.now = () => real() + 61 * 60_000;
  await drawShopPictures();
  Date.now = real;
  expect(service.asked).toEqual(['sweater', 'jeans']);
});

it('two open windows do not both draw the same piece', async () => {
  let last: Promise<unknown> = Promise.resolve();
  const request = (_: string, __: unknown, run: () => Promise<unknown>) => (last = last.then(run));
  vi.stubGlobal('navigator', { onLine: true, locks: { request } });
  await add('SWEATER', 'JEANS');
  vi.resetModules();
  const other = await import('../src/ui/shop');
  await Promise.all([drawShopPictures(), other.drawShopPictures()]);
  expect(service.asked.sort()).toEqual(['jeans', 'sweater']);
});

it('on a full device the service is not asked: the picture could not be kept, and would cost one of the day', async () => {
  await add('SWEATER', 'JEANS');
  const put = IDBObjectStore.prototype.put;
  let full = true;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...a: Parameters<typeof put>) {
    if (full && this.name === 'images') throw new DOMException('', 'QuotaExceededError');
    return put.apply(this, a);
  });
  await drawShopPictures();
  expect(service.asked).toEqual([]);
  expect(drawingNow().stopped).toBe('full');
  const [item] = await D.allItems();
  await expect(drawOne(item, { picture: new Blob(['cut']), whole: false })).rejects.toSatisfy(D.isFull);
  // With room again they are made, and nothing of the trial is left behind.
  full = false;
  await drawShopPictures();
  expect(await made()).toEqual(['JEANS', 'SWEATER']);
  expect((await D.photoSizes()).size).toBeLessThanOrEqual(3);
  expect([...(await D.photoSizes()).values()].flat()).toHaveLength(4);
  vi.restoreAllMocks();
});

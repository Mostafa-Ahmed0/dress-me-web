// Taking backgrounds away goes on after the model could not be fetched, e.g. without a connection on first use.
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';
import * as D from '../src/data/db';

const model = vi.hoisted(() => ({ there: false, during: null as null | (() => void) }));
vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, cutOut: async () => { model.during?.(); if (!model.there) throw new Error('offline'); return new Blob(['cut']); } }));
vi.mock('../src/ui/shop', () => ({ addedHere: () => undefined, askAbout: () => undefined, isFromHere: () => true, forgetRefusal: () => undefined, drawShopPictures: async () => undefined }));

beforeEach(async () => {
  await D.clearAll();
  model.there = false;
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) });
});
const add = async () => (await D.getItem(await D.addItem(newItem({ category: 'JEANS' }), new Blob(['photo']))))!;

it('does not forget the first piece when another is added', async () => {
  const { clearBackgrounds } = await import('../src/ui/clear');
  const first = await add();
  expect((await clearBackgrounds([first])).failed).toBe(true);
  model.there = true;
  await clearBackgrounds([await add()], true);
  expect((await D.allCutouts()).size).toBe(2);
});

it('goes on by itself when the connection is back', async () => {
  const { clearBackgrounds, clearOnReturn } = await import('../src/ui/clear');
  let online = () => {};
  clearOnReturn({ addEventListener: (_: string, f: () => void) => void (online = f) } as unknown as Window);
  await clearBackgrounds([await add()]);
  online();
  await new Promise((r) => setTimeout(r, 20)); // still not there
  expect((await D.allCutouts()).size).toBe(0);
  model.there = true;
  online();
  await vi.waitFor(async () => expect((await D.allCutouts()).size).toBe(1));
});

it('takes only a crash for a crash, not that the app was closed or put away', async () => {
  const { clearBackgrounds, notWhenLeft } = await import('../src/ui/clear');
  const on: Record<string, () => void> = {};
  const doc = { visibilityState: 'visible', addEventListener: (e: string, f: () => void) => void (on[e] = f) };
  notWhenLeft({ addEventListener: (e: string, f: () => void) => void (on[e] = f) } as unknown as Window, doc as unknown as Document);
  const tries = () => JSON.parse(localStorage.getItem('wm.photosToClear')!) as { ids: string[]; tries: number };
  const seen: number[] = [];
  model.there = true;
  model.during = () => {
    seen.push(tries().tries); // if it ended here: a crash
    on.pagehide();
    seen.push(tries().tries); // closed
    on.pageshow();
    seen.push(tries().tries);
    doc.visibilityState = 'hidden';
    on.visibilitychange();
    seen.push(tries().tries, tries().ids.length); // put away, and perhaps ended by the phone later
    doc.visibilityState = 'visible';
    on.visibilitychange();
    seen.push(tries().tries);
  };
  await clearBackgrounds([await add()]);
  model.during = null;
  expect(seen).toEqual([1, 0, 1, 0, 1, 1]);
  localStorage.setItem('wm.photosToClear', JSON.stringify({ ids: ['x'], tries: 1 }));
  on.pagehide(); // with nothing being done it changes nothing
  expect(tries()).toEqual({ ids: ['x'], tries: 1 });
  on.pageshow();
});

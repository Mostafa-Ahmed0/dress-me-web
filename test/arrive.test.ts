// Pictures shared to the app from others: the phone's app hands them over in pieces, the browser keeps them in a cache.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetShared, readShared } from '../src/ui/arrive';

const bytes = new Uint8Array(900_001).map((_, i) => (i * 7) % 256);
const same = async (f: File) => Buffer.from(await f.arrayBuffer()).equals(Buffer.from(bytes));
afterEach(() => vi.unstubAllGlobals());

describe('shared pictures', () => {
  it('come from the Android app, whole, and stay until they are dealt with', async () => {
    let there = [bytes, bytes];
    vi.stubGlobal('WardrobeApp', {
      arrived: () => there.length,
      arrivedPart: (i: number, at: number) => Buffer.from(there[i].subarray(at, at + 600_000)).toString('base64'),
      forgetArrived: () => { there = []; },
    });
    const files = await readShared();
    expect(files).toHaveLength(2);
    expect(await same(files[1])).toBe(true);
    expect(await readShared()).toHaveLength(2);
    await forgetShared();
    expect(await readShared()).toEqual([]);
  });
  it('come from the service worker in a browser', async () => {
    const kept = new Map([['https://x/shared/10', new Response(bytes)], ['https://x/shared/2', new Response('b')]]);
    let gone = '';
    vi.stubGlobal('caches', {
      has: async () => !gone,
      open: async () => ({ keys: async () => [...kept.keys()].map((url) => ({ url })), match: async (r: { url: string }) => kept.get(r.url)!.clone() }),
      delete: async (name: string) => { gone = name; },
    });
    const files = await readShared();
    expect(await files[0].text()).toBe('b'); // in the order they were shared in
    expect(await same(files[1])).toBe(true);
    await forgetShared();
    expect(gone).toBe('wm-shared');
  });
  it('are none in an older app, or where there is no cache', async () => {
    expect(await readShared()).toEqual([]);
    vi.stubGlobal('WardrobeApp', {});
    expect(await readShared()).toEqual([]);
    await forgetShared();
  });
});

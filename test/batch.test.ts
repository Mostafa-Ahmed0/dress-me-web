// Many photos at once (src/ui/batch.ts) on the real storage layer (fake-indexeddb).
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
// Decoding needs a browser; which photo opens is all that matters here.
vi.mock('../src/image/photo', () => ({
  importPhoto: async (f: File) => {
    if (f.name === 'broken') throw new Error('Not an image');
    return { jpeg: new Blob([f.name], { type: 'image/jpeg' }), width: 1, height: 1, analysis: { pixels: new Uint32Array(1), width: 1, height: 1 } };
  },
}));
vi.mock('../src/worker/client', () => ({ engine: { extractColors: async () => [{ argb: 0xff1b2a4a, proportion: 1 }] } }));

const seen: Record<string, unknown> = { tee: { slot: 'TOP', kind: 'T_SHIRT', sure: true }, maybe: { slot: 'TOP', kind: 'SHIRT', sure: false }, shoe: { slot: 'SHOES', kind: null, sure: true } };
let online = true;
vi.mock('../src/ui/looks', async (original) => ({
  ...(await original<object>()),
  lookAt: async (photo: Blob) => {
    if (!online) throw new Error('offline');
    return seen[await photo.text()] ?? null;
  },
}));

const apart: Record<string, string[]> = { heap: ['left', 'right'] };
vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, splitPhoto: async (photo: Blob) => (apart[await photo.text()] ?? []).map((n) => new Blob([n])) }));

import { addItem, addedBefore, allItems, clearAll, db, getImage } from '../src/data/db';
import { exportBackup, importBackup } from '../src/data/backup';
import { newItem } from '../src/engine/model';
import { addEach, addPhotos, changeDraft, lookAtPhotos, missedText, pieces, removePieces, savePieces, setKind, setKinds, sortable, splitPieces, tidy } from '../src/ui/batch';
import { photoUrl, prunePhotoUrls } from '../src/ui/store';

const files = (...names: string[]) => names.map((n) => new File(['x'], n));
const text = async (id: string) => (await getImage(id))?.text();
beforeEach(async () => {
  await clearAll();
  await tidy();
});

describe('many photos at once', () => {
  it('waits with every photo and its colours, and counts what would not open', async () => {
    expect(await addPhotos(files('a', 'broken', 'b'))).toEqual({ unopened: 1, noRoom: 0, known: 0 });
    expect(await Promise.all(pieces().map((p) => text(p.id)))).toEqual(['a', 'b']);
    expect(pieces()[0].draft).toMatchObject({ category: null, colors: [{ argb: 0xff1b2a4a }] });
    expect(await allItems()).toEqual([]);
  });

  it('a photo of several pieces makes way for one of each; one that shows a single piece stays', async () => {
    seen.heap = seen.alone = 'several';
    await addPhotos(files('a', 'heap', 'alone'));
    await lookAtPhotos();
    const several = () => pieces().filter((p) => p.looks === 'several').map((p) => p.id);
    expect(several()).toHaveLength(2);
    const heap = pieces()[1].id;
    expect(await splitPieces(several())).toBe(1);
    expect(pieces()).toHaveLength(4);
    expect(await getImage(heap)).toBeUndefined();
    expect(several()).toEqual([]);
  });

  it('adds no pieces of a photo once that is not wanted any more', async () => {
    expect(await addEach(new Blob(['heap']), () => false)).toBe(false);
    expect(pieces()).toEqual([]);
    expect(await addEach(new Blob(['heap']))).toBe(true);
    expect(pieces()).toHaveLength(2);
  });

  it('photos chosen while others are still arriving join them', async () => {
    await Promise.all([addPhotos(files('a', 'b')), addPhotos(files('c'))]);
    expect(await Promise.all(pieces().map((p) => text(p.id)))).toEqual(['a', 'b', 'c']);
  });

  it('leaves out a photo that is there already: chosen twice, still waiting, or in the wardrobe', async () => {
    expect(await addPhotos(files('a', 'a', 'b'))).toMatchObject({ known: 1 });
    setKind([pieces()[0].id], 'JEANS');
    await savePieces();
    expect(await addPhotos(files('a', 'b', 'c'))).toEqual({ unopened: 0, noRoom: 0, known: 2 });
    expect(await Promise.all(pieces().map((p) => text(p.id)))).toEqual(['b', 'c']);
  });

  it('looks at each photo, and sorts by itself only what it is sure of', async () => {
    await addPhotos(files('tee', 'maybe', 'shoe', 'other'));
    await lookAtPhotos();
    expect(pieces().map((p) => p.looks)).toEqual([seen.tee, seen.maybe, seen.shoe, null]);
    const now = sortable(pieces());
    expect([...now.values()]).toEqual(['T_SHIRT']);
    setKinds(now);
    expect(pieces().map((p) => p.draft.category)).toEqual(['T_SHIRT', null, null, null]);
    expect(pieces()[0].draft.warmth).toBe(1);
    expect(sortable(pieces()).size).toBe(0);
    setKinds(new Map([...now.keys()].map((id) => [id, null]))); // Undo
    expect(pieces()[0].draft.category).toBeNull();
  });

  it('looks again later if it could not, such as offline', async () => {
    online = false;
    await addPhotos(files('tee'));
    await lookAtPhotos();
    expect(pieces()[0].looks).toBeUndefined();
    online = true;
    await lookAtPhotos();
    expect(pieces()[0].looks).toEqual(seen.tee);
  });

  it('says what did not make it', () => {
    expect(missedText({ unopened: 0, noRoom: 0, known: 0 })).toBe('');
    expect(missedText({ unopened: 1, noRoom: 0, known: 0 })).toBe("1 photo couldn't be opened.");
    expect(missedText({ unopened: 0, noRoom: 0, known: 1 })).toBe('1 photo was left out: you added it before.');
    expect(missedText({ unopened: 2, noRoom: 3, known: 4 })).toBe("4 photos were left out: you added them before. 2 photos couldn't be opened. 3 photos couldn't be stored: this device is full.");
  });

  it('gives several the same kind, and saves only what has one', async () => {
    await addPhotos(files('a', 'b', 'c'));
    const [a, b, c] = pieces().map((p) => p.id);
    setKind([a, c], 'COAT');
    changeDraft(c, (d) => ({ ...d, name: 'Long coat' }));
    const saved = await savePieces();
    expect(saved.map((i) => [i.imageId, i.category, i.name, i.warmth])).toEqual([[a, 'COAT', null, 5], [c, 'COAT', 'Long coat', 5]]);
    expect((await allItems()).map((i) => i.imageId).sort()).toEqual([a, c].sort());
    expect(pieces().map((p) => p.id)).toEqual([b]);
    expect(await text(a)).toBe('a');
    const owed = await (await db()).getAll('pending');
    expect(owed.map((p) => [p.table, p.photo])).toEqual([['items', true], ['items', true]]);
  });

  it('saving twice at the same time adds nothing twice', async () => {
    await addPhotos(files('a', 'b'));
    setKind(pieces().map((p) => p.id), 'JEANS');
    await Promise.all([savePieces(), savePieces()]);
    expect(await allItems()).toHaveLength(2);
  });

  it('removing one takes its photo along', async () => {
    await addPhotos(files('a', 'b'));
    const [a, b] = pieces().map((p) => p.id);
    await removePieces([a]);
    expect(pieces().map((p) => p.id)).toEqual([b]);
    expect(await getImage(a)).toBeUndefined();
  });

  it('forgets what is already in the wardrobe or has no photo any more', async () => {
    await addPhotos(files('a', 'b', 'c'));
    const [a, b, c] = pieces().map((p) => p.id);
    await addItem(newItem({ category: 'JEANS', imageId: a }), new Blob(['a'])); // closed right after saving
    await (await db()).delete('images', b);
    await tidy();
    expect(pieces().map((p) => p.id)).toEqual([c]);
  });

  it('keeps the pictures on screen when the wardrobe changes', async () => {
    await addPhotos(files('a'));
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const url = photoUrl(pieces()[0].id);
    await url;
    prunePhotoUrls(new Set());
    expect(photoUrl(pieces()[0].id)).toBe(url);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('importing a backup leaves the waiting photos alone, emptying the device does not', async () => {
    await addPhotos(files('a'));
    const [{ id }] = pieces();
    await importBackup(await exportBackup());
    expect(await text(id)).toBe('a');
    await clearAll();
    expect(pieces()).toEqual([]);
    expect(await getImage(id)).toBeUndefined();
  });
});

describe('one photo', () => {
  it('is known if a piece has it already, in the wardrobe or on the wish list', async () => {
    const id = await addItem(newItem({ category: 'JEANS' }), new Blob(['jeans']));
    await addPhotos(files('waits')); // not a piece yet
    expect((await addedBefore(new Blob(['jeans'])))?.id).toBe(id);
    expect(await addedBefore(new Blob(['jeanz']))).toBeUndefined();
    expect(await addedBefore(new Blob(['waits']))).toBeUndefined();
  });
});

// LocalSync on this browser's storage (src/data/db.ts).
import {
  SYNC_TABLES,
  cutoutId,
  db,
  getImage,
  imageRecord,
  loadProfile,
  markProfileDirty,
  notify,
  pendingTx,
  profilePushed,
  profileSyncState,
  saveProfile,
  readJsonValue,
  storePulledProfile,
  writeJsonValue,
  type PendingChange,
  type StoredImage,
  type SyncTable,
} from '../data/db';
import type { ClothingItem, Rating, SavedOutfit, WearEntry } from '../engine/model';
import { applyTrip, encodeTrip } from '../data/trip';
import { applyWeek, encodeWeek } from '../data/week';
import { editClock, nextEditTime, setClockOffset } from '../data/clock';
import { forEachPhoto, shopPath, type LocalSync, type RemoteRow, type RemoteTable } from './engine';
import {
  decodeItem,
  decodeOutfit,
  decodeProfile,
  decodeRating,
  decodeWear,
  encodeItem,
  encodeOutfit,
  encodeProfile,
  encodeRating,
  encodeWear,
  type ItemData,
  type OutfitData,
  type ProfileData,
  type RatingData,
  type WearData,
} from './format';

const STATE_KEY = 'wm.sync';
type State = ReturnType<LocalSync['state']>;

async function uidMaps() {
  const items = await (await db()).getAll('items');
  const uidOf = new Map(items.map((i) => [i.id, i.uid]));
  const idOf = new Map(items.filter((i) => i.uid).map((i) => [i.uid as string, i.id]));
  return { uidOf: (id: number) => uidOf.get(id), idOf: (uid: string) => idOf.get(uid) };
}

/** Told of items whose photo has just come from the account. */
let photosArrived: (items: ClothingItem[]) => void = () => undefined;
export const whenPhotosArrive = (f: typeof photosArrived) => { photosArrived = f; };

export const browserLocalSync: LocalSync = {
  state() {
    return readJsonValue<State>(STATE_KEY) ?? { userId: null, cursors: {} };
  },
  setState(s) {
    writeJsonValue(STATE_KEY, s);
  },

  async markAllPending() {
    const tx = (await db()).transaction([...SYNC_TABLES, 'pending'], 'readwrite');
    for (const table of SYNC_TABLES) {
      for (const r of await tx.objectStore(table).getAll()) {
        const uid = r.uid ?? crypto.randomUUID();
        // Not in the future: a clock that ran ahead before the first sync must not beat later edits elsewhere.
        const modifiedAt = Math.min(r.modifiedAt ?? Infinity, editClock());
        if (uid !== r.uid || modifiedAt !== r.modifiedAt) await tx.objectStore(table).put({ ...r, uid, modifiedAt } as never);
        await pendingTx(tx, table, uid, false, modifiedAt, table === 'items', table === 'items' && ((r as ClothingItem).shopAt ?? 0) > 0);
      }
    }
    await tx.done;
    markProfileDirty();
  },

  async pending() {
    return (await db()).getAll('pending');
  },

  async read(p, withPhoto) {
    const d = await db();
    const rec = await d.getFromIndex(p.table, 'uid', p.uid);
    if (!rec) return null;
    if (p.table === 'items') {
      const it = rec as ClothingItem;
      return { data: encodeItem(it), photo: withPhoto ? ((await getImage(it.imageId)) ?? null) : undefined, shop: p.shop && (it.shopAt ?? 0) > 0 ? await getImage(cutoutId(it.imageId)) : undefined };
    }
    const { uidOf } = await uidMaps();
    if (p.table === 'ratings') return { data: encodeRating(rec as Rating, uidOf) };
    return { data: p.table === 'outfits' ? encodeOutfit(rec as SavedOutfit, uidOf) : encodeWear(rec as WearEntry, uidOf) };
  },

  async pushed(p) {
    const tx = (await db()).transaction('pending', 'readwrite');
    const now = await tx.store.get(p.key);
    if (now && now.modifiedAt === p.modifiedAt && now.deleted === p.deleted) await tx.store.delete(p.key);
    await tx.done;
  },

  async apply(table, rows, photo) {
    // Photos are fetched before the write transaction (IndexedDB transactions cannot wait on the network).
    const d = await db();
    const photos = new Map<string, StoredImage>();
    const shops = new Map<string, StoredImage>();
    if (table === 'items') {
      await forEachPhoto(rows, async (r) => {
        if (r.deleted || !r.photo_path) return;
        const local = await d.getFromIndex('items', 'uid', r.id);
        const shopAt = (r.data as ItemData | null)?.shopAt ?? 0;
        const getShop = async () => {
          if (shopAt <= 0 || shopAt === local?.shopAt) return;
          const s = await photo(shopPath(r.photo_path!));
          if (s) shops.set(r.id, await imageRecord('', s));
        };
        const changed = ((r.data as ItemData | null)?.photoAt ?? 0) > (local?.photoAt ?? 0);
        const pend = await d.get('pending', `items:${r.id}`);
        if (pend && pend.modifiedAt > Date.parse(r.modified_at)) return;
        await getShop();
        if (local && !changed && (await getImage(local.imageId))) return;
        const b = await photo(r.photo_path);
        if (b) photos.set(r.id, await imageRecord('', b));
      });
    }
    const arrived: ClothingItem[] = [];
    const { idOf } = await uidMaps();
    const tx = d.transaction([table, 'images', 'pending', 'outfits', 'wears', 'ratings'], 'readwrite');
    const store = tx.objectStore(table);
    for (const r of rows) {
      const remoteAt = Date.parse(r.modified_at);
      const key = `${table}:${r.id}`;
      const pend = await tx.objectStore('pending').get(key);
      if (pend && pend.modifiedAt > remoteAt) {
        // A newer local edit wins; it is pushed next. A deletion elsewhere removed the photo, so send it again.
        if (table === 'items' && r.deleted && !pend.deleted) await tx.objectStore('pending').put({ ...pend, photo: true, shop: true });
        continue;
      }
      if (pend) await tx.objectStore('pending').delete(key);
      const local = (await store.index('uid').get(r.id)) as (ClothingItem & SavedOutfit & WearEntry & Rating) | undefined;
      if (local && (local.modifiedAt ?? 0) > remoteAt) continue;
      if (r.deleted) {
        if (local) {
          await store.delete(local.id);
          if (table === 'items') await removeItemLocally(tx, local.id, local.imageId, remoteAt);
        }
        continue;
      }
      const base = { uid: r.id, modifiedAt: remoteAt };
      if (table === 'items') {
        const b = photos.get(r.id);
        const shop = shops.get(r.id);
        const backToPhoto = !!local && (local.shopAt ?? 0) > 0 && ((r.data as ItemData).shopAt ?? 1) <= 0;
        // A changed picture gets a new id (pictures on screen are cached by it); the old one goes, with its cut-out.
        const old = local && !b && (shop || backToPhoto) ? await tx.objectStore('images').get(local.imageId) : undefined;
        const fresh = b ?? old;
        const imageId = local && !fresh ? local.imageId : crypto.randomUUID();
        const it = decodeItem(r.data as ItemData, { ...base, id: local?.id as number, imageId });
        if (!it) continue;
        if (fresh && local) {
          await tx.objectStore('images').delete(local.imageId);
          await tx.objectStore('images').delete(cutoutId(local.imageId));
        }
        // Android and older versions leave these out when they save an item.
        if (local?.photoAt && !it.photoAt) it.photoAt = local.photoAt;
        if (local?.shopAt != null && it.shopAt == null) it.shopAt = local.shopAt;
        if ((it.shopAt ?? 0) > 0 && !shop && it.shopAt !== local?.shopAt) it.shopAt = local?.shopAt ?? 0; // it is not there
        if (local?.away != null && it.away == null) it.away = local.away;
        if (local?.stored != null && it.stored == null) it.stored = local.stored;
        if (local?.wanted != null && it.wanted == null) it.wanted = local.wanted;
        if (local?.price != null && it.price == null) it.price = local.price;
        if (local?.note != null && it.note == null) it.note = local.note;
        if (local?.kind != null && it.kind == null) it.kind = local.kind;
        if (fresh) await tx.objectStore('images').put({ ...fresh, id: imageId });
        if (shop) await tx.objectStore('images').put({ ...shop, id: cutoutId(imageId) });
        else if (fresh) arrived.push(it);
        const { id, ...rest } = it;
        await store.put((local ? it : rest) as never);
        void id;
      } else {
        const decoded =
          table === 'outfits'
            ? decodeOutfit(r.data as OutfitData, idOf, { ...base, id: local?.id as number })
            : table === 'ratings'
              ? decodeRating(r.data as RatingData, idOf, { ...base, id: local?.id as number })
            : decodeWear(r.data as WearData, idOf, { ...base, id: local?.id as number });
        if (!decoded) {
          if (local) await store.delete(local.id); // all of its items are gone
          continue;
        }
        const { id, ...rest } = decoded;
        await store.put((local ? decoded : rest) as never);
        void id;
      }
    }
    await tx.done;
    notify();
    if (arrived.length) photosArrived(arrived);
  },

  async profile() {
    const { uidOf } = await uidMaps();
    const s = profileSyncState(); // after the wait, so that it belongs to what is read here
    return { data: { ...encodeProfile(loadProfile()), week: encodeWeek(uidOf), trip: encodeTrip(uidOf) } satisfies ProfileData, modifiedAt: s.modifiedAt, dirty: s.dirty };
  },
  async applyProfile(row: RemoteRow) {
    const { idOf } = await uidMaps();
    const s = profileSyncState();
    const remoteAt = Date.parse(row.modified_at);
    const { week, trip } = row.data as ProfileData;
    const newer = applyTrip(trip, idOf);
    if (s.dirty ? s.modifiedAt > remoteAt : s.modifiedAt >= remoteAt) {
      if (newer === 'theirs') notify();
      return;
    }
    if (week) applyWeek(week, idOf);
    storePulledProfile(decodeProfile(row.data as ProfileData, loadProfile()), remoteAt);
    if (newer === 'ours') saveProfile(loadProfile()); // the account gets it back
  },
  profilePushed(modifiedAt) {
    profilePushed(modifiedAt);
  },
  setClockOffset,
};

/** An item deleted on another device: drop its photo, and drop it from saved outfits, the wear log and thumbs. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function removeItemLocally(t: any, id: number, imageId: string, at: number) {
  if (imageId) {
    await t.objectStore('images').delete(imageId);
    await t.objectStore('images').delete(cutoutId(imageId));
  }
  for (const name of ['outfits', 'wears'] as SyncTable[]) {
    let c = await t.objectStore(name).openCursor();
    while (c) {
      const v = c.value as { itemIds: number[]; uid?: string; modifiedAt?: number };
      if (v.itemIds.includes(id)) {
        const rest = v.itemIds.filter((x) => x !== id);
        const when = nextEditTime(v.modifiedAt, at);
        if (rest.length) await c.update({ ...v, itemIds: rest, modifiedAt: when });
        else await c.delete();
        await pendingTx(t, name, v.uid, !rest.length, when);
      }
      c = await c.continue();
    }
  }
  for (const r of (await t.objectStore('ratings').getAll()) as Rating[]) {
    if (!r.itemIds.includes(id)) continue;
    await t.objectStore('ratings').delete(r.id);
    await pendingTx(t, 'ratings', r.uid, true, nextEditTime(r.modifiedAt, at));
  }
}

export type { PendingChange, RemoteTable };

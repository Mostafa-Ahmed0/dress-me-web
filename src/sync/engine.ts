// One sync run: pull what changed on the account since the last run, then push local changes.
// Pure logic over two interfaces, so the rules can be tested with in-memory fakes (test/sync.test.ts);
// local.ts implements LocalSync on IndexedDB, remote.ts implements RemoteSync on Supabase.
//
// Rules (the same on Android):
// - The local database stays the source of truth for the UI; the account is a copy that devices merge into.
// - Newest edit wins, by the time the user made the edit (modifiedAt). The server ignores older edits too.
// - Deletions are rows with deleted = true (tombstones), so they reach every device.
// - First sign-in on a device (or a different account than last time): everything local is pushed, merging
//   it into the account; nothing is lost on either side.
// - Items before outfits and wear entries, which refer to items by uid.
import { SYNC_TABLES, type PendingChange, type SyncTable } from '../data/db';

export type RemoteTable = SyncTable | 'profiles';

export interface RemoteRow {
  id: string;
  data: unknown;
  deleted: boolean;
  modified_at: string;
  server_updated_at: string;
  photo_path?: string | null;
}

export interface PushRow {
  id: string;
  data: unknown;
  deleted: boolean;
  modified_at: string;
  photo_path?: string | null;
}

export interface LocalSync {
  /** The account this device last synced with, and the pull cursors (server_updated_at) per table. */
  state(): { userId: string | null; cursors: Partial<Record<RemoteTable, string>> };
  setState(s: { userId: string | null; cursors: Partial<Record<RemoteTable, string>> }): void;
  /** Marks every local record (and the profile) as changed, so that the next push sends everything. */
  markAllPending(): Promise<void>;
  pending(): Promise<PendingChange[]>;
  /** The record's data in the wire format, its photo if [withPhoto] and a shop-style picture not uploaded yet, or null if it no longer exists. */
  read(p: PendingChange, withPhoto: boolean): Promise<{ data: unknown; photo?: Blob | null; shop?: Blob | null } | null>;
  /** Forgets [p] unless the record changed again after it was read. */
  pushed(p: PendingChange): Promise<void>;
  /**
   * Applies rows pulled from the account, skipping any record with a newer local change.
   * [photo] downloads an item's photo; it returns null if the photo is missing.
   */
  apply(table: SyncTable, rows: RemoteRow[], photo: (path: string) => Promise<Blob | null>): Promise<void>;
  profile(): Promise<{ data: unknown; modifiedAt: number; dirty: boolean }>;
  applyProfile(row: RemoteRow): Promise<void>;
  profilePushed(modifiedAt: number): void;
  /** Stores the difference between the server's clock and this device's, used to stamp later edits. */
  setClockOffset?(ms: number): void;
}

export interface RemoteSync {
  /** Rows changed at or after [since] (all of them if null), oldest first. */
  pull(table: RemoteTable, since: string | null): Promise<RemoteRow[]>;
  push(table: RemoteTable, rows: PushRow[]): Promise<void>;
  uploadPhoto(path: string, photo: Blob): Promise<void>;
  removePhoto(path: string): Promise<void>;
  downloadPhoto(path: string): Promise<Blob | null>;
  /** The server's clock (ms since the epoch). */
  serverTime?(): Promise<number>;
}

/**
 * Pulls look back this far before the last cursor: a row committed slightly out of order (its
 * server_updated_at is set before commit) is then still seen. Applying a row twice is harmless.
 */
export const PULL_OVERLAP_MS = 5000;
const PUSH_BATCH = 100;
/** Items are pulled and pushed in smaller batches: if the connection drops, the finished ones are kept. */
const ITEM_BATCH = 24;
const PHOTOS_AT_ONCE = 6;

export const photoPath = (userId: string, uid: string) => `${userId}/${uid}.jpg`;
/** The shop-style picture that belongs to a photo. */
export const shopPath = (photo: string) => photo.replace(/\.jpg$/, '.shop');
const iso = (ms: number) => new Date(ms).toISOString();

/**
 * Runs [fn] on every element, a few at a time. After a failure it starts no more, but still waits for the ones
 * in progress: nothing may be uploaded once a sync has ended (e.g. while the account is being deleted).
 */
export async function forEachPhoto<T>(list: T[], fn: (x: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async () => {
    while (!failure && next < list.length) {
      const i = next++;
      try {
        await fn(list[i], i);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: PHOTOS_AT_ONCE }, worker));
  if (failure) throw (failure as { error: unknown }).error;
}

export interface SyncResult {
  pulled: number;
  pushed: number;
  firstSync: boolean;
}

export async function runSync(local: LocalSync, remote: RemoteSync, userId: string): Promise<SyncResult> {
  await measureClock(local, remote);
  let state = local.state();
  const firstSync = state.userId !== userId;
  if (firstSync) {
    await local.markAllPending();
    state = { userId, cursors: {} };
    local.setState(state);
  }

  // ---- pull
  let pulled = 0;
  for (const table of [...SYNC_TABLES, 'profiles'] as const) {
    const cursor = state.cursors[table];
    const since = cursor ? iso(Date.parse(cursor) - PULL_OVERLAP_MS) : null;
    const rows = await remote.pull(table, since);
    if (!rows.length) continue;
    pulled += rows.length;
    // Rows are oldest first, so after each batch the cursor can move to its end.
    const size = table === 'items' ? ITEM_BATCH : rows.length;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      if (table === 'profiles') await local.applyProfile(batch[batch.length - 1]);
      else await local.apply(table, batch, (path) => remote.downloadPhoto(path));
      const newest = batch.reduce((m, r) => (Date.parse(r.server_updated_at) > Date.parse(m) ? r.server_updated_at : m), batch[0].server_updated_at);
      state = { ...state, cursors: { ...state.cursors, [table]: newest } };
      local.setState(state);
    }
  }

  // ---- push
  let pushed = 0;
  const pending = await local.pending();
  for (const table of SYNC_TABLES) {
    const changes = pending.filter((p) => p.table === table);
    const size = table === 'items' ? ITEM_BATCH : PUSH_BATCH;
    for (let i = 0; i < changes.length; i += size) {
      const batch = changes.slice(i, i + size);
      const rows = new Array<PushRow>(batch.length);
      await forEachPhoto(batch, async (p, at) => {
        const rec = p.deleted ? null : await local.read(p, table === 'items' && !!p.photo);
        const path = table === 'items' ? photoPath(userId, p.uid) : undefined;
        if (!rec) {
          // Deleted here (or gone since the change was recorded): push a tombstone.
          rows[at] = { id: p.uid, data: null, deleted: true, modified_at: iso(p.modifiedAt), ...(path ? { photo_path: null } : {}) };
          if (path) for (const one of [path, shopPath(path)]) await remote.removePhoto(one).catch(() => undefined);
        } else {
          if (path && p.photo && rec.photo) await remote.uploadPhoto(path, rec.photo);
          if (path && rec.shop) await remote.uploadPhoto(shopPath(path), rec.shop);
          rows[at] = { id: p.uid, data: rec.data, deleted: false, modified_at: iso(p.modifiedAt), ...(path ? { photo_path: path } : {}) };
        }
      });
      await remote.push(table, rows);
      for (const p of batch) await local.pushed(p);
      pushed += rows.length;
    }
  }
  const prof = await local.profile();
  if (prof.dirty) {
    await remote.push('profiles', [{ id: userId, data: prof.data, deleted: false, modified_at: iso(prof.modifiedAt) }]);
    local.profilePushed(prof.modifiedAt);
    pushed++;
  }
  return { pulled, pushed, firstSync };
}

/**
 * Newest edit wins by the device's own clock, so a clock that runs behind would lose edits. Measures the
 * offset to the server's clock (half the round trip is assumed for the reply) for later edit times.
 * A server without server_time() simply leaves the offset as it was.
 */
async function measureClock(local: LocalSync, remote: RemoteSync) {
  if (!remote.serverTime || !local.setClockOffset) return;
  try {
    const sent = Date.now();
    const server = await remote.serverTime();
    const received = Date.now();
    if (Number.isFinite(server)) local.setClockOffset(server - (sent + received) / 2);
  } catch {
    // keep the last offset
  }
}

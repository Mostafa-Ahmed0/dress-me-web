// RemoteSync on Supabase (tables and bucket from supabase/migrations). Row level security limits every
// query to the signed-in user, so user_id is only ever the caller's own.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PushRow, RemoteRow, RemoteSync, RemoteTable } from './engine';

const PAGE = 500;
export const PHOTO_BUCKET = 'photos';
/** The bucket takes files up to 3 MB. */
export const MAX_UPLOAD = 3 * 1024 * 1024;

/**
 * A photo the server will take. The app's own photos are far smaller, but one from a backup may not be, and a
 * refused photo would stop every sync from then on.
 */
export async function fitForUpload(photo: Blob, shrink: (photo: Blob, edge: number) => Promise<Blob>): Promise<Blob> {
  if (photo.size <= MAX_UPLOAD) return photo;
  try {
    for (const edge of [1600, 1200, 800]) {
      const smaller = await shrink(photo, edge);
      if (smaller.size <= MAX_UPLOAD) return smaller;
    }
  } catch {
    // not a picture this browser can read
  }
  return photo;
}

export function supabaseRemote(sb: SupabaseClient, userId: string): RemoteSync {
  return {
    async pull(table: RemoteTable, since: string | null): Promise<RemoteRow[]> {
      const out = new Map<string, RemoteRow>();
      const cols = table === 'profiles' ? 'data, modified_at, server_updated_at' : `id, data, deleted, modified_at, server_updated_at${table === 'items' ? ', photo_path' : ''}`;
      // Each page starts at the time of the last row seen, not at a row number: a row changed meanwhile moves
      // to the end, and counting would then skip the one that takes its place.
      for (let from = since; ; ) {
        let q = sb.from(table).select(cols).order('server_updated_at', { ascending: true }).limit(PAGE);
        if (from) q = q.gte('server_updated_at', from);
        const { data, error } = await q;
        if (error) throw new Error(error.message);
        const rows = (data ?? []) as unknown as RemoteRow[];
        for (const r of table === 'profiles' ? rows.map((x) => ({ ...x, id: userId, deleted: false })) : rows) {
          out.delete(r.id); // seen before: keep the newest version, in order
          out.set(r.id, r);
        }
        const last = rows[rows.length - 1]?.server_updated_at;
        if (rows.length < PAGE || last === from) return [...out.values()];
        from = last;
      }
    },

    async push(table: RemoteTable, rows: PushRow[]) {
      if (!rows.length) return;
      const body =
        table === 'profiles'
          ? rows.map((r) => ({ user_id: userId, data: r.data, modified_at: r.modified_at }))
          : rows.map((r) => ({ user_id: userId, ...r }));
      const { error } = await sb.from(table).upsert(body, { onConflict: table === 'profiles' ? 'user_id' : 'user_id,id' });
      if (error) throw new Error(error.message);
    },

    async uploadPhoto(path: string, photo: Blob) {
      if (path.endsWith('.shop')) {
        const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, photo, { upsert: true, contentType: photo.type });
        const status = Number((error as { status?: number; statusCode?: string } | null)?.status);
        if (error && !(status >= 400 && status < 500)) throw new Error(error.message);
        return; // refused: the piece is kept with its photo, and nothing else waits for this
      }
      const file = await fitForUpload(photo, async (p, edge) => (await import('../image/photo')).toJpeg(p, edge));
      const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, file, { upsert: true, contentType: 'image/jpeg' });
      if (error) throw new Error(error.message);
    },

    async removePhoto(path: string) {
      await sb.storage.from(PHOTO_BUCKET).remove([path]);
    },

    async downloadPhoto(path: string) {
      const { data, error } = await sb.storage.from(PHOTO_BUCKET).download(path, {}, { cache: 'no-store' }); // a changed photo has the same address
      if (!error) return data;
      // Only "not there" means no photo; anything else (offline, server error) must fail the sync, or the
      // item would be stored without its photo and never ask for it again.
      const status = (error as { status?: number }).status;
      if (status === 400 || status === 404) return null;
      throw new Error(error.message);
    },

    async serverTime() {
      const { data, error } = await sb.rpc('server_time');
      if (error) throw new Error(error.message);
      return Date.parse(data as string);
    },
  };
}

/** Removes every photo of the signed-in user (before deleting the account). */
export async function removeAllPhotos(sb: SupabaseClient, userId: string) {
  for (;;) {
    const { data, error } = await sb.storage.from(PHOTO_BUCKET).list(userId, { limit: 1000 });
    if (error) throw new Error(error.message);
    if (!data?.length) return;
    const { error: e2 } = await sb.storage.from(PHOTO_BUCKET).remove(data.map((f) => `${userId}/${f.name}`));
    if (e2) throw new Error(e2.message);
  }
}

// Signing out and deleting the account must not race a sync in progress, or lose unpushed changes. The
// Supabase client and the sync run are fakes; storage is the real IndexedDB code (fake-indexeddb).
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';

const log: string[] = [];
let session: object | null = null;
let signOutError: { message: string } | null = null;
let authChanged: (event: string, session: object | null) => void = () => undefined;
let run: () => Promise<void> = async () => undefined;

vi.mock('../src/sync/engine', async (original) => ({
  ...(await original<object>()),
  runSync: async () => {
    log.push('sync start');
    await run();
    log.push('sync end');
  },
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: (fn: typeof authChanged) => void (authChanged = fn),
      getSession: async () => ({ data: { session } }),
      signOut: async () => {
        log.push('sign out');
        session = null; // removed on this device even when the server cannot be told
        return { error: signOutError };
      },
    },
    storage: { from: () => ({ list: async () => (log.push('list photos'), { data: [], error: null }) }) },
    rpc: async (name: string) => (log.push(name), { error: null }),
  }),
}));

const mem = new Map<string, string>();

describe('account', () => {
  let A: typeof import('../src/sync/account');
  let D: typeof import('../src/data/db');

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'public-key');
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('location', { search: '', origin: 'https://example.test', pathname: '/', reload: () => log.push('reload') });
    vi.stubGlobal('addEventListener', () => undefined);
    vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'hidden' });
    vi.stubGlobal('setInterval', () => 0);
    session = { user: { id: 'u' } };
    signOutError = null;
    run = async () => undefined;
    A = await import('../src/sync/account');
    D = await import('../src/data/db');
    await A.startAccount();
    await A.syncNow();
    log.length = 0;
  });

  it('pushes the last changes before removing the wardrobe from this device', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    await A.signOut(false);
    expect(log).toEqual(['sync start', 'sync end', 'sign out', 'reload']);
    expect(await D.allItems()).toEqual([]);
  });

  it('removes the wardrobe when signing out offline', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    signOutError = { message: 'Failed to fetch' };
    await A.signOut(false);
    expect(await D.allItems()).toEqual([]);
    expect(log.at(-1)).toBe('reload');
  });

  it('waits for a running sync before deleting the account, and starts no other', async () => {
    let finish = () => undefined as void;
    run = () => new Promise<void>((resolve) => { finish = resolve; });
    void A.syncNow();
    const deleting = A.deleteAccount(true);
    await vi.waitFor(() => expect(log).toEqual(['sync start']));
    void A.syncNow(); // e.g. the tab becomes visible
    await new Promise((r) => setTimeout(r, 20));
    expect(log).toEqual(['sync start']);
    finish();
    await deleting;
    expect(log).toEqual(['sync start', 'sync end', 'list photos', 'delete_account', 'sign out', 'reload']);
  });

  // A sync that ends before its first await (offline, signed out) must not count as still running afterwards.
  it('syncs again after an attempt made offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await A.syncNow();
    expect(log).toEqual([]);
    vi.stubGlobal('navigator', { onLine: true });
    await A.syncNow();
    expect(log).toEqual(['sync start', 'sync end']);
  });

  it('pushes edits before signing out after an attempt made offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await A.syncNow();
    vi.stubGlobal('navigator', { onLine: true });
    await A.signOut(false);
    expect(log).toEqual(['sync start', 'sync end', 'sign out', 'reload']);
  });

  it('syncs on sign-in after an attempt made while signed out', async () => {
    authChanged('SIGNED_OUT', null);
    await A.syncNow(); // e.g. the tab becomes visible
    expect(log).toEqual([]);
    authChanged('SIGNED_IN', { user: { id: 'u' } });
    await vi.waitFor(() => expect(log).toEqual(['sync start', 'sync end']));
  });
});

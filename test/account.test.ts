// Signing out and deleting the account must not race a sync in progress, or lose unpushed changes. The
// Supabase client and the sync run are fakes; storage is the real IndexedDB code (fake-indexeddb).
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';

const log: string[] = [];
let session: object | null = null;
let userError: { code: string; message: string } | null = null;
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
      getUser: async () => {
        // As the real client does: a session that was ended elsewhere is dropped here.
        if (userError?.code === 'session_not_found') authChanged('SIGNED_OUT', (session = null));
        return { data: { user: null }, error: userError };
      },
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
  /** What a successful sync leaves behind: nothing pending, and the account remembered. */
  const uploaded = async () => {
    await (await D.db()).clear('pending');
    D.writeJsonValue('wm.sync', { userId: 'u', cursors: {} });
  };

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
    userError = null;
    run = () => uploaded();
    A = await import('../src/sync/account');
    D = await import('../src/data/db');
    await D.clearAll();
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

  it('removes the wardrobe offline once the user accepts losing changes', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    vi.stubGlobal('navigator', { onLine: false });
    signOutError = { message: 'Failed to fetch' };
    expect(await A.signOut(false, true)).toBe(true);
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
  it('notes what is safe in the account as of the start of a sync, and forgets it with the account', async () => {
    let begun = 0;
    run = async () => {
      begun = Date.now();
      await new Promise((r) => setTimeout(r, 30)); // a piece added now is not in this sync
      await uploaded();
    };
    await A.syncNow();
    expect(D.readJsonValue<number>(D.KEPT_KEY)).toBeGreaterThan(0);
    expect(D.readJsonValue<number>(D.KEPT_KEY)).toBeLessThanOrEqual(begun);
    await A.deleteAccount(true);
    expect(D.readJsonValue(D.KEPT_KEY)).toBeNull(); // the copy here is the only one again
  });
  it('knows whether everything in the account has arrived, and waits for a sync in progress', async () => {
    expect(await A.allArrived(), 'synced a moment ago').toBe(true);
    vi.resetModules(); // the app is opened anew, offline
    vi.stubGlobal('navigator', { onLine: false });
    A = await import('../src/sync/account');
    await A.startAccount();
    await A.syncNow();
    D.writeJsonValue('wm.sync', { userId: 'u', cursors: { items: '2027-01-01T00:00:00Z' } });
    expect(await A.allArrived(), 'cut off halfway').toBe(false);
    D.writeJsonValue('wm.sync', { userId: 'u', cursors: { profiles: '2027-01-01T00:00:00Z' } });
    expect(await A.allArrived(), 'all had come before').toBe(true);
    D.writeJsonValue('wm.sync', { userId: 'u', cursors: {} });
    vi.stubGlobal('navigator', { onLine: true });
    let finish = () => undefined as void;
    run = () => new Promise<void>((resolve) => { finish = resolve; });
    void A.syncNow();
    const asked = A.allArrived();
    await vi.waitFor(() => expect(log).toContain('sync start'));
    finish();
    expect(await asked).toBe(true);
    run = () => uploaded();
    await A.signOut(true);
    expect(await A.allArrived(), 'without an account there is nothing to wait for').toBe(true);
  });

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

  it('has removed the wardrobe by the time it says signed out', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    const order: string[] = [];
    const clear = IDBObjectStore.prototype.clear;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) {
      order.push(A.accountState().user ? 'removed while signed in' : 'removed after signing out');
      return clear.call(this);
    });
    await A.signOut(false);
    spy.mockRestore();
    expect(new Set(order)).toEqual(new Set(['removed while signed in']));
    expect(A.accountState().user).toBeNull();
  });

  it('leaves nothing personal behind when the wardrobe is removed', async () => {
    D.saveWeather({ fetched: { locationName: 'Cairo' } as never, override: null });
    D.writeJsonValue('wm.week', { days: {}, occasions: {}, forecast: { place: '30,31', days: [] } });
    D.writeJsonValue('wm.trip', { place: { name: 'Cairo' }, days: [] });
    await A.signOut(false);
    expect([...mem].filter(([, v]) => /Cairo|30,31/.test(v))).toEqual([]);
  });

  it('does not remove unsynced changes offline without asking', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    vi.stubGlobal('navigator', { onLine: false });
    expect(await A.signOut(false)).toBe(false);
    expect(log).toEqual([]);
    expect(await D.allItems()).toHaveLength(1);
    // Still signed in and syncing: back online, the change is uploaded.
    vi.stubGlobal('navigator', { onLine: true });
    await A.syncNow();
    expect(log).toEqual(['sync start', 'sync end']);
  });

  it('does not remove unsynced changes when the last sync fails', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    run = () => Promise.reject(new Error('server error'));
    expect(await A.signOut(false)).toBe(false);
    expect(await D.allItems()).toHaveLength(1);
  });

  it('does not remove a wardrobe that never reached this account', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    await (await D.db()).clear('pending'); // e.g. kept after signing out of another account
    D.writeJsonValue('wm.sync', null);
    vi.stubGlobal('navigator', { onLine: false });
    expect(await A.signOut(false)).toBe(false);
    expect(await D.allItems()).toHaveLength(1);
  });

  it('signs out offline without asking when everything is synced', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(await A.signOut(false)).toBe(true);
    expect(log).toEqual(['sign out', 'reload']);
  });

  it('signs out offline without asking when the wardrobe stays on the device', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    vi.stubGlobal('navigator', { onLine: false });
    expect(await A.signOut(true)).toBe(true);
    expect(await D.allItems()).toHaveLength(1);
  });

  describe('when the account was deleted on another device', () => {
    beforeEach(async () => {
      await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
      userError = { code: 'user_not_found', message: 'User from sub claim in JWT does not exist' };
    });

    it('signs out, says so and keeps the wardrobe', async () => {
      await A.syncNow();
      expect(log).toEqual(['sign out']); // no sync is attempted
      expect(A.accountState()).toMatchObject({ user: null, accountDeleted: true, status: 'idle', error: null });
      expect(D.readJsonValue(D.KEPT_KEY)).toBeNull();
      expect(await D.allItems()).toHaveLength(1);
      expect(D.readJsonValue('wm.sync')).toEqual({ userId: null, cursors: {} });
    });

    it('keeps the wardrobe even when signing out to remove it: it may be the last copy', async () => {
      expect(await A.signOut(false, true)).toBe(false);
      expect(await D.allItems()).toHaveLength(1);
      expect(log).toEqual(['sign out']);
    });

    it('forgets the message at the next sign-in', async () => {
      await A.syncNow();
      userError = null;
      authChanged('SIGNED_IN', { user: { id: 'u2' } });
      expect(A.accountState()).toMatchObject({ user: { id: 'u2' }, accountDeleted: false });
      await vi.waitFor(() => expect(log).toEqual(['sign out', 'sync start', 'sync end']));
    });
  });

  it('stays signed in and syncs when the account check fails for another reason', async () => {
    userError = { code: 'unexpected_failure', message: 'server error' };
    await A.syncNow();
    expect(log).toEqual(['sync start', 'sync end']);
    expect(A.accountState()).toMatchObject({ user: { id: 'u' }, accountDeleted: false });
  });

  it('does not remove unsynced changes when the session was ended elsewhere', async () => {
    await D.addItem(newItem({ category: 'SCARF' }), new Blob(['x']));
    userError = { code: 'session_not_found', message: 'Auth session missing!' };
    expect(await A.signOut(false)).toBe(false);
    expect(await D.allItems()).toHaveLength(1);
    expect(log).toEqual([]); // and no sync is attempted without a session
    expect(A.accountState()).toMatchObject({ user: null, status: 'idle', accountDeleted: false });
  });

  describe('back from an email or Google link that did not sign in', () => {
    const open = async (search: string, hash = '') => {
      vi.resetModules();
      vi.stubGlobal('location', { search, hash, origin: 'https://example.test', pathname: '/', reload: () => undefined });
      vi.stubGlobal('history', { replaceState: () => undefined });
      vi.stubGlobal('dispatchEvent', () => true);
      vi.stubGlobal('HashChangeEvent', class {});
      session = null;
      const B = await import('../src/sync/account');
      await B.startAccount();
      return B.accountState().linkProblem;
    };
    it('says that the link expired', async () => {
      expect(await open('?error=access_denied&error_code=otp_expired&error_description=x')).toBe('expired');
      expect(await open('', '#error=access_denied&error_code=otp_expired')).toBe('expired');
    });
    it('says that it was opened in another browser', async () => {
      expect(await open('?code=abc')).toBe('other-browser');
    });
    it('says that it failed otherwise, and nothing on a normal start', async () => {
      expect(await open('?error=server_error&error_description=Call+this+number')).toBe('failed');
      expect(await open('')).toBe(null);
      expect(await open('', '#/item/3')).toBe(null);
    });
  });

  describe('with the app open in two tabs', () => {
    /** A second copy of the app on the same storage, session and locks. */
    const secondTab = async () => {
      vi.resetModules();
      const B = await import('../src/sync/account');
      await B.startAccount();
      await B.syncNow();
      log.length = 0;
      return B;
    };
    beforeEach(() => {
      let last: Promise<unknown> = Promise.resolve();
      const request = (_name: string, options: { signal?: AbortSignal }, fn: () => Promise<unknown>) => {
        const before = last;
        const turn = new Promise<void>((go, no) => {
          void before.then(() => go(), () => go());
          options.signal?.addEventListener('abort', () => no(options.signal!.reason));
        });
        const p = turn.then(fn);
        last = p.catch(() => undefined);
        return p;
      };
      vi.stubGlobal('navigator', { onLine: true, locks: { request } });
    });

    it('signing out waits for a sync in the other tab, which could bring the wardrobe back', async () => {
      const B = await secondTab();
      let finish = () => undefined as void;
      run = () => new Promise<void>((resolve) => { finish = resolve; });
      void A.syncNow();
      await vi.waitFor(() => expect(log).toEqual(['sync start']));
      run = () => uploaded();
      const leaving = B.signOut(false);
      await new Promise((r) => setTimeout(r, 20));
      expect(log).toEqual(['sync start']);
      finish();
      expect(await leaving).toBe(true);
      expect(log).toEqual(['sync start', 'sync end', 'sync start', 'sync end', 'sign out', 'reload']);
    });

    it('starts no sync in the other tab while this one signs out', async () => {
      const B = await secondTab();
      await B.signOut(false); // keeps the lock until the page has reloaded
      log.length = 0;
      void A.syncNow();
      await new Promise((r) => setTimeout(r, 20));
      expect(log).toEqual([]);
    });
  });
});

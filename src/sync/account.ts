// The optional account: sign-in (Google or email + password) through Supabase Auth, and background sync.
// Signed out, the app works exactly as before; the only call to Supabase is googleEnabled() (public settings,
// no user data) when the account screen opens. The Supabase client is only
// loaded when this build is configured (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY at build time; the
// anon key is public by design, row level security protects the data).
import { appLink, canOpenOutside, inApp, signInOutside, signedInLink } from '../ui/phone';
import { useSyncExternalStore } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { DEVICE_FULL, KEPT_KEY, allItems, clearAll, clearProfile, isFull, notify, onChange, profileSyncState, writeJsonValue } from '../data/db';
import { fetchWithTimeout } from '../data/fetch';
import { runSync } from './engine';
import { browserLocalSync } from './local';
import { noteDeparture, takeDeparture, undoDeparture } from './wayBack';
import { removeAllPhotos, supabaseRemote } from './remote';

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const accountsConfigured = !!(URL_ && KEY);

const AUTO_SYNC_DELAY_MS = 3000;
const PERIODIC_SYNC_MS = 5 * 60 * 1000;
/** Long enough for a photo on a slow connection. */
const REQUEST_TIMEOUT_MS = 2 * 60 * 1000;
/** If the page is still here after this, going back did not work. */
const LEAVE_MS = 3000;

export type SyncStatus = 'idle' | 'syncing' | 'error' | 'offline';

export interface AccountState {
  ready: boolean;
  user: { id: string; email: string | null; provider: string | null } | null;
  status: SyncStatus;
  lastSync: number | null;
  error: string | null;
  /** Signed in from a password-reset link: the user should choose a new password. */
  recovering: boolean;
  /** Signed out because the account no longer exists (deleted on another device). */
  accountDeleted: boolean;
  /** The user came back from an email or Google link, but it did not sign them in. */
  linkProblem: LinkProblem | null;
  /** On Android: a sign-in ended here that did not begin here. This opens the app to finish it, if it began there. */
  finishInApp: string | null;
}

export type LinkProblem = 'expired' | 'other-browser' | 'failed';

let state: AccountState = { ready: !accountsConfigured, user: null, status: 'idle', lastSync: null, error: null, recovering: false, accountDeleted: false, linkProblem: null, finishInApp: null };
const listeners = new Set<() => void>();
function set(patch: Partial<AccountState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const accountState = () => state;

export function useAccount(): AccountState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

let clientP: Promise<SupabaseClient> | null = null;
function client(): Promise<SupabaseClient> {
  if (!accountsConfigured) return Promise.reject(new Error('Accounts are not available in this version.'));
  clientP ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL_ as string, KEY as string, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { fetch: (input, init) => fetchWithTimeout(input, init, REQUEST_TIMEOUT_MS) },
    }),
  );
  return clientP;
}

/** Where Supabase sends the browser back after Google sign-in or an email link. */
const returnUrl = () => `${location.origin}${location.pathname}`;

function userOf(s: Session | null): AccountState['user'] {
  if (!s) return null;
  return { id: s.user.id, email: s.user.email ?? null, provider: (s.user.app_metadata?.provider as string | undefined) ?? null };
}

// ---------------------------------------------------------------- sync scheduling

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Set while signing out or deleting the account: no sync may start (the page reloads afterwards). */
let stopped = false;

const LOCK = 'wm.sync';
/** How long signing out waits for a sync in another tab, e.g. one stuck on a bad connection. */
const LOCK_TIMEOUT_MS = 15_000;
let releaseLock: () => void = () => undefined;

/** Runs [fn] while no other tab syncs, signs out or deletes the account. */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  return navigator.locks ? (navigator.locks.request(LOCK, {}, fn) as Promise<T>) : fn();
}

/**
 * Stops background sync here and in other tabs, and waits for runs in progress, so that none can write or
 * upload afterwards. Lasts until the page reloads, or resumeSync().
 */
async function stopSync() {
  stopped = true;
  clearTimeout(timer);
  await running?.catch(() => undefined);
  if (!navigator.locks) return;
  await new Promise<void>((ready) => {
    const hold = () => {
      ready();
      return new Promise<void>((release) => { releaseLock = release; });
    };
    navigator.locks.request(LOCK, { signal: AbortSignal.timeout(LOCK_TIMEOUT_MS) }, hold).catch(() => ready());
  });
}

function resumeSync() {
  releaseLock();
  stopped = false;
}

export function syncNow(): Promise<void> {
  if (stopped) return running ?? Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    // Without this, a run that ends at once (offline, signed out) would clear `running` before it is assigned,
    // and the finished run would block every later sync.
    await Promise.resolve();
    try {
      do {
        again = false;
        const user = state.user;
        if (!user) return;
        if (!navigator.onLine) {
          set({ status: 'offline' });
          return;
        }
        set({ status: 'syncing', error: null });
        const begun = Date.now();
        try {
          const sb = await client();
          const synced = await exclusive(async () => {
            if (await accountGone(sb)) await leaveDeletedAccount(sb);
            if (!state.user) return false; // or the check found that the session was ended elsewhere
            await runSync(browserLocalSync, supabaseRemote(sb, user.id), user.id);
            return true;
          });
          if (synced) writeJsonValue(KEPT_KEY, begun);
          set(synced ? { status: 'idle', lastSync: Date.now() } : { status: 'idle' });
        } catch (e) {
          set({ status: navigator.onLine ? 'error' : 'offline', error: friendlyError(e) });
        }
      } while (again && !stopped);
    } finally {
      running = null;
    }
  })();
  return running;
}

/** How long a backup waits for a sync in progress. */
const ARRIVE_MS = 60_000;
/** Whether all that is in the account has come to this device once. A new phone gets the clothes little by little. */
export async function allArrived(): Promise<boolean> {
  if (running) await Promise.race([running, new Promise((r) => setTimeout(r, ARRIVE_MS))]);
  if (!state.user) return true;
  const { userId, cursors } = browserLocalSync.state();
  // The profile is pulled last. An account that began on this device has none to pull until the sync after.
  return userId === state.user.id && (state.lastSync != null || cursors.profiles != null);
}

/** Whether the server says that the account no longer exists. Any other failure is left to the sync to report. */
async function accountGone(sb: SupabaseClient) {
  const { error } = await sb.auth.getUser();
  return error?.code === 'user_not_found';
}

/** The account was deleted on another device: sign out here, and keep the wardrobe (it may be the last copy). */
async function leaveDeletedAccount(sb: SupabaseClient) {
  await forgetLocal(true);
  writeJsonValue(KEPT_KEY, null);
  await sb.auth.signOut({ scope: 'local' }).catch(() => undefined);
  set({ user: null, status: 'idle', lastSync: null, error: null, accountDeleted: true });
}

async function hasLocalChanges() {
  return (await browserLocalSync.pending()).length > 0 || profileSyncState().dirty;
}

/** Whether this device holds anything the account of [userId] does not have yet. */
async function hasUnsynced(userId: string) {
  // Records are only marked as changes for an account when its first sync starts.
  if (browserLocalSync.state().userId !== userId && (await allItems()).length > 0) return true;
  return hasLocalChanges();
}

function scheduleSync() {
  if (!state.user) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    void hasLocalChanges().then((yes) => { if (yes) void syncNow(); });
  }, AUTO_SYNC_DELAY_MS);
}

/** Only the kind of problem is taken from the address, never its text: anyone can write a link. */
function linkProblem(back: URLSearchParams): LinkProblem | null {
  if (back.get('error_code') === 'otp_expired') return 'expired';
  if (back.has('error')) return 'failed';
  // Codes only work in the browser that asked for them, e.g. not in the mail app's own browser.
  return back.has('code') ? 'other-browser' : null;
}

/** Whether a sign-in was begun in this browser: only then is there the secret that its code needs. */
function begunHere() {
  try {
    return Object.keys(localStorage).some((k) => k.endsWith('-code-verifier'));
  } catch {
    return true;
  }
}

let started = false;

/** Restores a signed-in session (if any) and starts background sync. Call once at app start. */
export async function startAccount() {
  if (!accountsConfigured || started) return;
  started = true;
  // Read before the client does: it removes them from the address. Errors may come in the hash instead.
  const hash = location.hash ?? '';
  const back = new URLSearchParams(hash.startsWith('#/') || !hash ? location.search : hash.slice(1));
  const steps = takeDeparture();
  const returned = back.has('code') || back.has('error');
  if (!returned) undoDeparture();
  stopped = back.has('code') && !!steps; // the sync starts where this leads
  const code = back.get('code');
  const elsewhere = code != null && !begunHere();
  if (elsewhere) history.replaceState(null, '', location.pathname); // the client would use the code up
  const sb = await client();
  sb.auth.onAuthStateChange((event, session) => {
    const before = state.user?.id;
    set({ user: userOf(session), ready: true, ...(session ? { accountDeleted: false, linkProblem: null } : {}), ...(event === 'PASSWORD_RECOVERY' ? { recovering: true } : {}) });
    if (session && session.user.id !== before) setTimeout(() => void syncNow(), 0);
  });
  const { data } = await sb.auth.getSession();
  set({ user: userOf(data.session), ready: true, linkProblem: data.session ? null : linkProblem(back) });
  if (code != null && (elsewhere || !data.session) && !inApp() && /Android/.test(navigator.userAgent)) set({ finishInApp: appLink(code, `${returnUrl()}#/account`) });
  if (stopped && data.session) {
    // With the same address up to the #, Safari takes this for a move within the page and adds a step.
    history.replaceState(null, '', `${location.pathname}?signed-in`);
    history.go(-steps!); // loads the app anew, signed in
    await new Promise((r) => setTimeout(r, LEAVE_MS));
  }
  stopped = false;
  // Back from Google or an email link: drop ?code=… from the address and show the account screen.
  if (returned) {
    if (steps != null || inApp()) { // the way back is not known: at least Back leads home
      history.replaceState(null, '', `${location.pathname}#/today`);
      history.pushState(null, '', '#/account');
    } else history.replaceState(null, '', `${location.pathname}#/account`);
    dispatchEvent(new HashChangeEvent('hashchange'));
  }
  onChange(scheduleSync);
  addEventListener('online', () => void syncNow());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void syncNow());
  setInterval(() => document.visibilityState === 'visible' && void syncNow(), PERIODIC_SYNC_MS);
  if (state.user) void syncNow();
}

// ---------------------------------------------------------------- sign-in and account actions

/** A readable message for an error from Supabase or the network. */
export function friendlyError(e: unknown): string {
  if (isFull(e)) return DEVICE_FULL;
  const msg = e instanceof Error ? e.message : String(e);
  if (/failed to fetch|networkerror|load failed|network request failed|took too long|timed? ?out/i.test(msg)) {
    return "Couldn't reach the account server. Check your connection and try again.";
  }
  return msg;
}

function fail(error: { message: string } | null) {
  if (error) throw new Error(friendlyError(error));
}

let googleCheck: Promise<boolean> | null = null;

/** Whether the project has Google sign-in switched on (public auth settings). False when offline or unknown. */
export function googleEnabled(): Promise<boolean> {
  if (!accountsConfigured || (inApp() && !canOpenOutside())) return Promise.resolve(false); // Google refuses to sign in inside an app's own page
  googleCheck ??= fetch(`${URL_!.replace(/\/$/, '')}/auth/v1/settings`, { headers: { apikey: KEY! } })
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { external?: { google?: boolean } } | null) => d?.external?.google === true)
    .catch(() => false)
    .then((on) => {
      if (!on) googleCheck = null; // ask again next time the screen opens
      return on;
    });
  return googleCheck;
}

export async function signInWithGoogle() {
  const sb = await client();
  const { data, error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: signedInLink() ?? returnUrl(), skipBrowserRedirect: true } });
  fail(error);
  if (inApp()) return signInOutside(data.url!);
  noteDeparture();
  location.assign(data.url!);
}

/** Creates an account. Returns true if the user must confirm their email address first. */
export async function signUpWithEmail(email: string, password: string): Promise<boolean> {
  const sb = await client();
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: returnUrl() } });
  fail(error);
  return !data.session;
}

export async function signInWithEmail(email: string, password: string) {
  const sb = await client();
  const { error } = await sb.auth.signInWithPassword({ email, password });
  fail(error);
}

export async function sendPasswordReset(email: string) {
  const sb = await client();
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: returnUrl() });
  fail(error);
}

export async function setNewPassword(password: string) {
  const sb = await client();
  const { error } = await sb.auth.updateUser({ password });
  fail(error);
  set({ recovering: false });
}

async function forgetLocal(keepOnDevice: boolean) {
  browserLocalSync.setState({ userId: null, cursors: {} });
  if (!keepOnDevice) {
    await clearAll();
    clearProfile();
    notify(); // other tabs
  }
}

/**
 * Signs out. With [keepOnDevice] false, the wardrobe is also removed from this browser. If that would lose
 * changes that could not be uploaded, nothing happens and it returns false, unless [discardUnsynced] is set.
 * Also returns false if the account turns out to be deleted: then the user is signed out and the wardrobe kept.
 */
export async function signOut(keepOnDevice: boolean, discardUnsynced = false): Promise<boolean> {
  const sb = await client();
  const user = state.user; // the sync may find that the session has ended
  await syncNow().catch(() => undefined); // push the last changes first, above all if the copy here is removed
  if (state.accountDeleted) return false;
  if (!keepOnDevice && !discardUnsynced && user && (await hasUnsynced(user.id))) return false;
  await stopSync();
  const { error } = await sb.auth.signOut({ scope: 'local' });
  // Offline, the session is removed here although telling the server failed: that is still signed out.
  if (error && (await sb.auth.getSession()).data.session) {
    resumeSync();
    fail(error);
  }
  await forgetLocal(keepOnDevice); // first: closing the app now must not leave the wardrobe behind
  set({ user: null, status: 'idle', lastSync: null, error: null });
  location.reload();
  return true;
}

/** Deletes the account, its synced data and photos. With [keepOnDevice], this browser keeps its copy. */
export async function deleteAccount(keepOnDevice: boolean) {
  const sb = await client();
  const user = state.user;
  if (!user) throw new Error('Not signed in.');
  await stopSync(); // a run in progress could upload photos again after they are removed
  try {
    await removeAllPhotos(sb, user.id);
    const { error } = await sb.rpc('delete_account');
    fail(error);
  } catch (e) {
    resumeSync();
    throw e;
  }
  await sb.auth.signOut({ scope: 'local' }).catch(() => undefined);
  await forgetLocal(keepOnDevice); // first: closing the app now must not leave the wardrobe behind
  writeJsonValue(KEPT_KEY, null); // the copy here is the only one again
  set({ user: null, status: 'idle', lastSync: null, error: null });
  location.reload();
}

/** Calls one of the server's functions for the signed-in user. */
export async function callFunction(name: string, body: FormData): Promise<Response> {
  const { data } = await (await client()).auth.getSession();
  if (!data.session) throw new Error('Not signed in');
  return fetchWithTimeout(`${URL_}/functions/v1/${name}`, { method: 'POST', headers: { authorization: `Bearer ${data.session.access_token}`, apikey: KEY! }, body }, REQUEST_TIMEOUT_MS);
}

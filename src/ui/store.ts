// App-wide state: everything in browser storage, reloaded whenever a write notifies.
import { showScreen } from './motion';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ClothingItem, Rating, SavedOutfit, UserProfile, WearEntry } from '../engine/model';
import { allCutouts, allItems, allRatings, allSavedOutfits, allWears, cutoutId, getImage, loadProfile, loadWeather, notify, onChange, saveProfile, setCutout, waitingPhotos, type StoredWeather } from '../data/db';
import { holdReload } from './reload';

let version = 0;
onChange(() => {
  version++;
});
const subscribe = (fn: () => void) => onChange(fn);

export function useVersion() {
  return useSyncExternalStore(subscribe, () => version);
}

export interface AppData {
  /** Bumped every time fresh data has been loaded; use it as the key for derived computations. */
  rev: number;
  loaded: boolean;
  error: string | null;
  /** What is in use: everything is counted and suggested from this. */
  items: ClothingItem[];
  /** That and what is put away: for looking up what was worn or saved. */
  owned: ClothingItem[];
  /** The wish list, newest first. */
  wanted: ClothingItem[];
  saved: SavedOutfit[];
  /** Wear log, newest day first. */
  wears: WearEntry[];
  /** Thumbs up and down on outfits. */
  ratings: Rating[];
  profile: UserProfile;
  weather: StoredWeather;
}

/** The calendar day, noticed at midnight and when the app is opened again after a night in the background. */
function useDay(): string {
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    const look = () => document.visibilityState === 'visible' && setDay(new Date().toDateString());
    const t = setInterval(look, 60_000);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);
  return day;
}

export function useAppData(): AppData {
  const v = useVersion();
  const day = useDay();
  const [data, setData] = useState<AppData>(() => ({
    rev: 0,
    loaded: false,
    error: null,
    items: [],
    owned: [],
    wanted: [],
    saved: [],
    wears: [],
    ratings: [],
    profile: loadProfile(),
    weather: loadWeather(),
  }));
  useEffect(() => {
    let live = true;
    Promise.all([allItems(), allSavedOutfits(), allWears(), allRatings(), allCutouts()])
      .then(([all, saved, wears, ratings, cuts]) => {
        if (!live) return;
        cutouts = cuts;
        prunePhotoUrls(new Set(all.flatMap((i) => [i.imageId, cutoutId(i.imageId)])));
        const owned = all.filter((i) => !i.wanted);
        const items = owned.filter((i) => !i.stored);
        const wanted = all.filter((i) => i.wanted).sort((a, b) => b.createdAt - a.createdAt);
        setData((d) => ({ rev: d.rev + 1, loaded: true, error: null, items, owned, wanted, saved, wears, ratings, profile: loadProfile(), weather: loadWeather() }));
      })
      .catch(() => live && setData((d) => ({ ...d, loaded: true, error: "Couldn't load your wardrobe." })));
    return () => {
      live = false;
    };
  }, [v, day]);
  return data;
}

/** Changes the stored profile. Reads it fresh, so two quick changes never undo each other. */
export const updateProfile = (fn: (p: UserProfile) => UserProfile) => saveProfile(fn(loadProfile()));

// ---------------------------------------------------------------- photo URLs

const urlCache = new Map<string, Promise<string | null>>();
/** The same, once there: a picture seen before is shown at once. */
const loadedUrls = new Map<string, string>();
/** Ids of the cut-outs there are; loaded with the rest of the data. */
let cutouts = new Set<string>();
/** When all photos were replaced at once, and someone asks before the screens have loaded them. */
export async function refreshCutouts() {
  cutouts = await allCutouts();
  // Under the same name there may be another picture now.
  for (const [id, p] of urlCache) {
    if (!id.startsWith(cutoutId(''))) continue;
    void p.then((u) => u && setTimeout(() => URL.revokeObjectURL(u), 1000));
    urlCache.delete(id);
    loadedUrls.delete(id);
  }
  notify();
}
export const hasCutout = (imageId: string) => cutouts.has(cutoutId(imageId));

/** The picture to show for an item at [place], once that comes near: without its background if the user chose that. */
export function usePictureUrl(imageId: string, place: React.RefObject<Element>): { url: string | null; cutout: boolean } {
  const cutout = hasCutout(imageId);
  const id = cutout ? cutoutId(imageId) : imageId;
  const near = useNear(place, loadedUrls.has(id));
  return { url: usePhotoUrl(near ? id : null), cutout };
}

const nearby = new WeakMap<Element, Set<() => void>>();
/** What the browser leaves out while it is off the screen (content-visibility). Safari then sees nothing inside come near. */
const LEFT_OUT = '.grid .thumb, .outfit-card, .sorting li';
let watcher: IntersectionObserver | null = null;
/** Whether an element is, or ever was, about to come into view. Opening hundreds of photos at once stalls a phone. */
function useNear(ref: React.RefObject<Element>, already: boolean): boolean {
  const [near, setNear] = useState(already || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current?.closest(LEFT_OUT) ?? ref.current;
    if (near || !el) return;
    watcher ??= new IntersectionObserver((all) => all.forEach((e) => e.isIntersecting && nearby.get(e.target)?.forEach((f) => f())), { rootMargin: '800px' });
    const w = watcher;
    const all = nearby.get(el) ?? new Set();
    const come = () => setNear(true);
    nearby.set(el, all.add(come));
    w.observe(el);
    return () => {
      all.delete(come);
      if (!all.size) w.unobserve(el);
    };
  }, [ref, near]);
  return near;
}

/** Stores or removes (null) the cut-out of an item's photo. */
export async function changeCutout(imageId: string, cut: Blob | null) {
  const id = cutoutId(imageId);
  const old = urlCache.get(id);
  // Known before it is stored: a screen that looks meanwhile must not find the old one again.
  const url = cut && URL.createObjectURL(cut);
  const show = (p: Promise<string | null> | undefined, u: string | null | undefined) => {
    if (p) urlCache.set(id, p); else urlCache.delete(id);
    if (u) loadedUrls.set(id, u); else loadedUrls.delete(id);
  };
  const before = loadedUrls.get(id);
  show(url ? Promise.resolve(url) : undefined, url);
  try {
    await setCutout(imageId, cut);
  } catch (e) {
    show(old, before);
    if (url) URL.revokeObjectURL(url);
    throw e;
  }
  void old?.then((u) => u && setTimeout(() => URL.revokeObjectURL(u), 1000));
}

export function photoUrl(imageId: string): Promise<string | null> {
  let p = urlCache.get(imageId);
  if (!p) {
    p = getImage(imageId).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => null).then((u) => {
      if (!u) urlCache.delete(imageId); // may still be on its way from the account: look again next time
      else if (urlCache.get(imageId) === p) loadedUrls.set(imageId, u);
      return u;
    });
    urlCache.set(imageId, p);
  }
  return p;
}

/** Frees the photos of items that are gone. */
export function prunePhotoUrls(inUse: Set<string>) {
  const waiting = waitingPhotos();
  for (const [id, p] of urlCache) {
    if (inUse.has(id) || waiting.includes(id)) continue;
    urlCache.delete(id);
    loadedUrls.delete(id);
    void p.then((u) => u && URL.revokeObjectURL(u));
  }
}

export function usePhotoUrl(imageId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (imageId && loadedUrls.get(imageId)) || null);
  const v = useVersion();
  const retry = url == null ? v : -1; // a missing photo is looked up again after every change
  const known = imageId ? urlCache.get(imageId) : null; // another one once its picture was changed
  useEffect(() => {
    let live = true;
    if (!imageId) {
      setUrl(null);
      return;
    }
    photoUrl(imageId).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [imageId, retry, known]);
  return url;
}

// ---------------------------------------------------------------- async computations

export type Async<T> = { state: 'loading' } | { state: 'ready'; value: T; updating: boolean } | { state: 'error'; message: string };

/** Runs `fn` whenever `key` changes; the previous value stays visible (updating) meanwhile. */
export function useAsync<T>(key: string | null, fn: () => Promise<T>, errorMessage: string): [Async<T>, () => void] {
  const [state, setState] = useState<Async<T>>({ state: 'loading' });
  const [retry, setRetry] = useState(0);
  const run = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (key == null) return;
    const id = ++run.current;
    setState((s) => (s.state === 'ready' ? { ...s, updating: true } : { state: 'loading' }));
    fnRef.current().then(
      (value) => id === run.current && setState({ state: 'ready', value, updating: false }),
      () => id === run.current && setState({ state: 'error', message: errorMessage }),
    );
  }, [key, retry, errorMessage]);
  return [state, useCallback(() => setRetry((r) => r + 1), [])];
}

// ---------------------------------------------------------------- toast

export interface ToastAction {
  label: string;
  run: () => void;
}
type ToastFn = (msg: string, action?: ToastAction) => void;
let toastFn: ToastFn = () => {};
export const setToastHandler = (fn: ToastFn) => {
  toastFn = fn;
};
export const toast = (msg: string, action?: ToastAction) => toastFn(msg, action);

// ---------------------------------------------------------------- routing

/** The route encoded in the current location hash, read synchronously (it changes as soon as `go` is called). */
export const currentRoute = (): string[] => (location.hash.replace(/^#\/?/, '') || 'today').split('/');

/** Set while a screen holds unsaved work: called instead of leaving when the user presses the browser's Back. */
let guard: (() => void) | null = null;
/** The next navigation was asked for by the app itself, so the guard does not apply. */
let ownNavigation = false;
let goingBack = false;

/** How far down each screen was when it was left. Coming back returns there; anything else starts at the top. */
const scrolled = new Map<string, number>();
let cameBack = false;
export const scrollFor = (route: string) => (cameBack && scrolled.get(route)) || 0;

/**
 * Protects unsaved work while [active]: the phone's or browser's Back button calls [onLeave] (ask first) instead
 * of leaving, closing the page asks too (not if [light]: there is little to lose), and a new version of the app waits before it reloads.
 */
export function useUnsavedWork(active: boolean, onLeave?: () => void, light = false) {
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const guarded = onLeave != null;
  useEffect(() => {
    if (!active) return;
    const release = holdReload();
    const ask = () => leave.current?.();
    if (guarded) guard = ask;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    if (!light) window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('beforeunload', unload);
      if (guard === ask) guard = null;
      release();
    };
  }, [active, guarded, light]);
}

export function useRoute(): string[] {
  const get = currentRoute;
  const [r, setR] = useState(get);
  const shown = useRef(r.join('/'));
  shown.current = r.join('/');
  useEffect(() => {
    const on = () => {
      if (guard && !ownNavigation && get().join('/') !== shown.current) {
        history.forward(); // stay here, and let the screen ask
        guard();
        return;
      }
      const from = shown.current;
      const next = get();
      const sameScreen = next[0] === from.split('/')[0]; // e.g. another colour in "What if"
      cameBack = !sameScreen && (goingBack || !ownNavigation);
      ownNavigation = goingBack = false;
      if (sameScreen) return setR(next);
      scrolled.set(from, window.scrollY);
      showScreen(from, next.join('/'), cameBack, () => setR(get())); // read then: it may run after another change
    };
    history.scrollRestoration = 'manual';
    window.addEventListener('hashchange', on);
    if (get().join('/') !== shown.current) setR(get()); // it changed before anyone listened (back from an email link)
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}
export const go = (path: string) => {
  if (location.hash !== '#/' + path) ownNavigation = true;
  location.hash = '#/' + path;
};
/** Goes there in place of the current screen, which Back then does not show again. */
export const goInstead = (path: string) => {
  ownNavigation = true;
  history.replaceState(null, '', '#/' + path);
  dispatchEvent(new HashChangeEvent('hashchange'));
};
export const back = (fallback = 'wardrobe') => {
  if (history.length > 1 && sessionStorage.getItem('wm.navigated') === '1') {
    ownNavigation = goingBack = true;
    history.back();
  } else go(fallback);
};

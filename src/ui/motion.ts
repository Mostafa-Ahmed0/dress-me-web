// Movement between screens, and the colour of the room. Everything here is decoration: without support for it, or
// with reduced motion asked for in the system, the app simply switches.
import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { lab } from '../engine/color';
import { dominantColor, type ClothingItem } from '../engine/model';

export type Direction = 'forward' | 'back' | 'tab';
export const TABS = ['today', 'wardrobe', 'plan', 'suggestions', 'profile'];

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function directionOf(from: string, to: string, back: boolean): Direction {
  if (TABS.includes(from) && TABS.includes(to)) return 'tab';
  return back || TABS.includes(to) ? 'back' : 'forward';
}

/** The browser already animated this step itself (the swipe from the edge on an iPhone). */
let shownByBrowser = false;
globalThis.addEventListener?.('popstate', (e) => {
  shownByBrowser = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true;
});

const PATIENCE_MS = 400;
const NAME = 'garment';
const inView = (e: Element) => {
  const b = e.getBoundingClientRect();
  return b.right > 1 && b.left < innerWidth - 1 && b.bottom > 0 && b.top < innerHeight;
};
const thumbOf = (id: string) => [...document.querySelectorAll<HTMLElement>(`:is(.grid, .look) [data-item="${CSS.escape(id)}"] .photo`)].find(inView) ?? null;
/** The picture that is the same garment on both screens: in the wardrobe or an outfit, and on its own page. */
const garment = (route: string, other: string) => {
  if (route.startsWith('item/')) return document.querySelector<HTMLElement>('main .detail-photo');
  return other.startsWith('item/') ? thumbOf(other.slice(5)) : null;
};

/**
 * Safari's engine, also in every other browser on an iPhone. It never gives back the pictures it takes for a view
 * transition: over 100 MB a screen, until it ends the page (measured on GitHub: 0.4 GB, and 7.5 GB after 60 screens).
 */
const keepsPictures = () => navigator.vendor?.startsWith('Apple');
export const SPRING = 'cubic-bezier(.32, .72, 0, 1)'; // --spring in styles.css
/** The content of the new screen moves in, without a picture of the old one. */
function moveIn(direction: Direction) {
  const x = direction === 'forward' ? 24 : direction === 'back' ? -24 : 0;
  document.querySelector('main')?.animate([{ opacity: 0, transform: `translateX(${x}px)` }, { opacity: 1, transform: 'none' }], { duration: x ? 300 : 200, easing: SPRING });
}

/** After a swipe between the tabs, the next screen comes from that side (1: the right). */
let side = 0;
export const slideIn = (from: number) => { side = from; };

/** Shows the next screen with [update]. */
export function showScreen(from: string, to: string, back: boolean, update: () => void) {
  const native = shownByBrowser;
  shownByBrowser = false;
  const tapped = navigator.userActivation?.hasBeenActive ?? true; // not e.g. while opening from an email link
  const swiped = side;
  side = 0;
  if (swiped) {
    flushSync(update);
    return void document.querySelector('.screen')?.animate([{ opacity: 0, transform: `translateX(${swiped * 60}%)` }, { opacity: 1, transform: 'none' }], { duration: 320, easing: SPRING });
  }
  if (from === to || native || !tapped || document.visibilityState !== 'visible' || calm()) return update();
  if (keepsPictures()) {
    flushSync(update);
    return moveIn(directionOf(from, to, back));
  }
  if (!document.startViewTransition) return update();
  const mark = (el: HTMLElement | null) => {
    if (el) el.style.viewTransitionName = NAME;
    return el;
  };
  const first = mark(garment(from, to));
  let second: HTMLElement | null = null;
  document.documentElement.dataset.move = directionOf(from, to, back);
  let done = false;
  const change = () => {
    if (done) return;
    done = true;
    if (first) first.style.viewTransitionName = '';
    flushSync(update);
  };
  const t = document.startViewTransition(() => {
    change();
    second = first && mark(garment(to, from));
  });
  // The browser waits for a picture of the old screen. If that takes too long, the screen comes first.
  setTimeout(() => {
    if (done) return;
    t.skipTransition();
    change();
  }, PATIENCE_MS);
  t.ready.catch(() => undefined); // overtaken by the next one
  t.updateCallbackDone.catch(() => undefined);
  void t.finished.catch(() => undefined).then(() => {
    if (second) second.style.viewTransitionName = '';
  });
}

/** The liveliest main colour of the pieces. */
export function roomColour(items: ClothingItem[]): number | null {
  const main = items.map(dominantColor).filter((c) => c != null);
  return main.length ? main.reduce((a, b) => (lab(b).c > lab(a).c ? b : a)) : null;
}

/** While the screen is open, the background takes a breath of this colour. */
export function useTint(argb: number | null) {
  useEffect(() => {
    if (argb == null) return;
    const { c, h } = lab(argb);
    const root = document.documentElement.style;
    document.documentElement.dataset.tint = '';
    root.setProperty('--hue', h.toFixed(1));
    root.setProperty('--tint', Math.min(1, c / 0.12).toFixed(3));
    return () => {
      delete document.documentElement.dataset.tint;
      root.removeProperty('--hue');
      root.removeProperty('--tint');
    };
  }, [argb]);
}

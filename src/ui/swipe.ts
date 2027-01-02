// Swiping sideways between the tabs (asked for by the user): the screen and the mark in the bar follow the finger.
import { useEffect } from 'react';
import { SPRING, TABS, calm, slideIn } from './motion';
import { go } from './store';

/** So much of the width, or so quick (pixels in a millisecond), and it is the next tab. */
const FAR = 0.25;
const QUICK = 0.35;
const LEAST = 30;
/** Before that it is not clear where the finger goes. */
const SLOP = 10;
/** There the phone's own swipe for Back begins. */
const EDGE = 20;
const LEAVE_MS = 130;

/** The tab one is on after the finger has gone [dx], the last of it at [speed]. */
export function landsOn(at: number, count: number, dx: number, speed: number, width: number): number {
  const way = Math.sign(dx);
  const quick = Math.abs(dx) > LEAST && speed * way > QUICK;
  const far = Math.abs(dx) > width * FAR && speed * way > -QUICK;
  return quick || far ? Math.min(count - 1, Math.max(0, at - way)) : at;
}
/** Whether it can still be scrolled the way the finger goes (1: to the right). */
export const leftToScroll = (e: Pick<Element, 'scrollLeft' | 'scrollWidth' | 'clientWidth'>, way: number) =>
  way > 0 ? e.scrollLeft > 2 : e.scrollLeft < e.scrollWidth - e.clientWidth - 2;

/** What the finger is on needs it itself: a slider, a field, a row of buttons, or outfits of which there are more that way. */
function taken(from: Element, way: number): boolean {
  if (from.closest('input, textarea, select, dialog, .scroll-x')) return true;
  const row = from.closest('.carousel');
  return row != null && leftToScroll(row, way);
}

export function useTabSwipe(tab: string | null) {
  useEffect(() => {
    const at = TABS.indexOf(tab ?? '');
    if (at < 0) return;
    let start: { x: number; y: number; from: Element } | null = null;
    let screen: HTMLElement | null = null; // while it follows
    let dx = 0;
    let speed = 0;
    let last = { x: 0, t: 0 };
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const nav = () => document.querySelector<HTMLElement>('.bottom-nav');
    const mark = (to: number | null) => {
      nav()?.classList.toggle('follows', to != null);
      nav()?.style.setProperty('--at', String(to ?? at));
    };
    const letGo = () => {
      if (screen) {
        screen.style.transform = '';
        if (!calm()) screen.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 300, easing: SPRING });
        mark(null);
      }
      start = screen = null;
    };
    const down = (e: TouchEvent) => {
      if (leaving) return;
      if (e.touches.length > 1) return letGo();
      const { clientX: x, clientY: y } = e.touches[0];
      const from = e.target as Element;
      const bar = nav();
      if (x < EDGE || x > innerWidth - EDGE || !from.closest?.('.screen') || !bar || getComputedStyle(bar).visibility === 'hidden') return; // hidden: several pieces are being selected
      start = { x, y, from };
      last = { x, t: e.timeStamp };
      dx = speed = 0;
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const { clientX: x, clientY: y } = e.touches[0];
      const [right, lower] = [x - start.x, y - start.y];
      if (!screen) {
        if (Math.hypot(right, lower) < SLOP) return;
        if (Math.abs(right) < Math.abs(lower) * 1.5 || taken(start.from, Math.sign(right)) || getSelection()?.isCollapsed === false) return void (start = null);
        screen = start.from.closest<HTMLElement>('.screen');
      }
      if (e.timeStamp - last.t > 40) {
        speed = (x - last.x) / (e.timeStamp - last.t);
        last = { x, t: e.timeStamp };
      }
      const end = (at === 0 && right > 0) || (at === TABS.length - 1 && right < 0);
      dx = end ? right / 5 : right; // nothing there: it gives a little
      if (calm()) return;
      screen!.style.transform = `translateX(${dx}px)`;
      mark(at - dx / innerWidth);
    };
    const up = (e: TouchEvent) => {
      if (!start || !screen) return void (start = null);
      if (e.timeStamp - last.t > 120) speed = 0; // it rested before it was lifted
      const to = landsOn(at, TABS.length, dx, speed, innerWidth);
      if (to === at) return letGo();
      const way = Math.sign(to - at);
      if (calm()) {
        start = screen = null;
        return go(TABS[to]);
      }
      screen.animate([{ transform: `translateX(${dx}px)` }, { transform: `translateX(${-way * 60}%)`, opacity: 0 }], { duration: LEAVE_MS, easing: 'ease-out', fill: 'forwards' });
      nav()?.classList.remove('follows');
      nav()?.style.setProperty('--at', String(to));
      start = screen = null;
      leaving = setTimeout(() => {
        slideIn(way);
        go(TABS[to]);
      }, LEAVE_MS);
    };
    const on = { passive: true } as const;
    document.addEventListener('touchstart', down, on);
    document.addEventListener('touchmove', move, on);
    document.addEventListener('touchend', up, on);
    document.addEventListener('touchcancel', letGo, on);
    return () => {
      clearTimeout(leaving);
      document.removeEventListener('touchstart', down);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', up);
      document.removeEventListener('touchcancel', letGo);
    };
  }, [tab]);
}

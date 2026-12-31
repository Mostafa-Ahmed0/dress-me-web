// Google's sign-in pages open in place of the app and stay in the browser's history: Back would lead into them.
// So the app notes where it was, and once signed in returns there by going back, which leaves those pages ahead.
const KEY = 'wm.signInFrom';
/** Browsers keep no more steps than this, and from then on the length says nothing. */
const MOST_STEPS = 50;

/** Before leaving. The extra step makes the length of the history tell where one is: it drops what was ahead. */
export function noteDeparture() {
  history.pushState({ leftToSignIn: true }, '', location.href);
  try {
    localStorage.setItem(KEY, String(history.length));
  } catch {
    /* then Back leads home instead */
  }
  // A page brought back from memory does not know what happened meanwhile.
  window.addEventListener('pageshow', (e) => e.persisted && location.reload(), { once: true });
}

/** How many steps to go back to where [noted] was taken, or 0 if that cannot be told. */
export function stepsBack(noted: number, length: number): number {
  return noted > 1 && length > noted && length < MOST_STEPS ? length - noted + 1 : 0;
}

/** When the app starts: null if no sign-in had been begun, else the steps back to where it was. */
export function takeDeparture(): number | null {
  try {
    const noted = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    return noted == null ? null : stepsBack(Number(noted), history.length);
  } catch {
    return null;
  }
}

/** Back from Google without having signed in: the extra step goes. */
export function undoDeparture() {
  if ((globalThis.history?.state as { leftToSignIn?: boolean } | null)?.leftToSignIn) history.back();
}

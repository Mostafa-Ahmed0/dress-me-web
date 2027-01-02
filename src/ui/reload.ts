// A new version of the app reloads the page. While something unsaved is open (reviewing photos, editing an
// item, importing a backup) that would lose it, so the reload waits until every hold is released.
let holds = 0;
let waiting: (() => void) | null = null;

/** Postpones reloads until the returned function is called. */
export function holdReload(): () => void {
  let held = true;
  holds++;
  return () => {
    if (!held) return;
    held = false;
    holds--;
    if (holds === 0 && waiting) {
      const reload = waiting;
      waiting = null;
      reload();
    }
  };
}

/** Reloads the page now, or as soon as nothing unsaved is open. */
export function reloadWhenSafe(reload: () => void = () => location.reload()) {
  if (holds === 0) reload();
  else waiting = reload;
}

const TRY_AGAIN_MS = 2000;
/** A photo that was chosen still has to be opened; from then on its screen holds the reload itself. */
const OPENING_MS = 20_000;
/** Some browsers do not tell that nothing was chosen. */
const PICKING_MS = 10 * 60_000;
let pickingUntil = 0;
/** Knows when the camera or the gallery is open: the app is in the background then, and comes back with a photo. */
export function watchPicking(page: Document = document) {
  const until = (ms: number) => (e: Event) => {
    if ((e.target as HTMLInputElement | null)?.type === 'file') pickingUntil = Date.now() + ms;
  };
  page.addEventListener('click', until(PICKING_MS), true);
  page.addEventListener('change', until(OPENING_MS), true);
  page.addEventListener('cancel', until(0), true);
}
const busy = (page: Document) =>
  Date.now() < pickingUntil || page.querySelector('dialog[open], .snackbar.show') != null || page.activeElement?.matches('input, textarea, select') === true;
/** Lets a new version take over ([go] reloads the page) once nothing is held, open or being typed. */
export function updateWhenIdle(go: () => void, page: Document = document) {
  reloadWhenSafe(() => (busy(page) ? void setTimeout(() => updateWhenIdle(go, page), TRY_AGAIN_MS) : go()));
}

const LOOK_EVERY_MS = 5 * 60_000;
/** Looks for a new version on coming back to the app. The browser itself only does so when the page loads. */
export function updateOnReturn(app: { update(): Promise<unknown> }, page: Document = document, now = Date.now) {
  let last = now();
  page.addEventListener('visibilitychange', () => {
    if (page.visibilityState !== 'visible' || now() - last < LOOK_EVERY_MS) return;
    last = now();
    app.update().catch(() => undefined); // offline: the next time
  });
}

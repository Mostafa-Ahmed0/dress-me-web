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

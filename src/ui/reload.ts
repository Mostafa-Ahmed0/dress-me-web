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

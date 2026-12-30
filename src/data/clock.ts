// The clock for edit times (modifiedAt). Sync keeps the newest edit, so a device whose clock runs behind
// would lose its edits. Each sync measures the difference to the server's clock (rpc server_time) and
// edits are stamped with Date.now() plus that offset. Kept in localStorage so offline edits use it too.
const KEY = 'wm.clockOffset';

function stored(): number {
  try {
    return Number(globalThis.localStorage?.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

let offset = stored();

/** Now, corrected by the last measured offset to the server's clock (ms since the epoch). */
export function editClock(): number {
  return Date.now() + offset;
}

/**
 * The time for an edit of a record last changed at [previous]: now, but always after that change. Without
 * this, an edit made after the clock was corrected backwards would look older than the record and be lost.
 */
export function nextEditTime(previous: number | undefined | null, now = editClock()): number {
  return Math.max(now, (previous ?? 0) + 1);
}

export function clockOffset(): number {
  return offset;
}

/** Offsets under a second are network noise and are ignored. */
export function setClockOffset(ms: number): void {
  offset = Math.abs(ms) < 1000 ? 0 : Math.round(ms);
  try {
    globalThis.localStorage?.setItem(KEY, String(offset));
  } catch {
    // storage unavailable: the offset still applies for this session
  }
}

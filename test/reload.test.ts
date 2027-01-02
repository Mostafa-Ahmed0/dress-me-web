// An app that is only ever put aside and taken up again never loads its page anew, and would keep an old version for days.
import { describe, expect, it, vi } from 'vitest';
import { updateOnReturn, updateWhenIdle, watchPicking } from '../src/ui/reload';

describe('a new version', () => {
  it('is looked for on coming back to the app, but not at every glance', async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const update = vi.fn(() => Promise.reject(new Error('offline')));
    let now = 0;
    updateOnReturn({ update }, page as unknown as Document, () => now);
    const turn = (to: string, ms: number) => {
      now += ms;
      page.visibilityState = to;
      page.dispatchEvent(new Event('visibilitychange'));
    };
    turn('hidden', 60 * 60_000);
    expect(update).toHaveBeenCalledTimes(0);
    turn('visible', 0);
    expect(update).toHaveBeenCalledTimes(1);
    turn('hidden', 1000);
    turn('visible', 1000);
    expect(update).toHaveBeenCalledTimes(1);
    turn('visible', 5 * 60_000);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('takes over when no sheet or message is open, nothing is typed and no photo is being chosen', () => {
    vi.useFakeTimers();
    let open: string[] = ['dialog[open]'];
    const page = Object.assign(new EventTarget(), { querySelector: (q: string) => (open.some((o) => q.includes(o)) ? {} : null), activeElement: null as unknown });
    const go = vi.fn();
    updateWhenIdle(go, page as unknown as Document);
    vi.advanceTimersByTime(60_000);
    expect(go).not.toHaveBeenCalled();
    open = [];
    page.activeElement = { matches: (q: string) => q.includes('input') };
    vi.advanceTimersByTime(60_000);
    expect(go).not.toHaveBeenCalled();
    page.activeElement = null;
    vi.advanceTimersByTime(2_000);
    expect(go).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(go).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it('waits for the camera or the gallery, and until the photo is opened', () => {
    vi.useFakeTimers();
    class Input extends EventTarget { type = 'file'; }
    const page = Object.assign(new EventTarget(), { querySelector: () => null, activeElement: null });
    const on = (type: string) => page.dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: new Input() }));
    watchPicking(page as unknown as Document);
    const go = vi.fn();
    on('click');
    updateWhenIdle(go, page as unknown as Document);
    vi.advanceTimersByTime(60_000);
    on('change');
    vi.advanceTimersByTime(10_000);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(15_000);
    expect(go).toHaveBeenCalledTimes(1);
    on('click');
    on('cancel');
    updateWhenIdle(go, page as unknown as Document);
    expect(go).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

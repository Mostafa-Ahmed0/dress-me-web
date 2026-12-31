// An app that is only ever put aside and taken up again never loads its page anew, and would keep an old version for days.
import { describe, expect, it, vi } from 'vitest';
import { updateOnReturn } from '../src/ui/reload';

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
});

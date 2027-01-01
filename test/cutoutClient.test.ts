// The background model takes a lot of memory, so its worker ends when there is nothing more to do.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: (e: { data: unknown }) => void = () => undefined;
  onerror: () => void = () => undefined;
  asked: { id: number }[] = [];
  terminate = vi.fn();
  constructor() { FakeWorker.made.push(this); }
  postMessage(m: { id: number }) { this.asked.push(m); }
  answer(n: number) { this.onmessage({ data: { id: this.asked[n].id, answer: null } }); }
}

describe('the worker that removes backgrounds', () => {
  let client: typeof import('../src/image/cutoutClient');
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    FakeWorker.made = [];
    vi.stubGlobal('Worker', FakeWorker);
    client = await import('../src/image/cutoutClient');
  });
  afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));
  const photo = new Blob(['x']);

  it('ends half a minute after the last photo, and starts again for the next', async () => {
    const first = client.cutOut(photo);
    const [w] = FakeWorker.made;
    w.answer(0);
    await first;
    vi.advanceTimersByTime(29_000);
    expect(w.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(w.terminate).toHaveBeenCalledOnce();
    const next = client.guess(photo);
    expect(FakeWorker.made).toHaveLength(2);
    FakeWorker.made[1].answer(0);
    expect(await next).toBeNull();
  });
  it('does not end while a photo is being worked on, however long it takes', async () => {
    const first = client.cutOut(photo);
    const [w] = FakeWorker.made;
    w.answer(0);
    await first;
    vi.advanceTimersByTime(20_000);
    const slow = client.cutOut(photo);
    vi.advanceTimersByTime(120_000);
    expect(w.terminate).not.toHaveBeenCalled();
    w.answer(1);
    expect(await slow).toBeNull();
    expect(FakeWorker.made).toHaveLength(1);
  });
});

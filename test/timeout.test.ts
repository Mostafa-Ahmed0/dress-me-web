// A connection that hangs must end in an error the user can act on, not in an endless spinner.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithTimeout } from '../src/data/fetch';
import { WeatherServiceError, searchCities } from '../src/data/weather';

/** A server that never answers. */
const hangs = (_url: unknown, init?: RequestInit) =>
  new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));

afterEach(() => vi.unstubAllGlobals());

describe('requests that hang', () => {
  it('end after the time limit', async () => {
    vi.stubGlobal('fetch', hangs);
    await expect(fetchWithTimeout('https://example.test', {}, 10)).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('can still be cancelled by the caller', async () => {
    vi.stubGlobal('fetch', hangs);
    const c = new AbortController();
    const p = fetchWithTimeout('https://example.test', { signal: c.signal }, 10_000);
    c.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('are reported as the weather service not answering', async () => {
    vi.stubGlobal('navigator', { language: 'en' });
    vi.stubGlobal('fetch', async () => { throw new DOMException('timed out', 'TimeoutError'); });
    await expect(searchCities('Cairo')).rejects.toBeInstanceOf(WeatherServiceError);
  });
});

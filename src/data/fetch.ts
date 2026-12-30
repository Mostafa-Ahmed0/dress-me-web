/** fetch() that gives up after [ms]: a connection that hangs would otherwise never end. */
export function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, ms: number): Promise<Response> {
  const limit = new AbortController();
  const stop = () => limit.abort(init.signal!.reason);
  if (init.signal?.aborted) stop();
  init.signal?.addEventListener('abort', stop);
  // The limit covers the answer's body too, so the timer keeps running; aborting a finished request does nothing.
  setTimeout(() => {
    init.signal?.removeEventListener('abort', stop);
    limit.abort(new DOMException('The request took too long', 'TimeoutError'));
  }, ms);
  return fetch(input, { ...init, signal: limit.signal });
}

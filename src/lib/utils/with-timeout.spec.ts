import { withTimeout } from './with-timeout';
import { NFError } from 'lib/core/native-federation.error';

const URL = 'http://my.service/remoteEntry.json';

describe('withTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // As fetch does: pending until the signal aborts, then rejecting with the signal's own reason.
  const stall = (signal?: AbortSignal) =>
    new Promise<never>((_, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason))
    );

  const expectTimeout = async (run: (signal?: AbortSignal) => Promise<unknown>) => {
    const settled = vi.fn();
    const result = withTimeout(URL, 500, run).catch((e: unknown) => {
      settled();
      return e;
    });

    await vi.advanceTimersByTimeAsync(499);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(settled).toHaveBeenCalled();
    expect(await result).toEqual(new NFError(`Fetch of '${URL}' timed out after 500 ms`));
  };

  it('rejects when the headers never arrive', () => expectTimeout(stall));

  it('rejects when the body never ends', () =>
    expectTimeout(signal => Promise.resolve().then(() => stall(signal))));

  // A patched fetch may drop its second argument.
  it('rejects when run ignores the signal', () => expectTimeout(() => new Promise(() => {})));

  it('aborts the signal once the time is up', async () => {
    let signal: AbortSignal | undefined;
    const result = withTimeout(URL, 500, s => stall((signal = s))).catch(() => {});

    expect(signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    await result;

    expect(signal!.aborted).toBe(true);
  });

  it('passes on the result and the error of run, and clears its timer', async () => {
    const error = new Error('404');

    await expect(withTimeout(URL, 500, async () => 'body')).resolves.toBe('body');
    await expect(withTimeout(URL, 500, () => Promise.reject(error))).rejects.toBe(error);

    expect(vi.getTimerCount()).toBe(0);
  });

  // The timer would otherwise reject a promise nobody handles, which ends a Node process.
  it('leaves no timer behind when run throws', () => {
    expect(() =>
      withTimeout(URL, 500, () => {
        throw new TypeError('fetch is not a function');
      })
    ).toThrow(TypeError);

    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([0, -1, NaN, Infinity, 2 ** 31])('sets no limit for %s', async ms => {
    const run = vi.fn(async (_?: AbortSignal) => 'body');

    const result = withTimeout(URL, ms, run);

    expect(vi.getTimerCount()).toBe(0);
    expect(run.mock.calls[0]![0]).toBeUndefined();
    await expect(result).resolves.toBe('body');
  });

  it('still limits at the longest delay a timer takes', async () => {
    const result = withTimeout(URL, 2 ** 31 - 1, async () => 'body');

    expect(vi.getTimerCount()).toBe(1);
    await result;
  });
});

import { NFError } from 'lib/core/native-federation.error';

// setTimeout fires at once for a longer delay.
const MAX_MS = 2 ** 31 - 1;

export const withTimeout = <T>(
  url: string,
  ms: number,
  run: (signal?: AbortSignal) => Promise<T>
): Promise<T> => {
  if (!(ms > 0 && ms <= MAX_MS)) return run();

  const controller = new AbortController();
  const running = run(controller.signal);
  let timer: ReturnType<typeof setTimeout>;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Before the abort, whose own error would win the race.
      reject(new NFError(`Fetch of '${url}' timed out after ${ms} ms`));
      controller.abort();
    }, ms);
  });
  return Promise.race([running, expired]).finally(() => clearTimeout(timer));
};

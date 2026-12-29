import { NFError } from 'lib/core/native-federation.error';
import type { HostOptions } from 'lib/core/2.app/config/host.contract';
import type { LogHandler } from 'lib/core/2.app/config/log.contract';
import type { ForProvidingRemoteEntries } from 'lib/core/2.app/driving-ports/for-providing-remote-entries.port';

/** Specifier → module namespace object to bridge into remotes (the host's own instances). */
export type HostInstanceMap = Record<string, object>;

export type HostInstancesOption = {
  /**
   * Returns the host's instance of a shared singleton, or `undefined` to leave it to the import map.
   *
   * Define it in the host's own entry: an `import()` resolves from the file it is written in.
   */
  load: (specifier: string) => object | undefined | Promise<object | undefined>;
};

type Deps = {
  remoteEntryProvider: ForProvidingRemoteEntries;
  hostRemoteEntry: HostOptions['hostRemoteEntry'];
  cacheTag?: string;
  log: LogHandler;
};

// JavaScript callers get no type error, and the default logger would hide a warning.
const assertSupported = (option: HostInstancesOption): void => {
  if (typeof option.load !== 'function') {
    throw new NFError(
      "hostInstances needs a 'load' function from the host's own entry, e.g. { load: s => import(s) }. 'all' and a map of instances were removed in 5.0, see docs/migration-v5.md."
    );
  }
  if ('include' in option || 'exclude' in option) {
    throw new NFError(
      "hostInstances no longer supports 'include' and 'exclude': return undefined from 'load' for a package you don't want to bridge."
    );
  }
};

/**
 * Load the host's instance of each shared singleton in its remoteEntry.
 *
 * A specifier that fails to load is skipped with a warning rather than aborting init: the remote falls
 * back to the import map for it.
 */
export const resolveHostInstances = async (
  option: HostInstancesOption | undefined,
  deps: Deps
): Promise<HostInstanceMap | undefined> => {
  if (!option) return undefined;
  assertSupported(option);

  const { hostRemoteEntry } = deps;
  if (!hostRemoteEntry) {
    throw new NFError(
      'hostInstances needs a hostRemoteEntry: it bridges the shared singletons that entry lists.'
    );
  }

  const url = typeof hostRemoteEntry === 'string' ? hostRemoteEntry : hostRemoteEntry.url;
  const integrity = typeof hostRemoteEntry === 'string' ? undefined : hostRemoteEntry.integrity;
  const entry = await deps.remoteEntryProvider.provide(url, { integrity, cacheTag: deps.cacheTag });

  const specifiers = new Set(
    (entry.shared ?? []).filter(s => s.singleton).flatMap(s => Object.keys(s.entries))
  );

  const map: HostInstanceMap = {};
  for (const specifier of specifiers) {
    try {
      const instance = await option.load(specifier);
      if (instance === undefined) continue;
      if (Object(instance) !== instance) throw new Error(`load returned ${instance}`);
      map[specifier] = instance;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      deps.log.warn(
        0,
        `[native-federation] hostInstances: could not load '${specifier}' from the host realm; skipping (${msg})`
      );
    }
  }

  deps.log.debug(
    0,
    `[native-federation] hostInstances bridged: ${Object.keys(map).join(', ') || '(none)'}`
  );
  return map;
};

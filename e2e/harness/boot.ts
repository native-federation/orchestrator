import { initFederation } from 'lib/core/init-federation';
import { localStorageEntry, sessionStorageEntry } from 'lib/core/4.config/storage';
import { useShimImportMap } from 'lib/core/4.config/import-map';
import type { FederationManifest } from 'lib/core/1.domain';
import type { NFOptions } from 'lib/core/2.app/config/config.contract';
import type { NativeFederationResult } from 'lib/core/init-federation.contract';
import { convertV4RemoteEntry } from 'lib/v4/convert-v4-remote-entry';

/**
 * Runs in the page. Nothing here substitutes for a part of the library: the import map is applied by
 * the library's own `replaceInDOM`, modules are loaded by its own `loadModuleFn`, storage is real
 * `sessionStorage` or `localStorage`. The injected options only make a run observable and isolated
 * (logger, log level, storage namespace) or are set by a test on purpose.
 */

export type BootOptions = {
  namespace?: string;
  /** Serve this URL as the host remote entry (`hostRemoteEntry`). */
  host?: string;
  profile?: Record<string, unknown>;
  strict?: Record<string, unknown>;
  /** Route the import map through es-module-shims in shim mode instead of a native import map. */
  shim?: boolean;
  manifestUrl?: string;
  /** Convert remotes built with Native Federation 4 (`convertLegacyRemoteEntryFn`). */
  v4?: boolean;
  fetchTimeoutMs?: number;
  /** Code from the docs that calls `initFederation(manifest, …)` itself and defines `nf` and the `load` to use. */
  snippet?: string;
  /** Keep the cache in `localStorage`, which every tab shares. `writes` and `storage` only see `sessionStorage`. */
  local?: boolean;
};

export type Session = {
  warns: string[];
  debugs: string[];
  errors: string[];
  /** `sessionStorage.setItem` calls, so a spec can assert a warm init writes nothing. */
  writes: string[];
};

const session: Session = { warns: [], debugs: [], errors: [], writes: [] };

const write = sessionStorage.setItem.bind(sessionStorage);
sessionStorage.setItem = (key: string, value: string) => {
  session.writes.push(key);
  write(key, value);
};

let app: NativeFederationResult | undefined;

const options = (o: BootOptions) => ({
  storage: o.local ? localStorageEntry : sessionStorageEntry,
  storageNamespace: o.namespace ?? 'e2e',
  logger: {
    debug: (_step: number, msg: string) => session.debugs.push(msg),
    warn: (_step: number, msg: string) => session.warns.push(msg),
    error: (_step: number, msg: string) => session.errors.push(msg),
  },
  logLevel: 'debug' as const,
  ...(o.shim ? useShimImportMap({ shimMode: true }) : {}),
  ...(o.profile ? { profile: o.profile } : {}),
  ...(o.strict ? { strict: o.strict } : {}),
  ...(o.host ? { hostRemoteEntry: o.host } : {}),
  ...(o.fetchTimeoutMs === undefined ? {} : { fetchTimeoutMs: o.fetchTimeoutMs }),
  ...(o.v4 ? { convertLegacyRemoteEntryFn: convertV4RemoteEntry } : {}),
});

const runSnippet = async (code: string, manifest: string | FederationManifest, o: BootOptions) => {
  const AsyncFunction = (async () => {}).constructor as FunctionConstructor;
  const init = (m: string | FederationManifest, own: NFOptions) =>
    initFederation(m, { ...options(o), ...own });
  const { nf, load } = await AsyncFunction(
    'initFederation',
    'manifest',
    `${code}\nreturn { nf, load };`
  )(init, manifest);
  return { ...nf, loadRemoteModule: load } as NativeFederationResult;
};

const api = {
  session: () => session,

  init: async (manifest: FederationManifest, o: BootOptions = {}) => {
    session.writes.length = 0;
    const source = o.manifestUrl ?? manifest;
    app = await (o.snippet ? runSnippet(o.snippet, source, o) : initFederation(source, options(o)));
    return session;
  },

  initRemoteEntry: async (url: string) => {
    session.writes.length = 0;
    await app!.initRemoteEntry(url);
    return session;
  },

  /** Every import map the library has put in the DOM, in order — the artefact the browser reads. */
  maps: (shim = false) =>
    Array.from(
      document.head.querySelectorAll(`script[type="${shim ? 'importmap-shim' : 'importmap'}"]`)
    ).map(script => JSON.parse(script.textContent ?? '{}')),

  /**
   * Load a remote's exposed module through the library. The module statically imports every
   * entrypoint its remoteEntry declared, so this both proves resolvability and reports which build
   * each specifier resolved to.
   */
  load: async (remoteName: string, exposedModule: string) => {
    const module = await app!.loadRemoteModule<{ remote: string; seen: Record<string, string> }>(
      remoteName,
      exposedModule
    );
    return { remote: module.remote, seen: module.seen };
  },

  /** Load a remote's exposed module and run its `lazy()`, which imports its lazy chunks. */
  lazy: async (remoteName: string, exposedModule: string) => {
    const module = await app!.loadRemoteModule<{ lazy: () => Promise<string[]> }>(
      remoteName,
      exposedModule
    );
    return module.lazy();
  },

  /**
   * Resolve one bare specifier from inside a given origin — the raw import-map question, for
   * specifiers no remote statically imports. Served by the harness as a module at `<scope>__probe/…`,
   * so the browser applies that scope's mappings exactly as it would for the remote's own code.
   */
  resolve: async (specifier: string, scopeUrl: string, shim = false) => {
    const url = `${scopeUrl}__probe/${encodeURIComponent(specifier)}.js`;
    const load = shim
      ? (globalThis as unknown as { importShim: (u: string) => Promise<{ __id: string }> })
          .importShim
      : (u: string) => import(/* @vite-ignore */ u);
    try {
      return (await load(url)).__id as string;
    } catch (e) {
      return `UNRESOLVED: ${e instanceof Error ? e.message : String(e)}`;
    }
  },

  preload: (remoteName: string, exposedModule: string) =>
    app!.preloadRemoteModule(remoteName, exposedModule),

  links: () =>
    Array.from(document.querySelectorAll('link[rel^="modulepreload"]')).map(link => ({
      rel: (link as HTMLLinkElement).rel,
      href: (link as HTMLLinkElement).href,
      head: link.parentNode === document.head,
      afterMap: Array.from(document.querySelectorAll('script[type^="importmap"]')).some(
        map => map.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING
      ),
    })),

  graph: (namespace: string) =>
    globalThis.__NF_ORCHESTRATOR__!.storage[namespace]!.loadImportGraph!(),

  /** Per file that ran, what the browser says its imports resolve to: `[static, dynamic]`. */
  resolved: () =>
    Object.fromEntries(
      Object.entries(
        (globalThis as { __nfResolved?: Record<string, () => string[][]> }).__nfResolved ?? {}
      ).map(([url, imports]) => [url, imports()])
    ),

  /** Every external file the page evaluated, in order, with the build it came from. */
  copies: () => (globalThis as { __nfCopies?: Array<Record<string, unknown>> }).__nfCopies ?? [],

  storage: () => ({ ...sessionStorage }) as Record<string, string>,
};

(globalThis as unknown as { __nfe2e: typeof api }).__nfe2e = api;

export type BootApi = typeof api;

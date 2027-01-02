[< back](./../README.md)

# native-federation configuration

The `@softarc/native-federation-orchestrator` library supports a multitude of different configuration settings. The configuration objects are intended to provide more fine-grained control over the behavior of the `@softarc/native-federation-orchestrator` library.

The configuration is divided into 5 sections

1. [Host related configuration](#hostConfig)
2. [ImportMap implementations and polyfilling](#importMapConfig)
3. [Logging](#loggingConfig)
4. [Modes (strictness and external resolving settings)](#modeConfig)
5. [Storage](#storageConfig)

## <a id="hostConfig"></a> 1. Host configuration

The `hostRemoteEntry` configuration is meant for adding a host remoteEntry file which receives priority when the version to share is chosen. That is, when an external version is defined in the host remoteEntry.json file, it will be guaranteed the shared version. The goal of the cachetag is to avoid caching the remoteEntry.json file.

```javascript
export type HostOptions = {
    hostRemoteEntry?: string | false | {
        name?: string,
        url: string,
        cacheTag?: string,
        integrity?: string
    },
    manifestIntegrity?: string
}
```

### Options:

| Option            | Default     | Description                                                                                                                                                                                          |
| ----------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| hostRemoteEntry   | `false`     | Allows for the inclusion of a host remoteEntry.json file. The optional `integrity` field pins the host's remoteEntry.json against an SRI hash (see [Security](./security.md#subresource-integrity)). |
| manifestIntegrity | `undefined` | SRI hash for the manifest URL passed as the first argument to `initFederation`. When set, the orchestrator verifies the manifest bytes before parsing.                                               |

### Example

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';

initFederation('http://example.org/manifest.json', {
  hostRemoteEntry: { url: './remoteEntry.json' },
});
```

### Pinning resources with integrity

Manifest entries, the manifest URL itself, and the host remoteEntry can each carry an SRI hash. Verification is opt-in per resource — entries without a hash are fetched unverified, matching the semantics of `<script integrity="…">`.

```javascript
initFederation('http://example.org/manifest.json', {
  manifestIntegrity: 'sha384-…',
  hostRemoteEntry: {
    url: './host-remoteEntry.json',
    integrity: 'sha384-…',
  },
});
```

Per-remote pinning lives in the manifest itself — entries can be either the existing string form or a `{ url, integrity }` object:

```json
{
  "team/mfe1": "https://mfe1.example.org/remoteEntry.json",
  "team/mfe2": {
    "url": "https://mfe2.example.org/remoteEntry.json",
    "integrity": "sha384-…"
  }
}
```

> See [Security & Subresource Integrity](./security.md#subresource-integrity) for the full trust chain (manifest → remoteEntry.json → modules) and the supported hash algorithms.

## <a id="importMapConfig"></a> 2. ImportMap configuration

The native-federation library uses importmaps under the hood for module resolving. Since importmaps are a [relatively new feature of browsers](https://caniuse.com/import-maps), it might be a good idea to use a polyfill that is guaranteed to work, also in older browsers. There are 2 options supported: default and [es-module-shims](https://www.npmjs.com/package/es-module-shims/v/1.0.1).

```javascript
export type ImportMapOptions = {
    loadModuleFn?: (url: string) => Promise<unknown>
    setImportMapFn?: (importMap: ImportMap, opts?: { override?: boolean }) => Promise<ImportMap>
    reloadBrowserFn?: () => void
    preloadModulesFn?: (urls: string[]) => void
    trustedTypesPolicyName?: string | false
}
```

### Options:

| Option                 | Default                             | Description                                                                                                                                                                                                                                   |
| ---------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| setImportMapFn         | `replaceInDOM("importmap")`         | The function that adds the importmap to the host, by default this is the DOM.                                                                                                                                                                 |
| loadModuleFn           | `url => import(url)`                | This function can mock or alter the 'import' function, necessary for libraries that shim the import function.                                                                                                                                 |
| reloadBrowserFn        | `() => {window.location.reload();}` | This function can mock or alter the "reload browser" behavior that is triggered when SSE is enabled and an user rebuilds a remote.                                                                                                            |
| preloadModulesFn       | `preloadInDOM("modulepreload")`     | Receives the URLs to fetch ahead of their import, see [Preloading](#preloading). Supplying `loadModuleFn` turns the default off; pass `preloadModulesFn` as well to keep it.                                                                  |
| trustedTypesPolicyName | `"nfo"`                             | Name of the [Trusted Types](./security.md) policy that wraps import-map content and dynamic-import URLs in the default `setImportMapFn` and `loadModuleFn`. Pass `false` to opt out. No effect on browsers that do not support Trusted Types. |

### Example

```javascript
import 'es-module-shims';
import { initFederation } from '@softarc/native-federation-orchestrator';
import { useShimImportMap, useDefaultImportMap, replaceInDOM } from '@softarc/native-federation-orchestrator/options';

initFederation('http://example.org/manifest.json', {
  // Option 1: Using es-module-shims
  ...useShimImportMap({ shimMode: true }),

  // Option 2: Using the default importmap
  ...useDefaultImportMap(),

  // Option 3: Custom properties
  loadModuleFn: (url: string) => { return customImport(url); },
  setImportMapFn: replaceInDOM('<importmap-type>'),

  // Option 4: rename the Trusted Types policy to match a stricter CSP allowlist.
  // This reaches the default import map only; pass it to a preset instead: useShimImportMap(cfg, 'my-app-nfo')
  trustedTypesPolicyName: 'my-app-nfo',
});
```

> See [Security — Trusted Types](./security.md#trusted-types) for the recommended CSP header and how the orchestrator interacts with a host-defined policy.

### <a id="preloading"></a> Preloading

A browser finds a module's imports only after it has fetched and parsed it, so a first load is a chain of
requests. The orchestrator shortens it by handing `preloadModulesFn` the files that are certain to be needed:

- **On `loadRemoteModule`**, the chunks the exposed module imports statically, in the same tick as its import.
  The module itself is not included: its import requests it already.
- **On `preloadRemoteModule(remote, exposedModule)`**, called by the app, for example on hover or when a route
  is about to open: the exposed module and its chunks. It never rejects; a module it cannot find is logged at
  debug level.
- **After the import map is committed**, at init and after `initRemoteEntry`, every shared external whose served
  copy was built with `preload: true` (a per-package option of the federation config): its entry files, and
  the `eager` chunks of its bundle. Only the copy the import map serves counts: a flag on a copy that
  lost version resolution does nothing.
  A non-singleton package keeps a copy per remote, and each is served, so marking it fetches every remote's
  copy at init.

The lists come from `remoteEntry.json`: `shared[].preload`, and the `eager` and
`exposes` lists of the root [`chunks`](./architecture.md#chunks).
Chunks the owner loads lazily are not in those lists and are left to its own `import()`: a library that splits languages, themes or diagrams into lazy chunks
preloads none of them. A remote built without those fields is simply not preloaded. Nothing is preloaded before
the map that resolves it is in place, and a failed `initRemoteEntry` preloads nothing.

Call `preloadRemoteModule` under the same rule as `loadRemoteModule`: once every remote the module imports is
initialized. The browser fixes a preloaded file's imports at that moment, so a module that imports another
remote's exposed module by name, preloaded before `initRemoteEntry` adds that remote, fails to load later.

The same URLs may arrive more than once, for example on every visit to a route, so a custom `preloadModulesFn`
must not mind repeats. A preload that throws is logged at debug level and never fails the load.

In shim mode, es-module-shims fetches a `modulepreload-shim` link itself and reports a failed fetch as an
unhandled rejection. A preloaded file that is missing, for example after a partial deploy, therefore shows up
in error trackers even when the page never imports it.

| Preset                                 | `preloadModulesFn`                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| `useDefaultImportMap()`                | `preloadInDOM('modulepreload')`: one `<link>` per URL in `document.head`.                |
| `useShimImportMap({ shimMode: true })` | `preloadInDOM('modulepreload-shim')`, the link type es-module-shims reuses in shim mode. |
| `useShimImportMap()` (polyfill mode)   | `preloadInDOM('modulepreload')`.                                                         |
| A custom `loadModuleFn`                | `noPreload`: the `<link>` fetches would not be reused by a custom loader.                |
| Node (`initNodeFederation`)            | `noPreload`.                                                                             |

To turn preloading off, pass `preloadModulesFn: noPreload`.

## <a id="loggingConfig"></a> 3. Logging configuration

Allows for the configuration and specificity of logging. Additionally, a custom logger can be defined.

```javascript
export type LoggingOptions = {
    logger?: Logger,
    logLevel?: "debug"|"warn"|"error",
    sse?: boolean
}
```

### Options:

| Option   | Default      | Description                                                                                                                                                                                              |
| -------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| logger   | `noopLogger` | The logger is an object that returns a callback per logging type. This way, a custom log implementation can be provided next to the 2 integrated loggers `noopLogger` and `consoleLogger`.               |
| logLevel | `"error"`    | There are currently three loglevels, every loglevel will allow the logging of the specified level including all levels with a higher priority, e.g. `warn` will allow the logging of `warn` and `error`. |
| sse      | `false`      | The SSE is a debug feature that listens for rebuilds of the remotes, and reloads the page if a rebuild occurs. See [below](#sse).                                                                        |

### Example

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';
import { noopLogger, consoleLogger } from '@softarc/native-federation-orchestrator/options';

initFederation('http://example.org/manifest.json', {
  logLevel: 'debug',

  // Option 1: noopLogger
  logger: noopLogger,

  // Option 2: consoleLogger
  logger: consoleLogger,
});
```

### <a id="sse"></a> Missed rebuilds

A dev server can state when it last built, as `builtAt` in its `remoteEntry.json` and in its messages. The page then also reloads for a rebuild it missed, for example while the dev server restarted or the page was in the back/forward cache. This happens once per tab and build, remembered in `sessionStorage`. Of two same-origin frames in a tab that both missed a build, only one reloads. Restarting a dev server counts as a new build, so it reloads the open pages once, even if no code changed.

If the page still runs an old build after that, its `remoteEntry.json` probably comes from a cache. A warning says so, but the default logger and log level hide it: set `logger: consoleLogger` and `logLevel: 'warn'` to see it.

Without `builtAt`, the page only reloads for a rebuild that completes while it is open. With `sessionStorage` blocked, a missed rebuild only reloads the page when it returns from the back/forward cache.

A remote that is restored from a persistent `storage` instead of fetched is not watched, so its rebuilds do not reload the page.

## <a id="modeConfig"></a> 4. ModeConfig

The mode config focusses on the way the library behaves, especially when resolving shared externals. The options are meant as hyperparameters to tweak the strictness of native-federation.

```javascript
export type ModeOptions = {
  strict?: boolean | {
    strictRemoteEntry?: boolean;
    strictExternalCompatibility?: boolean;
    strictExternalSameVersionCompatibility?: boolean;
    strictExternalVersion?: boolean;
    strictImportMap?: boolean;
  };
  profile?: {
    latestSharedExternal?: boolean;
    skipInvalidExternalVersions?: boolean;
    overrideCachedRemotes?: 'always' | 'never' | 'init-only';
    overrideCachedRemotesIfURLMatches?: boolean;
    cacheTag?: string;
    mergeManifests?: boolean;
  };
  devtools?: {
    enable?: boolean;
    exposeState?: boolean;
    importGraph?: boolean;
    preferDevBuilds?: boolean;
    transformRemoteEntryFn?: (entry: FetchedRemoteEntry) => FetchedRemoteEntry | Promise<FetchedRemoteEntry>;
  };
  convertLegacyRemoteEntryFn?: (legacy: { $version?: string }) => FederationInfo;
  fetchTimeoutMs?: number;
};
```

### Options:

The strictness part will define how the orchestrator behaves when an unexpected or erronous situation occurs. The profile focusses on how aggressive the orchestrator should handle caching.

#### Strictness

| Option                                        | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| strict                                        | `false` | When true, the init function will throw an error if anything goes wrong during initialization                                                                                                                                                                                                                                                                                                                                                    |
| strict.strictRemoteEntry                      | `false` | Will throw an error if anything is wrong with a fetched remoteEntry.json. When false, the remote will be skipped if something goes wrong. `initRemoteEntry` rejects either way.                                                                                                                                                                                                                                                                  |
| strict.strictExternalCompatibility            | `false` | Will throw an error if any of the shared externals are incompatible with other shared external versions. If the value is false, the external will be set to "scoped" instead of "shared".                                                                                                                                                                                                                                                        |
| strict.strictExternalSameVersionCompatibility | `false` | This is an extreme niche edge case. Will throw an error if the external's shared version (e.g. rxjs version 1.2.3) was already processed and cached, but the to-be-processed versionRange is different than the cached versionRange. This hypothetically could cause an issue when the "chosen" version was removed and this fallback was chosen as the new shared version since it supports a different version range according to the metadata |
| strict.strictExternalVersion                  | `false` | Will throw an error if the version of an external is not valid semver or missing. When false, the external is instead coerced to the smallest version that matches its requiredVersion range — unless `profile.skipInvalidExternalVersions` is enabled, in which case the external is skipped. Takes precedence over `profile.skipInvalidExternalVersions`.                                                                                      |
| strict.strictImportMap                        | `false` | Will throw an error if anything goes wrong during the buildup of the importMap. (If something is wrong with the cached externals or the cache is corrupt).                                                                                                                                                                                                                                                                                       |

#### Profiles

| Option                                    | Default     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| profile.latestSharedExternal              | `false`     | When enabled, the version resolver will prioritize using the latest version of a shared external over the most optimal version.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| profile.skipInvalidExternalVersions       | `false`     | When enabled, an external whose version is not valid semver or missing is skipped (not added to storage) instead of being coerced to the smallest version of its requiredVersion range. Has no effect when `strict.strictExternalVersion` is set, which throws instead.                                                                                                                                                                                                                                                                                                |
| profile.overrideCachedRemotes             | `init-only` | When enabled, the library will override the cached remotes. The default behavior is to check if the remoteName is in the cache and the manifest lists it at another URL than the one it was stored with (compared as written: query included, `cacheTag` excluded). Available options are `never`, `init-only` and `always`; `always` is deprecated and behaves like `init-only`, since a dynamic init never overrides a cached remote                                                                                                                                 |
| profile.overrideCachedRemotesIfURLMatches | `false`     | When enabled, the library will override the cached remote, even if the remoteName already exists in cache and the manifest lists it at the URL it was stored with. Without it, a remote redeployed at the same URL keeps its stored remoteEntry on an init over a cache kept across page loads, even with a `cacheTag`; deploy each build at its own URL, or enable this option. Has no effect when `overrideCachedRemotes` is `never`.                                                                                                                                |
| profile.cacheTag                          | `undefined` | When set, `?cacheTag=<value>` is added to every remoteEntry.json request, dynamic inits included, so a new value gets past the browser's HTTP cache. `hostRemoteEntry.cacheTag` replaces it for the host's remoteEntry, and is used for nothing else. The manifest request gets no tag. A remote that is already stored isn't requested, whatever the tag: see [Keeping remote entries fresh](./getting-started.md#keeping-remote-entries-fresh).                                                                                                                      |
| profile.mergeManifests                    | `true`      | `true`: every page's manifest adds to what storage keeps, so remotes from other pages (and ones loaded through `initRemoteEntry`) are usually still stored. Call `initRemoteEntry` on every page that needs a remote its manifest doesn't list: it fetches nothing if the remote is still stored. Set `false` only when every page passes the same complete manifest: an init then drops the stored remotes that manifest doesn't list, so a remote removed from the manifest stops being served on the next page. With per-page manifests, `false` makes each page drop the others' remotes and fetch them again. See [Remotes a manifest no longer lists](./version-resolver.md#remotes-a-manifest-no-longer-lists). |

#### Devtools

Everything in this group is for development and debugging. `devtools.enable` switches the whole group off: set it to `false` on a page that should expose no diagnostic surface.

| Option                          | Default     | Description                                                                                                                                                                                                                                                                    |
| ------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| devtools.enable                 | `true`      | Publishes [`globalThis.__NF_ORCHESTRATOR__`](#discovering-the-storage-from-tools) and allows the options below. When `false`, nothing is published and the options below are ignored, with a warning for `preferDevBuilds` and `transformRemoteEntryFn`.                       |
| devtools.exposeState            | `true`      | Lets tools read what the orchestrator stored: `get`, `loadImportGraph` and `importGraphState` on [`globalThis.__NF_ORCHESTRATOR__`](#discovering-the-storage-from-tools). Set to `false` to keep the state, for example that of a custom storage, unreadable for page scripts. |
| devtools.importGraph            | `true`      | Lets tools load [the import graph](#the-import-graph) of the page. Set to `false` to not publish `loadImportGraph` and `importGraphState`.                                                                                                                                     |
| devtools.preferDevBuilds        | `false`     | Makes page-load init rank a build made in dev mode first after the host when it picks the basis of a shared version. See [Preferring a dev build while debugging](./version-resolver.md#preferring-a-dev-build-while-debugging).                                               |
| devtools.transformRemoteEntryFn | `undefined` | Adjusts each fetched remoteEntry before it is resolved, unless `devtools.enable` is `false`. See [Transforming remote entries](#transforming-remote-entries).                                                                                                                  |

#### Older remotes

| Option                     | Default     | Description                                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| convertLegacyRemoteEntryFn | `undefined` | Converts a fetched remoteEntry whose `$version` is `'v4'` or missing into a v5 entry. Without it, such a remote fails like a remoteEntry that can't be fetched: it is skipped with a warning, or rejected with `strict.strictRemoteEntry`. Any other `$version` than `'v5'` and `'v4'` is always rejected. For remotes built with Native Federation 4, pass `convertV4RemoteEntry`: see [Remotes built with Native Federation 4](#remotes-built-with-native-federation-4). |

#### Requests

| Option         | Default | Description                                                                                                                                                                                                  |
| -------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| fetchTimeoutMs | `30000` | How long, in milliseconds, the request for the manifest and for each remoteEntry may take, body included. `0` switches the limit off. See [Requests that are never answered](#requests-that-are-never-answered). |

#### Remotes built with Native Federation 4

A remote built with Native Federation 4 publishes a remoteEntry the v5 orchestrator can't read on its own. `convertV4RemoteEntry` converts it; it ships as its own entry point, `@softarc/native-federation-orchestrator/v4`, so a page that doesn't import it doesn't download it.

```typescript
import { initFederation } from '@softarc/native-federation-orchestrator';
import { convertV4RemoteEntry } from '@softarc/native-federation-orchestrator/v4';

initFederation('http://example.org/manifest.json', {
  convertLegacyRemoteEntryFn: convertV4RemoteEntry,
});
```

- It converts every remote whose `$version` is `'v4'` or missing, fetched by `initFederation` or `initRemoteEntry`. Remotes built with Native Federation 5 are not touched, so one manifest can list both.
- The [quickstart](./getting-started.md) `quickstart.mjs` already sets the converter. `quickstart-v5.mjs` is the same script without it, for pages whose remotes are all built with Native Federation 5.
- On node, pass the same option to `initNodeFederation`: see [Node.js usage](./node.md#remotes-built-with-native-federation-4).
- A custom remote entry provider passed to `INIT_FLOW_FACTORY` replaces the fetch that calls the option: return v5 entries from it, or call `convertV4RemoteEntry` there yourself.

`/v4` and the converter in `quickstart.mjs` ship in 5.0 and for all of 5.x.

#### Requests that are never answered

A server can accept a request and never answer it. `fetchTimeoutMs` ends such a request, so `initFederation` does not wait for it forever. The default is a safety net: show a loading state, or lower the limit if your users can't wait that long.

- It applies to each request by itself: the manifest, every remoteEntry including the host's, and the one of `initRemoteEntry`. The requests follow each other, so the waits add up: with the default, `initFederation` can take 60 seconds when first the manifest and then a remoteEntry is slow. On node with `hostInstances` that is 90 seconds, since the host entry is read once more before the manifest. An init that [starts again without the stored cache](#starting-again-without-the-cache) repeats the requests for the manifest and the remotes, which can add another 60 seconds.
- A remoteEntry that times out fails like one that can't be fetched: it is skipped with a warning and listed in [`failedRemotes`](./getting-started.md#remotes-that-failed-to-load), or rejected with `strict.strictRemoteEntry`. `initRemoteEntry` always rejects. If the remote is already in storage under another URL, its stored build stays. A manifest that times out rejects `initFederation`, and so does the host entry read for `hostInstances` on node.
- The error reads `Fetch of '<url>' timed out after <N> ms`. For the manifest it is the `cause` of `Failed to fetch manifest`.
- The time a request waits in the browser's queue counts. Over HTTP/1.1 a browser opens about six connections per origin, so six requests that hang make the healthy remotes on that origin time out too. Slow answers add up the same way: with 20 remotes on an origin that takes 12 seconds per remoteEntry, the last ones need 36 seconds or more. Raise the limit for such an origin, or serve it over HTTP/2. Time in which the page can't run code counts as well, so a low limit can expire while a long task blocks the page.
- `NaN`, a negative number, `Infinity` and anything above 2147483647 also mean no limit.
- Not limited: `devtools.transformRemoteEntryFn`, the modules a remote loads (on node these have [their own limit](./node.md#how-the-loader-works) of 30 seconds), files read from disk on node, and a custom provider passed to `INIT_FLOW_FACTORY`.

#### Transforming remote entries

`devtools.transformRemoteEntryFn` lets the host adjust each fetched remoteEntry before it is resolved, for example to stop sharing packages while debugging. With `devtools.enable: false` the transform is ignored and a warning is logged.

- It is called each time a remoteEntry is fetched (`initFederation`, `initRemoteEntry`, and on node the host entry read for `hostInstances`), right after the fetch and before the orchestrator checks or resolves it. One entry may be transformed more than once, also within one init that [starts again without the stored cache](#starting-again-without-the-cache), so keep the transform idempotent. Always return the entry: mutate it and return it, or return a spread of it; the returned entry is used. It also applies to a custom remote entry provider passed to `INIT_FLOW_FACTORY`.
- Don't change `name`: it is checked against the manifest afterwards. A changed `url` moves where the remote's files load from, while a later page still matches the stored remote by the URL it was given. `host` and `override` are not set yet; recognize the host's own entry by its `url` or `name`. `url` is the URL as given, without the `cacheTag`.
- It sees v5 entries only: an older remote reaches it after `convertLegacyRemoteEntryFn`. `shared` holds one record per package (`packageName` and `entries`). Mutate or spread the records; don't rebuild them.
- Leave `chunkImports` as it is: its names are what the built files import. A chunk missing from it fails at load with "Failed to resolve module specifier". In `chunks`, the `eager` and `exposes` lists only decide what is preloaded, so they are safe to shorten; leave the rows, their `packages` and their `other`, which say what was built together: they decide which [integrity hashes](./security.md#module--chunk-integrity-import-map) the page needs. A transform that renames a package or an exposed module must rename it in `chunks` too, or its chunks are not preloaded and hashes the page needs may be left out. A transform that renames a file must rename it in `integrity` too: the hashes are keyed by file name.
- A remote served from storage is not fetched, so it is not transformed again: a host that changes its transform between page loads should clear the storage (or use non-persistent storage).
- On node, `hostInstances` bridges only the host packages that are still `singleton` after the transform, so the example below leaves it nothing to bridge.
- A transform that throws or returns nothing rejects with an `NFError` naming the transform and the URL. The remote is then skipped with a warning, or, with `strict.strictRemoteEntry`, `initFederation` rejects with that error as `cause`. `initRemoteEntry` always rejects with it as `cause`. On node, the host entry read for `hostInstances` always rejects `initNodeFederation` with it.
- The transform can't remove a remote. To leave one out, filter the manifest you pass to `initFederation` (a host that passes a manifest URL fetches it itself, and `manifestIntegrity` then no longer checks it). With the default `profile.mergeManifests: true` a remote already in storage stays and is still served, so also set `mergeManifests: false`, keep the default `globalThis` storage, or set `clearStorage`. A remote loaded through `initRemoteEntry` is not read from the manifest: don't load it there.

```typescript
import { initFederation } from '@softarc/native-federation-orchestrator';
import type { TransformRemoteEntry } from '@softarc/native-federation-orchestrator/options';

const unshareAll: TransformRemoteEntry = entry => {
  entry.shared.forEach(shared => (shared.singleton = false));
  return entry;
};

initFederation('http://example.org/manifest.json', {
  devtools: { enable: true, transformRemoteEntryFn: unshareAll },
});
```

### Example

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';
import { defaultProfile, cachingProfile } from '@softarc/native-federation-orchestrator/options';

initFederation('http://example.org/manifest.json', {
  strict: true, // All settings to strict: true
  profile: cachingProfile, // { latestSharedExternal: false, skipInvalidExternalVersions: false, overrideCachedRemotes: 'never', overrideCachedRemotesIfURLMatches: false, mergeManifests: true }
});
```

## <a id="storageConfig"></a> 5. StorageConfig

The library stores the current state by default in the globalThis object, it is possible to provide a custom storage or switch to localStorage or sessionStorage.

```javascript
type StorageOptions = {
    storage?: StorageEntryCreator,
    clearStorage?: boolean,
    storageNamespace?: string,
    exposeStorageGetter?: boolean,
}
```

### Options:

| Option              | Default                   | Description                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| storage             | `globalThisStorageEntry`  | Allows the provision of a custom storage implementation. A custom storage must store a copy on `set` and return a fresh copy from `get`, as the built-in storages do.                                                                                                                                                                              |
| clearStorage        | `false`                   | When enabled, the initFederation function will clear the current cache/storage before initializing the remoteEntries. The cache is also cleared once, automatically, when it was written by another orchestrator version or can't be read.                                                                                                                                  |
| storageNamespace    | `"__NATIVE_FEDERATION__"` | The namespace under which the cache will be stored.                                                                                                                                                                                                                                                                                                |
| exposeStorageGetter | `true`                    | Deprecated: use [`devtools.exposeState`](#devtools), which switches the same functions. When either is `false`, they are not published.                                                                                                                                                                                                            |

With `localStorageEntry` all tabs share what is stored: a page, also in a new tab or after a browser restart, starts from the last save of any tab. An open page keeps its own cache and doesn't see what other tabs save. The last save replaces the whole cache, so a remote that another tab loaded through `initRemoteEntry` can be missing on the next page.

A remote in the manifest that is redeployed at the same URL stays on its stored build. With `localStorageEntry` that lasts for later visits too, so deploy each build at its own URL and list the remote in the manifest: `initRemoteEntry` doesn't replace a stored remote. For a cache that ends with the tab, use `sessionStorageEntry`.

A write the storage rejects, for example because `localStorage` or `sessionStorage` is full, is logged as a warning. That page keeps its cache in memory from then on, and the next page starts without one.

### Example

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';
import {
  globalThisStorageEntry,
  localStorageEntry,
  sessionStorageEntry,
} from '@softarc/native-federation-orchestrator/options';

initFederation('http://example.org/manifest.json', {
  clearStorage: true,
  storageNamespace: '__custom_namespace__',

  // Option 1: globalThis
  storage: globalThisStorageEntry,

  // Option 2: localStorage
  storage: localStorageEntry,

  // Option 3: sessionStorage
  storage: sessionStorageEntry,
});
```

### Starting again without the cache

When `initFederation` fails on what is stored, it starts again once without the stored cache, see [Remotes a manifest no longer lists](./version-resolver.md#remotes-a-manifest-no-longer-lists). In the browser this only concerns hosts that keep the cache in `sessionStorage`, `localStorage` or a persistent storage of their own. An error log of the first try can precede an init that succeeds. Between the two tries a warning gives the first error and the names of the stored remotes, but the default logger and log level hide it: set `logger: consoleLogger` and `logLevel: 'warn'` to see it.

### Discovering the storage from tools

Every `initFederation` and `initNodeFederation` call publishes a frozen, read-only descriptor on `globalThis.__NF_ORCHESTRATOR__`, so devtools, extensions and debug scripts can find the cached state without knowing the host's config. A page that should expose no diagnostic surface, such as production, turns it off with `devtools.enable: false`:

```javascript
initFederation('http://example.org/manifest.json', {
  devtools: { enable: false },
});
```

The descriptor looks like this:

```javascript
globalThis.__NF_ORCHESTRATOR__ = {
  storage: {
    // keyed by storageNamespace; multiple namespaces on one page are all listed
    __NATIVE_FEDERATION__: {
      version: 'x.y.z', // the orchestrator that published this namespace
      type: 'localStorage', // 'globalThis' | 'localStorage' | 'sessionStorage' | 'custom'
      namespace: '__NATIVE_FEDERATION__',
      keys: ['cache'],
      get: key => {}, // a copy of the stored value; absent when devtools.exposeState is false
      loadImportGraph: () => {}, // both absent when devtools.importGraph is false
      importGraphState: () => {},
    },
  },
};
```

`get(key)` is the only supported way to read the stored state, and it works for every storage, including custom ones. It returns a parsed copy of the last committed value (in-progress work is only written to storage when a flow commits it), or `undefined` for a key that isn't in `keys`. With `localStorageEntry` that is the last save of any tab, which can differ from what this page uses. Take the keys from `keys` rather than writing them into your tool. Nothing on the descriptor can write to the storage.

Where and how the state is stored is internal: don't read `globalThis[namespace]`, `localStorage` or `sessionStorage` directly. The keys and what they hold are not covered by semver, so any release may change them; check `version`, the orchestrator that published the namespace. Each namespace has its own, because separate orchestrator bundles on one page can publish side by side.

With `devtools.enable: false` or `devtools.exposeState: false` there is no supported way to read the state. For the built-in storages the getter exposes nothing new, but a custom storage that keeps its state in a closure becomes readable by any page script; pass `devtools: { exposeState: false }` to prevent that. Publishing never fails `initFederation`: if the global can't be written, the descriptor is simply missing.

A custom `StorageEntryCreator` reports `'custom'` unless you tag it with a `type` property (e.g. `myStorage.type = 'localStorage'` when it wraps localStorage). The published object is typed as `NFOrchestratorGlobal` (exported from `@softarc/native-federation-orchestrator/options`).

### The import graph

The import graph shows which file imports which, across all remotes, and which file each import resolves to on this page. It is meant for devtools. `initFederation` and both quickstarts include it; nothing is requested until a tool asks for the graph.

To turn it off, for example in production:

```typescript
initFederation('http://example.org/manifest.json', {
  devtools: { importGraph: !isProduction },
});
```

`devtools.exposeState: false` and `devtools.enable: false` turn it off too. A quickstart page can't set options, so it can't turn the graph off.

The descriptor gets two more functions once the first import map is given to the browser. When they are absent, the graph is not available, or not yet:

```typescript
const info = globalThis.__NF_ORCHESTRATOR__?.storage['__NATIVE_FEDERATION__'];

const graph = await info?.loadImportGraph?.();
const state = info?.importGraphState?.(); // undefined, or the 'loading', 'done' or 'failed' state of the last call
```

`loadImportGraph` reads the graph file (`nf-graph.json`) of every stored remote again on each call. It returns:

```typescript
type NFImportGraph = {
  // by absolute URL, as requested: before redirects
  files: Record<string, {
    remote: string;
    entries?: {
      specifier: string;
      packageName: string;
      version: string;
      shareScope?: string;
      pool?: string;
      resolvesTo: string;
    }[];
    exposes?: string[];
    bundles?: {
      name: string;
      build: string;
      packageName?: string;
      version?: string;
      shareScope?: string;
    }[];
    name?: string;
    imports?: { static: string[]; dynamic: string[] };
  }>;
  // every stored remote
  remotes: Record<string, {
    url: string; // of its remoteEntry.json
    version?: string;
    missing?: { reason: string; status?: number };
  }>;
};
```

- **entries** are the names of packages that the file is listed under, one row per name, package, version and share scope, so a name can be listed more than once. `resolvesTo` is the file the orchestrator maps the name to for this remote. When it is another file than this one, that file's `remote` says whose copy is used.
  - `shareScope` is `__GLOBAL__` for the default scope. Without it, the package is not shared.
  - `pool` is the pool the package is in within that share scope. It belongs to the package, so a remote that didn't set the label has it too. After a runtime load, a package that left its last pool keeps the old name until the next init. It is about sharing on this page, not about the build: see `bundles` for that.
- **exposes** are the modules the file is exposed as.
- **bundles** say what the file was built with: files of one remote with the same bundle `name` were built together. A file is usually in one bundle, but two bundles can write the same file. `build` is `package`, `pool` or `all`, as the option in the remote's `federation.config`, or `exposed` for the one build of all exposed modules.
  - Only when `build` is `package`, `packageName`, `version` and `shareScope` say which package it was built for, also on its chunks. They come from the entries of the bundle, and one on which those disagree is left out.
  - Without `packageName` there, this page doesn't know which package it is. With a `packageName` but no `version`, the entries have more than one version. With a `packageName` but no `shareScope`, the package is not shared, or its entries differ in that: see the entries.
- **imports** are absolute URLs, or the name itself when nothing maps it. Two empty lists mean that the file imports nothing.
- Without `imports` or `bundles`, they are unknown: remotes built with an older version have no `bundles`, and remotes without a graph have neither. Without `entries` or `exposes`, this page knows of none.
- A chunk is a file without `entries` and `exposes`. An entry file of a package that this page skipped, for example for its invalid version, looks the same.
- **missing** says why a remote has no graph. The rest of the result is still there, and its files are listed without `imports` and `bundles`:

| Reason     | Meaning                                                                       |
| ---------- | ----------------------------------------------------------------------------- |
| `no-graph` | The remote was built without a graph, such as with Native Federation 4        |
| `bad-name` | The name of the graph file is not a plain file name, so it was not requested  |
| `http`     | The server answered with an error; `status` holds its code                    |
| `network`  | The request failed, for example because the server sent no CORS headers       |
| `timeout`  | The graph was not there within 10 seconds, the limit for all remotes together |
| `invalid`  | The file is not a graph, or the remote's URL can't be read                    |

From 5.0.0 on, both functions and what they return are covered by semver. A minor release may add optional fields, reasons, lists and kinds of `build`, but no new `status`. What `get` returns is not covered. All names in the result are written by the remotes, so show them as text, never as HTML.

The switches above only decide what the orchestrator publishes. The graph file itself is a public file next to the remote's other files; build the remote with `features.importGraph: false` to leave it out.

**Limits.** The graph shows what this orchestrator decided, and the page can differ from that:

- An import map of the host itself or of a second orchestrator, and names the browser refused because it had already resolved them, are not taken into account.
- Files are listed by the URL that was requested, not the one it redirects to. Two remotes in the same folder share their files: each file is listed under one of them.
- A remote that is redeployed at the same URL while its stored entry is kept can have a graph that no longer matches the entry.
- Remotes that other pages stored are listed and requested too.
- With es-module-shims, URLs are relative to the page's URL at startup. A remote added by a relative URL after a route change that moves the base doesn't load there, and the graph doesn't show that.
- Per namespace the last init answers. If it fails before its import map is set, the functions of the first are gone.
- On Node.js there is no page, so there is no graph.
- It is tested in Chromium, not in Firefox or Safari.

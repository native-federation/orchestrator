[< back](./../README.md)

# Migrating to orchestrator 5

Orchestrator 5 reads the remoteEntry format of Native Federation 5. Remotes built with Native Federation 4 (or 3) keep working through a converter, so you can upgrade the host first and move the remotes over at your own pace.

This page lists what changes and what you have to do. Most hosts need one step or none.

## Who needs to do what

| You …                                                                                                                                     | Do this                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| load `quickstart.mjs`                                                                                                                     | Nothing: it reads remotes built with Native Federation 4 and 5. If every remote is built with Native Federation 5, you may load `quickstart-v5.mjs` instead (the same script without the converter). |
| call `initFederation` or `initNodeFederation` and run remotes built with Native Federation 4                                              | Pass `convertLegacyRemoteEntryFn: convertV4RemoteEntry`, see [Reading remotes built with Native Federation 4](#reading-remotes-built-with-native-federation-4).                                      |
| pass `hostInstances` to `initNodeFederation`                                                                                              | Pass only a `load` function, see [`hostInstances` has one form](#hostinstances-has-one-form).                                                                                                        |
| listen for `orch.init-ready` on `__NF_REGISTRY__`, or use `init-registry.mjs` or `/registry`                                              | Switch to the communication bus, see [The event registry is removed](#the-event-registry-is-removed).                                                                                                |
| pass `profile.enableDebugging`, `strict.strictEntryPointCoverage`, `profile.scopeUncoveredEntrypoints` or `feature.convertFlatSharedInfo` | Remove or replace them, see [Removed options](#removed-options).                                                                                                                                     |
| import types from `/sdk` or `/options`, or replace an adapter                                                                             | Check [Type changes](#type-changes-on-sdk-and-options).                                                                                                                                              |
| keep the cache in `localStorage` or `sessionStorage`                                                                                      | Read [The cache is dropped once](#the-cache-is-dropped-once).                                                                                                                                        |
| read the stored state from a script or tool                                                                                               | Use `get(key)` on `globalThis.__NF_ORCHESTRATOR__`, the only supported way. See [Discovering the storage from tools](./config.md#discovering-the-storage-from-tools).                                |
| pass `exposeStorageGetter: false`                                                                                                         | Nothing yet: it still works, but it is deprecated. Use `devtools: { exposeState: false }` instead.                                                                                                   |
| build a devtool or debug script                                                                                                           | Read the files and imports of all remotes with `loadImportGraph()`, see [The import graph](./config.md#the-import-graph).                                                                            |
| have a manifest or remoteEntry that takes longer than 30 seconds to load, time in the browser's queue included                            | Raise `fetchTimeoutMs`, or set it to `0` for no limit as in 4.x, see [Requests that are never answered](./config.md#requests-that-are-never-answered).                                               |
| call `initRemoteEntry` without `strict.strictRemoteEntry`                                                                                 | Handle a rejection: it now rejects when the load fails, where 4.x only logged a console warning and resolved.                                                                                        |
| install or run the package with Node.js 20                                                                                                | Upgrade to Node.js 22 or later, the lowest version this release supports.                                                                                                                            |

## Upgrade order: hosts first

An orchestrator 4 host doesn't support remotes built with Native Federation 5. If such a remote imports its chunks by bare names, they are missing from the import map, and the first navigation into it fails with "Failed to resolve module specifier". So:

1. Upgrade every host to orchestrator 5, with the converter while any remote is still built with Native Federation 4.
2. Move the remotes to Native Federation 5, in any order. A manifest can list both kinds: the bare chunk names of each remote are mapped under its own scope.
3. Once no remote is built with Native Federation 4, you may drop the converter (or switch to `quickstart-v5.mjs`).

While 5.0.0 is in prerelease, install it with `npm i @softarc/native-federation-orchestrator@next`.

### Coming from an earlier prerelease

The versions below are those of `@softarc/native-federation`, the package that builds the remotes.

Rebuild every remote that was built with a prerelease before `5.0.0-next.4`, and release it together with the host upgrade. Those builds list their chunks in a `chunks` field per module and package, which this version no longer reads, so their chunk imports fail with "Failed to resolve module specifier". The converter doesn't help: such an entry already says it is v5.

Remotes built with `5.0.0-next.4` or `5.0.0-next.5` keep working, but their chunks are no longer preloaded: they are listed in `eagerChunks`, which `5.0.0-next.6` replaced with one `chunks` field per remote. Rebuild them to get the preloads back. A project that installs `@softarc/native-federation` next to the orchestrator needs a 5.0 version from `5.0.0-next.6` on.

## Reading remotes built with Native Federation 4

A remoteEntry whose `$version` is `'v4'` or missing was built with Native Federation 4 or older. Orchestrator 5 reads it only through a converter:

- **Quickstart**: `quickstart.mjs` includes the converter. `quickstart-v5.mjs` doesn't.
- **Library**: import the converter from its own entry point, so a page that doesn't need it doesn't download it:

```typescript
import { initFederation } from '@softarc/native-federation-orchestrator';
import { convertV4RemoteEntry } from '@softarc/native-federation-orchestrator/v4';

initFederation('http://example.org/manifest.json', {
  convertLegacyRemoteEntryFn: convertV4RemoteEntry,
});
```

On node, pass the same option to `initNodeFederation` (see [Node.js usage](./node.md#remotes-built-with-native-federation-4)). A custom remote entry provider replaces the fetch that runs the converter: return v5 entries from it, or call `convertV4RemoteEntry` there yourself. More in [Remotes built with Native Federation 4](./config.md#remotes-built-with-native-federation-4).

Without the converter, a remote built with Native Federation 4 fails like a remoteEntry that can't be fetched: it is skipped with a "Could not fetch remote" warning, or the init throws with `strict.strictRemoteEntry`, and `initRemoteEntry` rejects. The error names the remote entry and says it is not v5. A remoteEntry with any other `$version` (for example `'v6'`) is never converted and fails the same way, with or without the converter.

The converter keeps old remotes running as they did on orchestrator 4, with these differences:

- Every chunk the old remoteEntry lists is mapped in the remote's scope. Orchestrator 4 mapped only the chunks of the files the page runs from that remote, so the import map can be larger.
- A chunk the old remoteEntry doesn't list can't be mapped. Relative imports between chunks keep working; a bare `@nf-internal/…` import of an unlisted chunk fails at load, as it did on orchestrator 4.
- A package published as several records in one build (Native Federation 4.9 and 4.10 could split a package, or list two versions of it) becomes one record: it runs at the version and config of the record that holds the package root, and keeps the entry points and chunks of all its records.
- Remotes built with Native Federation 4.9 or older never published which chunks a module needs first, so only their entry files are preloaded.
- A remote that publishes its shared packages flat, one record per entry point (`outFileName`), has them grouped by npm name, as `feature.convertFlatSharedInfo: true` did.

The converted entry is stored, so a page that reads it from the cache doesn't convert it again.

`/v4`, the converter option and the converter in `quickstart.mjs` ship for all of 5.x.

## Removed options

| Removed                                                   | Instead                                                                                                                                 |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `profile.enableDebugging`                                 | `devtools.preferDevBuilds`. It needs `devtools.enable`, which is on by default; the old flag worked even with `devtools.enable: false`. |
| `strict.strictEntryPointCoverage`                         | Nothing: ignored since 4.8.0.                                                                                                           |
| `profile.scopeUncoveredEntrypoints`                       | Nothing: ignored since 4.8.0.                                                                                                           |
| `feature.convertFlatSharedInfo` (and the `feature` group) | Nothing: remotes built with Native Federation 5 publish one record per package, and the converter groups older remotes by npm name.     |

TypeScript flags these options. A JavaScript caller that still passes one gets no warning: the option is ignored. In particular, `profile.enableDebugging: true` no longer prefers dev builds; set `devtools.preferDevBuilds: true` instead.

## `hostInstances` has one form

On node, `hostInstances` is now always `{ load }`, with `load` defined in the host's own entry. When the orchestrator did the `import()` itself, it could find another copy in `node_modules` than the one the host runs.

| 4.x                                             | 5.0                                                                  |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| `'all'`                                         | `{ load: s => import(s) }`                                           |
| `{ include: ['@angular/'] }`                    | `{ load: s => (s.startsWith('@angular/') ? import(s) : undefined) }` |
| `{ exclude: ['rxjs'] }`                         | `{ load: s => (s.startsWith('rxjs') ? undefined : import(s)) }`      |
| a map `modules` of specifier to loaded instance | `{ load: s => modules[s] }`                                          |

The last row doesn't fully replace a map. Only packages that the host's remoteEntry lists as shared singletons are bridged, while a map also worked for other packages and without a `hostRemoteEntry`. Share such a package as a singleton in the host's federation config.

`initNodeFederation` rejects the old forms, and `hostInstances` without a `hostRemoteEntry`. The type `HostInstancesAuto` is gone. See [Sharing the host's loaded instances](./node.md#sharing-the-hosts-loaded-instances-dev).

## The `cacheTag` no longer affects where files load from

The tag is now added only to the request for a remoteEntry.json. In 4.x it was also part of the URL that the remote's files are resolved against. This changes nothing for an entry URL with a file name, such as `.../remoteEntry.json`.

It matters for an entry URL that ends in a name without a dot, such as `https://example.org/remotes/entry`. That last part counts as a folder, so the files are expected in `https://example.org/remotes/entry/`. In 4.x a tag with a dot in it, such as `v1.2.3`, happened to make them load from `https://example.org/remotes/`. Give the entry URL a file name with an extension to keep that.

## The event registry is removed

The event registry (`@softarc/native-federation-orchestrator/registry`, `init-registry.mjs` and `window.__NF_REGISTRY__`) is gone. Its replacement is the page-wide bus of [`@softarc/native-federation-communication`](https://github.com/native-federation/communication).

The quickstart no longer registers `orch.init-ready` on `__NF_REGISTRY__`. It emits it on `__NF_BUS__`:

- Load the bus's `init-bus.js` before `quickstart.mjs` and replace `__NF_REGISTRY__.onReady('orch.init-ready', …)` with `__NF_BUS__.on('orch.init-ready', …)`. See [Avoiding race conditions](./getting-started.md#avoiding-race-conditions) for the full page.
- For your own events, see [Migrating from the registry](https://github.com/native-federation/communication/blob/main/docs/migrating-from-registry.md).

## More integrity hashes in the import map

The import map's `integrity` block now also lists files the map has no entry for, such as chunks imported relatively. Orchestrator 4 listed only the files the map has an entry for. With these rows a page can enforce hashes with an `Integrity-Policy` header, see [Blocking modules without a hash](./security.md#blocking-modules-without-a-hash). This changes nothing for remotes built without `features.integrityHashes`.

## Type changes on `/sdk` and `/options`

`RemoteEntry` (exported from `/options` and `/sdk`) describes a Native Federation 5 entry: `$version` is `'v5'`, and `shared` holds one record per package (`packageName` plus `entries`). Chunks are in [`chunks`](./architecture.md#chunks), by bundle, and in `chunkImports`, both once per remote. The root `chunks` of 4.x held a list of files per bundle; it now holds an object per bundle. These fields are gone: `bundle` on shared packages, `chunks` on exposed modules, and the `chunks` and `eagerChunks` that earlier 5.0.0 prereleases had on both. A transform sees v5 entries only: an older remote reaches it after the converter. The transform takes and returns a `FetchedRemoteEntry`, also exported from `/options`: a `RemoteEntry` without `remoteEntryUrl`, which the orchestrator adds after the transform. A transform annotated `(entry: RemoteEntry) => RemoteEntry` no longer compiles: type it as `TransformRemoteEntry`, or use `FetchedRemoteEntry`. `/options` also exports `FederationInfo` and `ConvertLegacyRemoteEntry`, the converter's types.

`/sdk` is not covered by semver, but these changes are worth knowing if you replace an adapter or read stored records:

| 4.x                                                          | 5.0                                       |
| ------------------------------------------------------------ | ----------------------------------------- |
| `SharedInfo`, `DenseSharedInfo`, `RemoteSharedInfo`          | `SharedInfo`, one record per package      |
| `ScopedVersion.bundle`, `SharedVersionMeta.bundle`           | `eagerChunks`: the chunk files to preload |
| `SharedVersionMeta.dense`                                    | removed                                   |
| `RemoteInfo.integrity`: `RemoteIntegrity`, a hash per file   | `HashRow[]`: a list of `{ packages?, hashes }`, `hashes` being `[file, hash, file, hash, …]` |
| `RemoteModule.chunks` (`string[]`)                           | `eagerChunks`: the chunk files to preload |
| `DrivingContract.sharedChunksRepo`, `ForSharedChunksStorage` | removed: see `RemoteInfo.chunkImports`    |
| `ForRemoteInfoStorage.getModuleChunkUrls`                    | `getModuleEagerChunkUrls`                 |
| `PoolCause`: `'incompatible' \| 'uncovered'`                 | adds `'conflict'`                         |
| `commit`, `rollback` on the three repository ports           | `DrivingContract.cache` (`ForCacheStorage`): one `commit`, `rollback` and `startCold` for the repositories it built; a repository you replace is no longer covered by them, so it needs its own `ForCacheStorage` |
| `StorageKey` (`/options`): the five keys of 4.x              | `'cache'`                                 |
| `ForProvidingRemoteEntries.provide` resolves a `RemoteEntry` | resolves a `FetchedRemoteEntry`: the orchestrator adds `remoteEntryUrl` |
| `ForProvidingRemoteEntries.provide` gets a URL that includes the `cacheTag` | gets the URL as given, and the tag as `opts.cacheTag`: add it to the request, not to the entry's `url` |
| `ForGettingRemoteEntries` takes only the manifest            | gets `onFailure` as second argument: call it for a remote you skip, or pass it on, else `failedRemotes` stays empty |
| `InitFlow` resolves the module loader                        | its result also holds `failedRemotes`     |
| `ForBrowserTasks`                                            | adds `hasImportMap`, required: whether any init set an import map on this page. If you replace the adapter's `setImportMapFn`, replace `hasImportMap` too, or call the original `setImportMapFn` in yours |

A remote loaded with `initRemoteEntry` that serves its own pooled packages because a build already on the page resolves one of them to another version or file is now stored with `poolCause: 'conflict'`. Orchestrator 4 stored `'uncovered'`. What such a remote runs does not change.

## The cache is dropped once

The first page load on orchestrator 5 finds a cache written by another version and drops it, so it fetches every remoteEntry again. This only matters if you keep the cache across page loads (`localStorage` or `sessionStorage`); the default `globalThis` storage starts empty on every page anyway.

The cache now has a new layout. The keys of 4.x, `remotes`, `shared-externals`, `scoped-externals`, `cache-state` and `shared-chunks`, are no longer used: a page that finds no usable cache sets each old one that holds something to `null`, which frees its space in `localStorage` or `sessionStorage`. A cache that can't be read starts the page without one instead of failing `initFederation`. A script or tool that read those keys, or `globalThis[storageNamespace]`, should use the descriptor's [`get(key)`](./config.md#discovering-the-storage-from-tools). Orchestrator 4 and the earlier 5.0.0 prereleases can't read this cache, so if bundles of different versions run on one page, give each its own `storageNamespace`.

An init that fails on the stored cache now [starts again once without it](./version-resolver.md#remotes-a-manifest-no-longer-lists). Remotes that earlier pages loaded with `initRemoteEntry` are then no longer stored, so call `initRemoteEntry` on each page that needs one.

A stored remote is now matched by the URL it was given (the manifest's URL or `initRemoteEntry`'s argument), compared as written but without the `cacheTag`. Orchestrator 4 compared the fetched URL's folder plus `remoteEntry.json`, so a remote listed as `entry.json` or with a query such as `?v=1`, or whose `url` a transform rewrote, was fetched again on every init under the default `overrideCachedRemotes`; it is now served from storage. In turn, two spellings of one remote's URL that differ only after the last `/` (another file name in the same folder, or a query) no longer match: a page that lists the other spelling fetches the entry again, and `initRemoteEntry` with it logs that the remote is already initialized.

The cache store drops an outdated cache itself, so `createConfigHandlers().clearStorage` is now only what you configured: it is no longer `true` when the stored cache was written by another version. The `STATE DUMP` debug log that `createStateDump` writes before a rollback labels the externals `shared` and `scoped`, as the stored document does, instead of `shared-externals` and `scoped-externals`.

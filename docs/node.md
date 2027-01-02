[< back](./../README.md)

# Node.js (server-side) usage

`@softarc/native-federation-orchestrator/node` is a Node-side entry point that
runs the exact same orchestration pipeline as the browser build, but resolves
modules through Node's module customization hooks instead of an HTML
`<script type="importmap">` tag. It lets you consume the same remotes from a
Node process — for SSR, edge rendering, integration tests, server-side
prerendering, or any other long-lived Node runtime.

It is a drop-in replacement for the deprecated
[`@softarc/native-federation-node`](https://www.npmjs.com/package/@softarc/native-federation-node)
package and supersedes it: the orchestrator's version resolver, integrity
verification, shared-scope handling, and dynamic remote initialization (`initRemoteEntry`) are all available on
the server side.

## Prerequisites

- **Node.js ≥ 22.** The loader is installed with
  [`module.register()`](https://nodejs.org/api/module.html#moduleregisterspecifier-parenturl-options).
- The host application is run as an ES module (`"type": "module"` in your
  `package.json` or a `.mjs` entry file).
- One or more remotes that publish a `remoteEntry.json` — either reachable over
  http(s) or available on the local filesystem.

## Quick start

```js
import { initNodeFederation } from '@softarc/native-federation-orchestrator/node';

await initNodeFederation('./dist/browser/federation.manifest.json', {
  hostRemoteEntry: './dist/browser/remoteEntry.json',
});

// All subsequent imports go through the federation import map.
await import('./server.mjs');
```

That's the whole integration. The first call:

1. Loads the manifest (from disk, http, or an inline object).
2. Loads each remote's `remoteEntry.json` (from disk or http).
3. Builds a W3C-spec import map exactly as the browser orchestrator does —
   running the same version resolver, integrity checks, and shared-scope logic.
4. Installs a Node loader hook (`module.register`) and hands it the resolved
   import map over a `MessageChannel`.
5. Resolves once the loader has acknowledged the map.

After that, any bare specifier matching the import map — whether produced by
`loadRemoteModule(...)` or written directly as `import 'team/remote-a/./Hello'`
— is rewritten by the loader and fetched from disk or over http as needed.

## Manifest and remote sources

Both the manifest and individual `remoteEntry.json` URLs can be:

- A plain http(s) URL — fetched via the global `fetch`, for at most 30 seconds
  (see [`fetchTimeoutMs`](./config.md#requests-that-are-never-answered)).
- A `file://` URL — read via `fs/promises`.
- A bare filesystem path (absolute or relative to `process.cwd()`) — read via
  `fs/promises`.

You can also pass the manifest as a JavaScript object to skip the load step
entirely:

```js
await initNodeFederation(
  {
    'team/remote-a': 'https://cdn.example.com/remote-a/remoteEntry.json',
    'team/remote-b': './dist/browser/remote-b/remoteEntry.json',
  },
  {
    hostRemoteEntry: 'file:///app/dist/browser/remoteEntry.json',
  }
);
```

Each manifest entry can also be pinned against an SRI hash for integrity, the
same way as in the browser:

```js
await initNodeFederation(
  {
    'team/remote-a': {
      url: 'https://cdn.example.com/remote-a/remoteEntry.json',
      integrity: 'sha384-…',
    },
  },
  {
    hostRemoteEntry: {
      url: './dist/browser/remoteEntry.json',
      integrity: 'sha384-…',
    },
    manifestIntegrity: 'sha384-…',
  }
);
```

See [Security — Subresource Integrity](./security.md#subresource-integrity) for
the full picture.

## API

```ts
import {
  initNodeFederation,
  type InitNodeFederationOptions,
  type NativeFederationResult,
  type FederationManifest,
} from '@softarc/native-federation-orchestrator/node';

declare function initNodeFederation(
  remotesOrManifestUrl: string | FederationManifest,
  options?: InitNodeFederationOptions
): Promise<NativeFederationResult>;
```

`InitNodeFederationOptions` is the same `NFOptions` shape used by the browser
`initFederation` — see the [Configuration Guide](./config.md) for the full set.
The Node entry pre-wires sensible server-side defaults:

| Concern               | Default on Node                                                                       |
| --------------------- | ------------------------------------------------------------------------------------- |
| `setImportMapFn`      | Posts the map to the loader thread over a `MessageChannel` — no DOM mutation.         |
| `loadModuleFn`        | `(url) => import(url)` — Node's native dynamic import.                                |
| `reloadBrowserFn`     | No-op.                                                                                |
| `preloadModulesFn`    | `noPreload`: `import()` would evaluate the module, so nothing is fetched ahead.       |
| Storage               | In-memory (`globalThisStorageEntry`) — the SSR process is long-lived; no disk needed. |
| SSE (build watching)  | Disabled and stubbed out — HMR is a browser concern.                                  |
| Manifest provider     | fs-aware (`file://` or path), falls back to `fetch` for http(s).                      |
| Remote-entry provider | fs-aware, same fallback to `fetch`.                                                   |

Anything in `options` overrides the default. The `NativeFederationResult`
returned is identical to the browser one — `loadRemoteModule`, `load`,
`preloadRemoteModule` (a no-op unless you pass a `preloadModulesFn`), `initRemoteEntry`, `as<T>()`, `config`, `adapters`, and
[`failedRemotes` and `hasRemote`](./getting-started.md#remotes-that-failed-to-load).

An init can only [start again without the stored cache](./config.md#starting-again-without-the-cache) while the process has no import map yet, so in practice that is the first one.

### Remotes built with Native Federation 4

Pass `convertV4RemoteEntry` as `convertLegacyRemoteEntryFn` to load remotes built with Native
Federation 4, as in the browser (see
[Remotes built with Native Federation 4](./config.md#remotes-built-with-native-federation-4)). The
converter has no runtime imports, so the same `/v4` entry point serves node and the browser.

```ts
import { initNodeFederation } from '@softarc/native-federation-orchestrator/node';
import { convertV4RemoteEntry } from '@softarc/native-federation-orchestrator/v4';

await initNodeFederation('./dist/browser/federation.manifest.json', {
  convertLegacyRemoteEntryFn: convertV4RemoteEntry,
});
```

## How the loader works

`initNodeFederation` registers a customization hook (an ESM
[loader](https://nodejs.org/api/module.html#customization-hooks)) that runs in
its own worker thread. The main thread and the loader thread share a
`MessageChannel`:

```
┌──────────────────────────┐                     ┌──────────────────────────┐
│  main thread             │   set-import-map    │  loader thread           │
│                          │ ──────────────────▶ │                          │
│  initNodeFederation()    │                     │  resolve / load hooks    │
│  builds the import map   │ ◀────────────────── │  rewrite specifiers      │
│                          │  import-map-applied │                          │
└──────────────────────────┘                     └──────────────────────────┘
```

The loader hosts a W3C-compatible import-map resolve algorithm. For every
`import(...)` call from user code it:

1. Walks `scopes` matching the parent URL and falls back to top-level
   `imports`.
2. Matches by exact specifier first, then by trailing-slash prefix.
3. Passes the rewritten URL on to the default resolver.

For http/https URLs the `load` hook short-circuits the default loader and
fetches the source over the wire; for `file://` and `node:` URLs it falls
through normally. A remote module that doesn't respond within 30 s fails the
import with an error naming the URL.

The import map can be updated at any time after the initial install — e.g. when
you add a new remote via `initRemoteEntry(...)` — and the loader picks up the
new map on the next resolution.

## Sharing the host's loaded instances (dev)

In development the host process often runs from its own `node_modules` — its
`@angular/core` is already loaded as a `file://…` module, outside the federation
import map. Remotes, meanwhile, resolve `@angular/core` through the import map to
whatever their `remoteEntry.json` declares. That's **two copies of the framework
in one process**, which breaks singletons (Angular DI, reflection metadata, …).

The `hostInstances` option bridges that gap. The orchestrator reads the shared
singletons from the host's `remoteEntry.json`, asks your `load` function for the
host's instance of each, and gives those to the remotes:

```js
await initNodeFederation('./dist/browser/federation.manifest.json', {
  hostRemoteEntry: './dist/browser/remoteEntry.json',
  hostInstances: { load: specifier => import(specifier) },
});
```

Define `load` in the host's own entry: an `import()` resolves from the file it is
written in, so only there it finds the copy the host runs. It runs before the import
map exists and gets whatever `node_modules` holds, so use it only when the host
itself runs from that `node_modules`, never in a production or `--import` preload.

Return `undefined` for a package you don't want to bridge. It then resolves through
the import map:

```js
hostInstances: {
  load: specifier => (specifier.startsWith('@angular/') ? import(specifier) : undefined),
},
```

If a package is bundled into the host itself, `import(specifier)` loads a second copy.
Hand over the instances the host already holds instead:

```js
import * as core from '@angular/core';
import * as common from '@angular/common';

const modules = { '@angular/core': core, '@angular/common': common };
// …
hostInstances: { load: specifier => modules[specifier] },
```

Only packages that the host's `remoteEntry.json` lists as shared singletons are
bridged. Without a `load` function or a `hostRemoteEntry`, `initNodeFederation`
rejects.

How it works: each namespace is published on `globalThis.__NF_HOST_INSTANCES__`,
and the loader synthesizes a tiny re-export module (`nf-host:<specifier>`) for
each bridged specifier. A bridged specifier **wins over the import map** —
`initNodeFederation` waits for the loader to acknowledge the bridge before it
resolves any remote import. When `load` fails, or returns something that isn't an
object or a function, that specifier is skipped with a warning and resolves through
the import map.

> **This is an escape hatch, not part of the sharing model.** `hostInstances`
> bypasses the version resolver, the import map, and integrity checks entirely,
> and hands over **value snapshots** (not live bindings). That's fine for
> packages whose exports are stable references (Angular's classes/functions),
> not for packages that reassign their exports after init.

Omit it in production: the host and its remotes resolve shared packages through
the same import map, which already gives one instance of each. With no
`hostInstances`, nothing is published and the loader never routes to the bridge —
resolution stays import-map only, with full version resolution and integrity
verification.

## What is _not_ on the Node entry

These are deliberately omitted because they make no sense server-side:

- **SSE (`buildNotificationsEndpoint`).** The hook is wired to a no-op; setting
  `sse: true` on the Node entry has no effect.
- **`localStorageEntry` / `sessionStorageEntry`.** Storage defaults to
  in-memory; the browser storages don't exist on Node.
- **Trusted Types.** Node has no Trusted Types — the import-map config simply
  skips that pipeline.
- **`es-module-shims` / `useShimImportMap`.** No need; Node loader hooks
  resolve everything.

If you pass a custom `setImportMapFn` or `loadModuleFn` you take over from the
defaults. The loader hook is still registered (and `hostInstances` still uses it),
but with a custom `setImportMapFn` it never receives an import map.

## Migrating from `@softarc/native-federation-node`

The deprecated package can be replaced one-for-one.

```diff
- import { initNodeFederation } from '@softarc/native-federation-node';
+ import { initNodeFederation } from '@softarc/native-federation-orchestrator/node';

  await initNodeFederation({
-   remotesOrManifestUrl: './dist/browser/federation.manifest.json',
-   relBundlePath: '../browser',
+ });
+
+ await initNodeFederation('./dist/browser/federation.manifest.json', {
+   hostRemoteEntry: './dist/browser/remoteEntry.json',
  });
```

Notable differences:

- The signature is `initNodeFederation(manifest, options)` to match the browser
  `initFederation`, rather than a single options bag.
- `relBundlePath` is gone. Point `hostRemoteEntry` directly at your host's
  `remoteEntry.json` (path, `file://`, or http URL).
- The package no longer writes `node.importmap` or `federation-resolver.mjs`
  to your cwd. Everything is handed to the loader in-memory via
  `MessageChannel`.
- Version resolution, shared scopes, integrity, and dynamic remote registration
  now work on the server exactly as they do in the browser — none of these
  existed in the old package.

The old `nfstart` CLI is not ported. If you previously relied on it, replace
it with a three-line entry script — see the [Quick start](#quick-start) above.

## Example: SSR bootstrap

```js
// server.entry.mjs
import { initNodeFederation } from '@softarc/native-federation-orchestrator/node';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BROWSER = resolve(process.cwd(), 'dist/browser');

await initNodeFederation(pathToFileURL(resolve(BROWSER, 'federation.manifest.json')).href, {
  hostRemoteEntry: pathToFileURL(resolve(BROWSER, 'remoteEntry.json')).href,
  logLevel: 'warn',
});

// Now bring up the actual server — any of its imports that resolve to a
// federated module go through the loader.
await import('./server.mjs');
```

## Example: integration tests

The Node entry is also handy as a way to load federated modules from a test
runner without standing up a browser:

```js
import { initNodeFederation } from '@softarc/native-federation-orchestrator/node';

const { loadRemoteModule } = await initNodeFederation(
  { 'team/remote-a': './dist/browser/remote-a/remoteEntry.json' },
  { hostRemoteEntry: './dist/browser/remoteEntry.json' }
);

const { greet } = await loadRemoteModule('team/remote-a', './Hello');
expect(greet('world')).toBe('hello, world!');
```

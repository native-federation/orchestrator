# End-to-end suite

```
pnpm test-e2e              # the whole suite
pnpm exec playwright test -c e2e/playwright.config.ts symmetric  # one file
pnpm exec playwright test -c e2e/playwright.config.ts --ui       # interactive
```

Not part of `pnpm test`, which runs the unit suite under vitest.

## What "end to end" means here

Every spec runs the **real orchestrator in a real Chromium**, over a real network, and asserts on what
the browser ended up doing. Nothing is stubbed: `initFederation` is the published entry point, the import
map is installed by the library's own `replaceInDOM`, modules are loaded by its own `loadModuleFn`, and
storage is the browser's `sessionStorage`. The injected options only make a run observable and isolated
(the logger, so its output can be read from Node, the log level and a storage namespace), or are what a
test sets on purpose (`profile`, `strict`, a host remoteEntry, shim mode).

Concretely, that buys four kinds of assertion the previous jsdom suite could not make:

| assertion                | how                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| the map the browser reads | parsed out of the `<script type="importmap">` elements in the document, in commit order — not captured from a `setImportMapFn` spy |
| which build a remote runs | every remote's exposed module statically imports **every entrypoint its remoteEntry declares** and reports what each one resolved to (`nf.load`, `nf.loadAll`); chunk specifiers are probed with `nf.resolve` instead, since a chunk is not an entrypoint |
| the real download cost    | files the HTTP server actually served (`nf.downloads`, `nf.fetches`, `nf.chunkLoads`), and copies the page actually evaluated (`nf.copies`, `nf.buildsOf`) |
| a warm start             | `nf.init` is a page load; calling it twice against the same `sessionStorage` is the refresh a user gets                            |

A test that merely loads is already meaningful: if the map failed to cover an entrypoint some remote
declared, the static import throws and the test fails.

## The harness

`harness/` is the whole apparatus, in five pieces:

- **`portfolio.ts`** — the declaration layer. `dep()` / `remote()` build v5 `remoteEntry` documents,
  the chunks to preload listed in the entry's `chunks`, imported relatively unless `withBareChunks()` gives them bare names;
  `fixture()` loads a recorded one from [`fixtures/`](fixtures/README.md), converted from its v4 shape. `SCOPE` holds the origins the
  specs use, `mfe1`–`mfe5`, numbered in the order a portfolio declares them and carrying no meaning of
  their own.
- **`server.ts`** — one HTTP server that dispatches on the `Host` header, and compiles a portfolio into
  the files a browser needs: each `remoteEntry.json`, one ES module per declared entrypoint, one per
  exposed module, one per chunk, and the graph file of a remote with an `importGraph`. Chromium is launched with `--host-resolver-rules=MAP * 127.0.0.1:<port>`,
  so `http://mfe1/` really is a separate origin to the browser — real CORS, real `Referer`, real
  import-map scope matching. The generated externals record themselves in `globalThis.__nfCopies` on
  evaluation, which is how copy counts are measured rather than inferred.
- **`boot.ts`** — runs in the page, bundled by esbuild straight from `src/lib`. Exposes `init` and
  `initRemoteEntry`, plus readers and actions (`maps`, `load`, `lazy`, `resolve`, `preload`, `links`, `copies`,
  `storage`, `session`, `graph`, `resolved`) on `window.__nfe2e`. Loaded as a
  **classic** script on purpose: a `type="module"` boot would itself be a module load, and a native
  import map has to be installed before the first one.
- **`federation.ts`** — the Playwright fixture. Server and browser are worker-scoped, `nf` is per test.
  After every passing test under `pooling/` it also asserts `nf.tears()` is empty on the last page.
- **`coherence.ts`** — the measures taken off a whole portfolio rather than one external: which tag each
  external is still shared at, which packages ended up split across two tags, which Angular minor lines
  each remote's code actually holds.

Native import maps are the default. `{ shim: true }` switches a test to the
`useShimImportMap({ shimMode: true })` configuration, served with es-module-shims.

## The specs — one file per permutation of the feature

Pooling coordinates a *family* of externals — a monorepo's packages, which are only safe when they come
from one build. Two gates decide whether a remote may take the dedups the resolver granted it: a remote
that is version-incompatible on any member serves its whole family from its own build or runs another
remote's build in a subpool, and so does a remote for which no single build ships every specifier it
imports at versions it accepts.

The files are organized by what the *portfolio* looks like, not by which field of a `remoteEntry` it uses,
because that is what decides the verdict: whether the remotes of a family declare the same members, and
which shape the build emitted them in.

| spec            | the permutation it covers                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flag`          | **the only file about the harness `pooling` option** (label every scoped external with its npm scope, as the build does by default). One portfolio, labelled and unlabelled: the split family it prevents, the sibling it stops bridging, the two-major shared set it repairs, the dynamic path, what it costs (one download on the minimal case, nothing on the capture), and the boundary — an explicit `pool` label works without scope labels, entrypoint coverage is decided identically either way |
| `membership`    | what puts two externals in one family: npm scope, `pool` label, `shareScope`, `singleton`, multiple entrypoints of one package                                                                                                                                                          |
| `symmetric`     | **families whose remotes declare the same members**, so only version lines differ: patch drift, minor gap, major gap, mutually exclusive pins, a 2-2 split with no majority, all-or-nothing islanding, host precedence, and the copy-weighted election (`profile.latestSharedExternal`, tiebreaks) |
| `asymmetric`    | **families whose remotes declare different members**: containment, ragged coverage, disjoint builds, sole-provided members and entrypoints leaving the shared set with their island, the cascade to a fixed point |
| `entrypoints`   | asymmetry inside one package — the `entries` field: widest-remote basis, a remote on its own build and what it costs in builds on the page, a remote joining an already-resolved version. A **resolver** policy, not a pooling one                  |
| `declared-packages` | libraries deeper than their npm name, published dense as packages of their own (core's `.package()`): served apart when every build agrees, so a host importing one no longer scopes the other; grouped by npm name again when an older build ships them together, and the all-older baseline that scopes them |
| `lifecycle`     | warm reload, incremental portfolios, the manifest-as-URL form, the dynamic path with both gates mirrored (including that the dynamic verdicts are persisted, so a reload reproduces the delta), and how the browser treats a second import map |
| `incremental`   | an incremental init re-elects a pool as a unit when any member is dirty, so a joiner that ships only some members never leaves the rest on last run's pooling verdict; a label-formed pool on a warm cache; the stored tag order surviving pooling |
| `provenance`    | the provenance promise: portfolios in which a remote used to run a coupled family assembled from builds that never shipped it together, on the init and dynamic path, including the second hop and manifest-order dependence — each ending with one build, or every member at its own declared tag |
| `dynamic-keys`  | a runtime load never re-declares a key the committed map already has: a remote follows the page's build for every entrypoint of a package or runs every entrypoint from its own build. Runs on native import maps and in es-module-shims with `mapOverrides` off |
| `late-remote`   | remotes loaded at runtime that ship a package some file already resolved from a scope, for which a browser drops the new `imports` row: the remote that opens the package, the next one that follows it, and a page whose own import map serves it. Runs on native import maps and in es-module-shims with `mapOverrides` off and on |
| `capture`       | the recorded portfolios in `fixtures/` — real entries, 6–37 externals each, a non-global share scope, two in the older flat format — as the check that the rules compose on input nobody designed for them |

## `dynamic/` — runtime loads after the page changed

Uses the harness. A remote loaded after a second `initFederation` must run the copy the page already has, not a
second one, on native import maps and in es-module-shims with `mapOverrides` off. A remote that follows a relative one
must still find its files after a route change, on native import maps only.

## `integrity/` — an enforced `Integrity-Policy`

Uses the harness with `{ policy: true }`, which serves the page with an `Integrity-Policy` header, so the browser
blocks every module script without a hash in the import map. Remotes, their shared packages and their chunks must all
run, cold, warm and after a runtime load. The same page with one hash missing must be blocked.

## `preload/` — preloading against real requests

Uses the harness. It checks what the library hands `preloadInDOM` against what the browser then requests:
each preloaded file is downloaded once, never twice, and a file of a copy the map does not serve is never
downloaded. Runs on native import maps and in es-module-shims shim mode, plus, on native import maps only, a
module's lazy chunk imported at runtime, relative and bare, with its integrity row, and the case of an eager preload followed by a later import map.

## `devtools/` — the import graph against the browser

Uses the harness. Every file of a remote with an `importGraph` records what its own `import.meta.resolve` says about
each name it imports, and `loadImportGraph()` must give the same answers: with remotes loaded at runtime, on a warm
page, in the `strict` share scope, in nested folders and after a route change. Runs on native import maps and in
es-module-shims with `mapOverrides` off and on. A relative remote loaded after a route change runs on native import maps
only, since es-module-shims keeps the base URL of the page's start. One documented limit, a host's own import map, is
pinned with the exact lines that differ.

## `legacy/` — remotes built with Native Federation 4

Uses the harness. A fleet of `mfe1`, `mfe2` and `legacy/v410` from [`fixtures/`](fixtures/README.md), served in
the core 4.x shape they were recorded in, plus a harness-emitted v5 remote, booted with
`convertLegacyRemoteEntryFn`, so `convertV4RemoteEntry` runs in the page. Every exposed module loads, the v5
remote's lazy chunk is imported, and each chunk and preloaded file is downloaded once. Runs on native import
maps and in es-module-shims shim mode, and once through `src/scripts/quickstart.ts`, which must emit
`orch.init-ready` on `__NF_BUS__`.

## `fetch/` — remotes that fail to load

Uses the harness, whose server never answers `?stall=headers` and never ends its answer to `?stall=body`. With a
short `fetchTimeoutMs`, remotes that stall either way are skipped and a healthy one loads.

`failed-remotes` runs the retry example of `docs/version-resolver.md`, read from that file: a remote that is a
404 at init loads once its server is back.

## `storage/` — the stored cache

Uses the harness. `tabs` lets two tabs share `localStorage`. In `cold-retry` a page starts again without a cache that
makes it fail after a major upgrade, and ends with one import map, while a second init on one page is still refused;
it runs on native import maps and in es-module-shims.

## `sse/` — the build-notification stream

A second, self-contained group. It exercises `createSSEHandler` rather than `initFederation`, so it
does not use `harness/` and brings its own HTTP server: the federation harness serves remote entries,
not event streams.

Hot reload opens an SSE stream per remote, and the per-origin connection cap is browser-global rather
than per-tab, so the adapter elects one tab per endpoint with a Web Lock and relays the reload to the
rest over a `BroadcastChannel`. Web Locks, `BroadcastChannel` and `EventSource` are all browser
primitives a mocked `LockManager` cannot stand in for, and the claim being made is a negative one —
a second tab opens **no connection at all** — which is only visible as the server's count of requests
for the stream. A tab that dials and hangs up has already spent the slot the fix exists to save.

`sse/boot.ts` runs the real adapter in the page. Only `reloadBrowserFn` is stubbed, and only so that a
reload can be counted instead of wiping the page counting it; one test opts back in to the library's
real `window.location.reload`, because the leader broadcasts and navigates away in the same turn and a
stub would hide whether the message still lands.

Step-level guards live next to the steps under `src/lib/core/2.app/steps/`.

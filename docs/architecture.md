[< back](./../README.md)

# Native Federation Architecture

`@softarc/native-federation-orchestrator` is a runtime orchestration library that enables micro frontends to be dynamically loaded and integrated into HTML pages. The library manages dependency resolution, module discovery, and module loading to create a unified application from independently deployed micro frontends.

## Core Problem and Solution

**Problem**: Server-side rendered applications (PHP, Ruby, Java, ASP.NET) need to integrate micro frontends that are built and deployed independently by different teams, while optimizing shared dependencies and avoiding version conflicts.

**Solution**: `@softarc/native-federation-orchestrator` provides a runtime system that:

- Discovers available micro frontends through manifest files
- Resolves dependency conflicts automatically using semantic versioning
- Generates optimized import maps for efficient browser loading
- Enables on-demand component loading with a simple API

## System Overview

The library implements a multi-stage orchestration process to integrate distributed micro frontends:

```mermaid
sequenceDiagram
    participant Host as Your Website
    participant Feed as Manifest Source
    participant MFE1 as Micro Frontend 1
    participant MFE2 as Micro Frontend 2

    Host->>Host: Initialize native federation
    Host->>Feed: "What micro frontends are available?"
    Feed-->>Host: Here's the list (manifest.json)
    Host->>MFE1: "Tell me about your components and dependencies"
    MFE1-->>Host: Here's my metadata (remoteEntry.json)
    Host->>MFE2: "Tell me about your components and dependencies"
    MFE2-->>Host: Here's my metadata (remoteEntry.json)
    Host->>Host: Process all information and create import map
    Host->>MFE1: Load specific component
    MFE1-->>Host: Here's your component!
```

**In simple terms:**

1. Your website asks "What micro frontends can I use?"
2. Each micro frontend says "Here's what I offer and what I need"
3. The orchestrator figures out the most efficient way to load the remotes
4. Components are loaded on-demand when needed

## Key Concepts

### 1. Manifest - The Service Directory

The **manifest** serves as a registry that maps "remote" (micro frontend) names to their remoteEntry.json (metadata file) locations:

```json
{
  "shopping-cart": "https://ecommerce-team.com/remoteEntry.json",
  "user-profile": "https://user-team.com/remoteEntry.json",
  "payment-widget": "https://payments-team.com/remoteEntry.json"
}
```

This enables decentralized deployment and management of micro frontends and provides a central place to discover and fetch the latest versions of all the micro frontends.

### 2. RemoteEntry - The Component Metadata

Each micro frontend provides a **remoteEntry.json** file that describes its available components and dependencies:

```json
{
  "$version": "v5",
  "name": "shopping-cart",
  "exposes": [
    { "key": "./CartButton", "outFileName": "cart-button.js" },
    { "key": "./CartSummary", "outFileName": "cart-summary.js" }
  ],
  "shared": [
    {
      "packageName": "react",
      "entries": { "react": "react.js" },
      "version": "18.2.0",
      "requiredVersion": "^18.0.0",
      "singleton": true,
      "strictVersion": true,
      "preload": true
    }
  ],
  "chunks": {
    "react-3f2a9c01": { "packages": ["react"], "eager": ["chunk-ABCD1234.js"] }
  }
}
```

**Specification:**

- **$version**: The format of the file; core 5 writes `"v5"`. An entry with `"v4"` or no `$version` is converted to this shape when it is fetched, by `convertLegacyRemoteEntryFn` (see [Remotes built with Native Federation 4](./config.md#remotes-built-with-native-federation-4)); nothing after the fetch reads the older shape.
- **name**: The name of the remote
- **version**: Optional. The app's own version, as the build wrote it. It is stored with the remote for tools to read; the orchestrator itself does not use it.
- **exposes**: Available components for consumption
- **shared**: Dependencies that can be shared with other micro frontends, also referred to as "externals".
- **chunks** and **chunkImports**: Optional. The internal chunks of each build, with the ones to preload, and the chunks the remote imports by a bare name (see [Chunks](#chunks)).
- **importGraph**: Optional. The name of the file that lists what each of the remote's files imports. It is stored with the remote and only read for tools (see [The import graph](./config.md#the-import-graph)).

### 3. Optimized Dependency Resolution

The system optimizes dependency sharing across multiple remotes/micro frontends. Consider three teams with React requirements:

- **Team A**: Requires React 18.2.0
- **Team B**: Requires React 18.1.0
- **Team C**: Requires React 17.0.0 (legacy system)

The resolution process:

1. **Compatibility Analysis**: Determines version compatibility between requirements
2. **Optimal Version Selection**: Chooses React 18.2.0 for shared use (Teams A and B)
3. **Incompatible Version Handling**: Provides scoped React 17.0.0 for Team C

**Outcome**: Two downloads instead of three, optimizing bandwidth and load time.

> Read more about dependency resolving [here](./version-resolver.md)

## Understanding the domain

The following sections detail the specific data formats and structures used throughout Native Federation.

```mermaid
graph TD
    A[**Manifest**<br />manifest.json] --> B[**Remote 1**<br />remoteEntry.json]
    A --> C[**Remote 2**<br />remoteEntry.json]

    B --> E[Component A]
    B --> F[Component B]

    C --> G[Component C]
    C --> H[Component D]

    B --> J[Dependencies]
    C --> K[Dependencies]

```

### Manifest.json

The manifest serves as the entry point, mapping micro frontend names to their metadata locations. The manifest enables runtime discovery and supports environment-specific deployments without recompilation.

```json
{
  "team/mfe1": "https://example.org/mfe1/remoteEntry.json",
  "team/mfe2": "https://example.org/mfe2/remoteEntry.json"
}
```

The directory containing the remoteEntry.json file (`https://example.org/mfe1/` in this example) becomes the "scope" for that micro frontend. All JavaScript ESM URLs are resolved relative to this scope, and scoped dependencies use this path as their namespace in the import map.

### RemoteEntry.json

The remoteEntry.json file contains comprehensive metadata about a micro frontend's capabilities and requirements. This metadata drives the entire orchestration process.

```mermaid
classDiagram
    FederationInfo *-- ExposesInfo
    FederationInfo *-- DenseSharedInfo
    FederationInfo *-- BundleChunks

    class FederationInfo {
        $version?: string
        name: string
        version?: string
        exposes: ExposesInfo[]
        shared: DenseSharedInfo[]
        chunks?: Map<.string, BundleChunks>
        integrity?: Map<.string, string>
        chunkImports?: Map<.string, string>
        buildNotificationsEndpoint?: string
        importGraph?: string
    }
    class BundleChunks{
        packages?: string[]
        eager?: string[]
        other?: string[]
        exposes?: Map<.string, string[]>
    }
    class ExposesInfo{
        key: string
        outFileName: string
        element?: string
        dev?: object
    }
    class DenseSharedInfo{
        singleton: boolean
        strictVersion: boolean
        requiredVersion: string
        version?: string
        packageName: string
        entries: Map<.string, string>
        shareScope?: string
        pool?: string
        preload?: true
        dev?: object
    }
```

#### Example RemoteEntry.json

```json
{
  "$version": "v5",
  "name": "team/remote1",
  "exposes": [{ "key": "./comp-a", "outFileName": "component-a.js" }],
  "shared": [
    {
      "version": "1.2.3",
      "requiredVersion": "~1.2.1",
      "strictVersion": false,
      "singleton": true,
      "packageName": "dep-a",
      "entries": { "dep-a": "dep-a.js" },
      "preload": true
    },
    {
      "version": "4.5.6",
      "requiredVersion": "^4.1.1",
      "strictVersion": true,
      "singleton": false,
      "packageName": "dep-b",
      "entries": { "dep-b": "dep-b.js" }
    }
  ],
  "chunks": {
    "dep_a-3f2a9c01": { "packages": ["dep-a"], "eager": ["chunk-ABCD1234.js"] }
  },
  "integrity": {
    "component-a.js": "sha384-…",
    "dep-a.js": "sha384-…",
    "dep-b.js": "sha384-…",
    "chunk-ABCD1234.js": "sha384-…"
  }
}
```

The optional `integrity` map (added by `@softarc/native-federation` when built with `features.integrityHashes: true`) carries an SRI hash per emitted file, keyed by file name. The orchestrator resolves those the page can use to absolute URLs, whether the import map has an entry for the file or not, and emits them under the `integrity` block of the generated import map. See [Security — Subresource Integrity](./security.md#subresource-integrity) for the end-to-end trust chain.

#### Shared External Properties

| Property        | Description                                                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| version         | The actual version of the dependency provided by this micro frontend                                                                                              |
| requiredVersion | Version range this micro frontend is compatible with (enables clustering)                                                                                         |
| strictVersion   | Will make sure the remote receives a compatible version when the external is shared, even if that means loading multiple versions of the dependency               |
| singleton       | Allows the dependency to be shared and used by other remotes that need it.                                                                                        |
| shareScope      | Allows for sharing dependencies in a specific group instead of globally, allowing for clusters of shared externals. the `"strict"` shareScope is a special scope. |
| packageName     | Dependency identifier for resolution                                                                                                                              |
| entries         | Every specifier of the package the build ships, mapped to its file path relative to the micro frontend's scope                                                     |
| pool            | Optional pool label: externals with the same label are resolved as one family (see [Pooling](#pooling))                                                           |
| preload         | Optional: preload this external's files once the import map is committed (see [Preloading](./config.md#preloading))                                              |
| dev             | Optional development configuration containing entryPoint information                                                                                              |

#### <a id="chunks"></a> Chunks

When `@softarc/native-federation` builds a remote it may split shared packages and exposed modules into internal chunks. By default the built files import a chunk relatively (`./chunk-KNRTCTBX.js`). The browser resolves that against the importing file, which lives in the folder of the remote that built it, so the import map has no entry for it, also when another remote runs that file.

A build can be set to import its chunks by bare names instead, and builds of Native Federation 4 always do. Those names need the import map, so the remoteEntry lists them once for the whole remote in `chunkImports`, lazy chunks included:

```json
{
  "exposes": [
    { "key": "./comp-a", "outFileName": "component-a.js" }
  ],
  "chunks": {
    "exposed": { "exposes": { "./comp-a": ["chunk-KNRTCTBX.js"] } }
  },
  "chunkImports": {
    "chunk-KNRTCTBX": "chunk-KNRTCTBX.js",
    "chunk-LMMPSTGA": "chunk-LMMPSTGA.js"
  }
}
```

The orchestrator maps every name in the scope of the remote that lists it, for every remote in the cache. It reads the names as they are, never deriving one from a file name. A consumer that runs another remote's copy of a package therefore resolves that copy's chunks against the remote that built them.

`chunks` has at most one row per bundle, by bundle name. A bundle with nothing to list has none, unless it holds several packages and the build has integrity hashes:

- `packages`: the shared packages built in the bundle.
- `eager`: the chunks its packages with `preload: true` import statically, directly or through other files. They are preloaded with such a package, not with the others (see [Preloading](./config.md#preloading)).
- `other`: the bundle's other scripts, such as lazy chunks, listed only when the build has integrity hashes. The page doesn't need their hashes when it takes none of the bundle's `packages` from this remote.
- `exposes`: only in the row `exposed`, the one bundle of all exposed modules. It lists the chunks to preload with each module, by `key`.

A package that no row names has no chunks to preload. The orchestrator stores the lists as `eagerChunks`, with each exposed module and each copy that has `preload`.

### Understanding the stored remoteEntries

After processing the remoteEntry.json files, the library stores the shared components and dependencies in memory to be used when the importMap is generated:

> exposed on `import * from '@softarc/native-federation-orchestrator/sdk'`

#### Remote Information Cache

```mermaid
classDiagram
    Remotes *-- RemoteInfo
    RemoteInfo *-- RemoteModule
    RemoteInfo *-- HashRow

    class Remotes {
        Map<.string, RemoteInfo>
    }

    class RemoteInfo {
        remoteEntryUrl: string
        scopeUrl: string
        version?: string
        exposes: RemoteModule[]
        integrity?: HashRow[]
        chunkImports?: Map<.string, string>
        importGraph?: string
    }

    class HashRow {
        packages?: string[]
        hashes: string[]
    }

    class RemoteModule{
        moduleName: string
        file: string
        eagerChunks?: string[]
    }
```

Think of this as a local directory of available components:

```javascript
// What gets stored for each micro frontend
{
    "shopping-cart": {
        scopeUrl: "https://ecommerce-team.com/",
        exposes: [
            { moduleName: "./CartButton", file: "cart-button.js" },
            { moduleName: "./CartSummary", file: "cart-summary.js" }
        ]
    }
}
```

When `loadRemoteModule("shopping-cart", "./CartButton")` is called, the system references this cached information to locate the exact resource.

#### External Dependencies Cache

Dependencies are categorized into two types based on their singleton property. `true` => `SharedExternal` and `false` => `ScopedExternal`:

```mermaid
classDiagram
    SharedExternals *-- shareScope
    shareScope *-- SharedExternal
    SharedExternal *-- SharedVersion
    SharedVersion *-- SharedVersionMeta
    ScopedExternals *-- ScopedExternal
    ScopedExternal *-- ScopedVersion

    class SharedExternals {
        Map<.string, shareScope>
    }
    class shareScope {
        Map<.string, SharedExternal>
    }
    class SharedExternal {
        dirty: boolean
        poolName?: string
        poolWinner?: string
        servingBuild?: string
        versions: SharedVersion[]
    }
    class SharedVersion{
        tag: string
        host: boolean
        action: 'skip'|'scope'|'share'
        remotes: SharedVersionMeta[]
    }
    class SharedVersionMeta{
        entries: Map<.string, string>
        requiredVersion: string
        strictVersion: boolean
        cached: boolean
        name: string
        eagerChunks?: string[]
        pool?: string
        servedBy?: string
        poolCause?: 'incompatible'|'uncovered'|'conflict'
        preload?: true
        dev?: true
    }
    class ScopedExternals {
        Map<.string, ScopedExternal>
    }
    class ScopedExternal {
        Map<.string, ScopedVersion>
    }
    class ScopedVersion{
        tag: string
        entries: Map<.string, string>
        eagerChunks?: string[]
        preload?: true
    }
```

#### Example Cached Externals

Both sections of the stored `cache` document; `entries` maps every specifier a copy ships to its file, and `eagerChunks` is the list from the remote's `chunks`, kept only on a copy with `preload`; `chunkImports` is stored with the remote. Scoped externals are stored per remote name. The action field is calculated during the dependency resolution phase:

```json
{
  "shared": {
    "__GLOBAL__": {
      "dep-a": {
        "dirty": false,
        "versions": [
          {
            "tag": "1.2.3",
            "host": false,
            "action": "share",
            "remotes": [
              {
                "entries": { "dep-a": "dep-a.js" },
                "name": "team/mfe1",
                "requiredVersion": "~1.2.1",
                "strictVersion": false,
                "cached": true,
                "eagerChunks": ["chunk-ABCD1234.js"],
                "preload": true
              },
              {
                "entries": { "dep-a": "dep-a.js" },
                "name": "team/mfe2",
                "requiredVersion": "~1.2.1",
                "strictVersion": false,
                "cached": false
              }
            ]
          },
          {
            "tag": "1.2.2",
            "host": false,
            "action": "skip",
            "remotes": [
              {
                "entries": { "dep-a": "dep-a.js" },
                "name": "team/mfe2",
                "requiredVersion": "^1.2.1",
                "strictVersion": true,
                "cached": false
              }
            ]
          }
        ]
      }
    },
    "custom-scope": {
      "dep-c": {
        "dirty": false,
        "versions": [
          {
            "tag": "1.2.4",
            "host": false,
            "action": "share",
            "remotes": [
              {
                "entries": { "dep-c": "dep-c.js" },
                "name": "team/mfe1",
                "requiredVersion": "~1.2.1",
                "strictVersion": false,
                "cached": true
              }
            ]
          },
          {
            "tag": "1.2.3",
            "host": false,
            "action": "skip",
            "remotes": [
              {
                "entries": { "dep-c": "dep-c.js" },
                "name": "team/mfe2",
                "requiredVersion": "~1.2.1",
                "strictVersion": false,
                "cached": false
              }
            ]
          }
        ]
      }
    }
  },
  "scoped": {
    "team/mfe1": {
      "dep-b": {
        "tag": "4.5.6",
        "entries": { "dep-b": "dep-b.js" }
      }
    }
  }
}
```

### Generated Import Map

The final import map provides the browser with optimized module resolution instructions:

```json
{
  "imports": {
    // Shared components
    "shopping-cart/./CartButton": "https://ecommerce-team.com/cart-button.js",
    "shopping-cart/./CartSummary": "https://ecommerce-team.com/cart-summary.js",

    // Shared externals
    "dep-a": "https://example.org/mfe1/dep-a.js"
  },
  "scopes": {
    // Scoped externals
    "https://example.org/mfe1/": {
      "dep-b": "https://example.org/mfe1/dep-b.js",
      "dep-c": "https://example.org/mfe1/dep-c.js",

      // The chunks mfe1 imports by a bare name: here one of a Native Federation 4 build
      "@nf-internal/chunk-ABCD1234": "https://example.org/mfe1/chunk-ABCD1234.js"
    },
    "https://example.org/mfe2/": {
      "dep-c": "https://example.org/mfe1/dep-c.js"
    }
  },
  "integrity": {
    // The files the page can use that a remoteEntry.json published a hash for
    "https://ecommerce-team.com/cart-button.js": "sha384-…",
    "https://example.org/mfe1/dep-a.js":         "sha384-…"
  }
}
```

This structure enables:

- **Global sharing** via the imports object (dep-a downloads once, used everywhere compatible)
- **Scoped isolation** via the scopes object (dep-b only loads for its specific micro frontend)
- **Grouped externals** Reusing compatible externals with the same `shareScope` to minimize downloads even more!
- **Optimal caching** through strategic version selection and reuse
- **Tamper-evident loads** via the optional `integrity` block — see [Security — Subresource Integrity](./security.md#subresource-integrity)

## Caching and Performance

### Storage Options

If configured, the browser can remember and prioritize shared externals utilizing browser storage options:

| Storage Type         | Lifetime         | Best For                                          |
| -------------------- | ---------------- | ------------------------------------------------- |
| **Memory** (default) | Single page load | Development, testing                              |
| **Session Storage**  | Browser session  | Multi-page websites                               |
| **Local Storage**    | Persistent       | Aggressive caching over multiple browser sessions |

### Optimization Strategies

1. **Skip Cached Remotes**: Don't re-fetch metadata for known micro frontends
2. **Reuse Resolved Dependencies**: Remember which versions were chosen
3. **Prioritize Host Versions**: Give preference to host-specified dependency versions
4. **Minimize Downloads**: Choose versions that maximize sharing

> Read more about configuration options [here](./config.md)

## Implementation Example

Consider an e-commerce site with distributed team ownership:

```html
<!-- Your main page -->
<script type="application/json" id="mfe-manifest">
  {
    "product-catalog": "https://catalog-team.com/remoteEntry.json",
    "shopping-cart": "https://cart-team.com/remoteEntry.json",
    "user-account": "https://account-team.com/remoteEntry.json"
  }
</script>
```

**Execution Flow:**

1. **Manifest Processing**: System discovers 3 micro frontends
2. **Metadata Collection**: Each team provides component and dependency information
3. **Dependency Resolution**: All teams can reuse shared dependencies like React.
4. **Import Map Generation**: Browser receives optimized loading instructions
5. **Runtime**: Components become available via `loadRemoteModule()` and can be imported on demand (lazy).

**Architectural Benefits:**

- ✅ Independent team deployment cycles
- ✅ Shared dependencies download once
- ✅ Minimal inter-team coordination required
- ✅ Automatic performance optimization

## Configuration Impact

Different configuration options change how the system behaves:

```javascript
// Conservative approach - maximize safety
{
    strict: true,                    // Fail on version conflicts
    profile: { latestSharedExternal: false }, // Optimize for compatibility
    storage: sessionStorage          // Remember across pages
}

// Aggressive approach - maximize performance
{
    strict: false,                   // Warn but continue on conflicts
    profile: { latestSharedExternal: true },  // Always use latest versions
    storage: localStorage            // Shared by all tabs; needs one URL per remote build
}
```

> Read more about configuration options [here](./config.md)

## Source Code Organization

The repository is organized **flow-first**: every published subpath of the package maps to one folder under `src/lib/`, and the `*.index.ts` barrels at the root of `src/lib/` define the public API of each subpath. To find the code behind a subpath, open its folder; to see what a subpath exposes, read its barrel.

| Subpath (import)                            | Source folder                    | Entry barrel                |
| ------------------------------------------- | -------------------------------- | --------------------------- |
| `@softarc/native-federation-orchestrator`   | `src/lib/core/`                  | `src/lib/index.ts`          |
| `…/sdk`                                     | `src/lib/core/` (re-export view) | `src/lib/sdk.index.ts`      |
| `…/options`                                 | `src/lib/core/` (config surface) | `src/lib/options.index.ts`  |
| `…/audit`                                   | `src/lib/audit/`                 | `src/lib/audit.index.ts`    |
| `…/node`                                    | `src/lib/node/`                  | `src/lib/node.index.ts`     |
| `…/module-federation`                       | `src/lib/module-federation/`     | `src/lib/module-federation.index.ts` |
| `…/v4`                                      | `src/lib/v4/`                    | `src/lib/v4.index.ts`       |
| `…/import-graph`                            | `src/lib/import-graph/`          | `src/lib/import-graph.index.ts` |
| `…/quickstart.mjs`, `…/quickstart-v5.mjs`, `…/node-loader/loader.mjs` | `src/scripts/` | (standalone script bundles) |

### Core

`src/lib/core/` contains the init flow — everything `initFederation()` needs — and keeps the hexagonal (ports & adapters) layering. The folder numbers encode the dependency direction: higher numbers may import lower ones, never the reverse.

```
core/
  1.domain/            Pure domain contracts, their invariants and pure policy (remote entries, externals, import maps, pooling)
  2.app/               Application logic
    flows/               The pipelines: which steps run in which order (init, initRemoteEntry)
    steps/               The pipeline steps, numbered by the step they log as (1-6 init, 7-9 initRemoteEntry, 0 rollbackChanges)
    driver-ports/        Contracts the steps fulfil (composed by the flows, driven by the entry points)
    driving-ports/       Contracts the steps consume (fulfilled by adapters)
    config/              Configuration contracts
  3.adapters/          Browser, http, storage, version-check and remote-entry implementations of the driving ports
  4.config/            Default config handlers (logging, storage, import-map, mode, host)
  5.di/                Wiring: driver/adapter/config factories and the federation result builder
  init-federation.ts   createInitFederation(), which makes the public initFederation()
```

The dynamic flow is part of core: `initFederation()` always returns an `initRemoteEntry` function, built from the same flow factory as the initial pipeline.

### Flows and platforms

- `audit/` — the externals audit (`/audit`). Depends on core's contracts.
- `node/` — the Node platform (`/node`): fs-based adapters, the node-loader client, and `initNodeFederation()`. Runs core's flows with its own adapters injected.
- `module-federation/` — the Module Federation bridge (`/module-federation`): `getShared()` reads the stored shared externals into MF share infos. Depends on core's domain and contracts.
- `v4/` — the Native Federation 4 remoteEntry converter (`/v4`). Depends on core's types only; `build.js` fails if any bundle other than `/v4` and `quickstart.mjs` includes it.
- `import-graph/` — the loader of the [import graph](./config.md#the-import-graph) (`/import-graph`). Depends on core's domain types only. Core knows it as the option `devtools.loadImportGraphFn`; `init-federation.ts` at the root of `src/lib/` passes it to `createInitFederation()` and so makes the public `initFederation()`. `build.js` fails if a bundle that shouldn't have it includes it, or if a host that only imports `createInitFederation` can't drop it.
- `utils/` — small shared helpers (`Optional`, path utils, `cloneEntry`).
- `testing/` — shared vitest mocks (not published).

### Dependency rules

> A visual map of these rules lives in [CONTRIBUTING.md](./../CONTRIBUTING.md#getting-started).

Enforced by ESLint (`no-restricted-imports` in `eslint.config.js`):

1. Internal code never imports a `*.index.ts` barrel — those are for package consumers only. Import the concrete module instead.
2. `audit`, `node`, `module-federation` and `import-graph` may depend on `core` and `utils`, never on each other. `core` depends on no flow folder.
3. `core/1.domain` is pure: it imports nothing from core's outer layers (`2.app`, `3.adapters`, `4.config`, `5.di`). Logging and storage stay with the caller: a domain function returns what the step should log or write (for example `buildPools` returns the externals whose pool label joined nothing, and the pooling step logs them).
4. Only `core/5.di` imports the pipeline steps (`core/2.app/steps/**`), which it wires into the flows. Everything else, flows and adapters included, reaches a step through its driver port. `src/lib/testing` is exempt, since the test harness runs the real steps.
5. A step never imports another step, i.e. any module `5.di` wires (`init.factory.ts`). Steps share code through `1.domain`, or through a template that is not itself a step, such as `store-remote-entry` (used by `process-remote-entries` and `update-cache`) or `apply-winner` (used by `determine-shared-externals` and `decide-serving-builds`).
6. Inside the domain, `core/1.domain/externals` never imports `core/1.domain/pooling`: pooling builds on the externals model, never the other way round.

### Pooling

[Dependency pooling](./version-resolver.md#dependency-pooling) follows the same layering. Its policy is pure and lives in `core/1.domain/pooling`; the two steps read the record through the storage port, call that policy, then log and write what it returns.

| Piece                                                                                  | Where                                                                                         |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Membership: pools from labels and package edges, each pool's name                      | `1.domain/pooling/membership.ts` (`buildPools`)                                               |
| The init plan: which pools to re-elect, which externals to strip of stale pool results | `1.domain/pooling/plan.ts` (`planElection`)                                                   |
| What each remote's build ships for a pool                                              | `1.domain/pooling/builds.ts`                                                                  |
| The rules both paths judge by: serves, agrees, the unwitnessed gap                     | `1.domain/pooling/rules.ts`                                                                   |
| The election: round 1, subpools, extension, each remote's placement                    | `1.domain/pooling/election.ts` (`elect`)                                                      |
| The records pooling writes: election rows, a moved copy, a rename, stripped results    | `1.domain/pooling/records.ts` (`memberRecord`)                                                |
| Stored pool results: detect them in a record or a scope                                | `1.domain/pooling/pool-state.ts`                                                              |
| The dynamic gate: the committed view, the verdict, the files it takes from the map     | `1.domain/pooling/gate.ts`                                                                    |
| The stored fields (`poolName`, `poolWinner`; `pool`, `servedBy`, `poolCause`)          | `1.domain/externals/external.contract.ts`, `1.domain/externals/version.contract.ts`           |
| The init step: plan, elect, log, write; throws under `strictExternalCompatibility`     | `2.app/steps/pooling/pool-shared-externals.ts`, port `for-pooling-shared-externals.port.ts`   |
| The dynamic step: judge the loaded remote, rewrite its actions, write its moved copies | `2.app/steps/pooling/pool-dynamic-externals.ts`, port `for-pooling-dynamic-externals.port.ts` |
| Mapping a subpool's copies onto its build (`servedBy`)                                 | `2.app/steps/generate-import-map.ts`                                                          |
| A pooled package's serving build: its pool's winner if shipped, else the widest copy   | `1.domain/externals/serving.ts` (`servingBuildOf`)                                            |
| Which copy publishes each specifier: the serving build's copy alone, else record order | `1.domain/externals/claims.ts` (`claimTable`, `versionClaims`)                                |
| Marking a pool's other members dirty when removing a remote empties a member           | `3.adapters/storage/shared-externals.repository.ts`                                           |

The two pipelines stay separate. Init runs `getRemoteEntries → processRemoteEntries → poolSharedExternals → determineSharedExternals → decideServingBuilds → generateImportMap → commitChanges → exposeModuleLoader` and re-elects every pool of a scope with a dirty external; pooling runs before `determine`, which leaves pooled externals alone. `decideServingBuilds` then stores one serving build per package in each share scope but `strict`, skipping a scope nothing wrote since it was last decided (see [One build per package](./version-resolver.md#one-build-per-package)). `generateImportMap` publishes each specifier from the copy that claims it: an external with a serving build publishes that build's copy alone, one without publishes its share rows' copies in record order; a skipped copy claims nothing. The `strict` scope has no serving build, so each of its tags publishes its own copies, basis first. `initRemoteEntry` runs `getRemoteEntry → updateCache → poolDynamicExternals → convertToImportMap → commitChanges`, or `rollbackChanges` when a step after `getRemoteEntry` fails: a committed import map cannot change, so it elects nothing and only judges the loaded remote against the committed record. `updateCache` decides each package the remote shares as a whole from what the committed map serves of it, recording the remote as the serving build of a package it opens, and `poolDynamicExternals` then judges the remote's pools (see [Scope and dynamic init](./version-resolver.md#scope-and-dynamic-init)). Its `commitChanges` marks the share scopes the load wrote as undecided, so the next init decides their serving builds again, keeping those of pooled packages whose pool is not elected again.

Adding a new flow means adding a new folder under `src/lib/`, a `<name>.index.ts` barrel next to the existing ones, and one bundle entry in `build.js`.

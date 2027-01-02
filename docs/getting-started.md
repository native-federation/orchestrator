[< back](./../README.md)

# Getting Started

This guide demonstrates how to integrate the @softarc/native-federation-orchestrator orchestrator into your application. The orchestrator is used to integrate micro frontends into any HTML page. As expected, the orchestrator uses the [native-federation mental model](https://www.npmjs.com/package/@angular-architects/native-federation) to share dependencies over the micro frontends and load ES modules.

Upgrading from orchestrator 4? See [Migrating to orchestrator 5](./migration-v5.md).

## Prerequisites

This library is part of the bigger native-federation mental model and covers the integration of remotes (a.k.a. micro frontend) in the shell (a.k.a. host) application. Therefore, this getting-started tutorial assumes:

- Basic HTML and JavaScript knowledge.
- The presence of one or more remotes with published `remoteEntry.json` files.

## Quick Integration

The simplest approach uses the pre-built runtime script with declarative configuration. This method requires no build tools or npm installation - everything is configured directly in HTML.

```html
<!DOCTYPE html>
<html>
  <head>
    <title>My Application</title>

    <!-- Define your micro frontends -->
    <script type="application/json" id="mfe-manifest">
      {
        "team/mfe1": "http://localhost:3000/remoteEntry.json",
        "team/mfe2": "http://localhost:4000/remoteEntry.json"
      }
    </script>

    <!-- Handle loaded modules -->
    <script>
      window.addEventListener(
        'mfe-loader-available',
        e => {
          // Load your micro frontends
          e.detail.loadRemoteModule('team/mfe1', './Button');
          e.detail.loadRemoteModule('team/mfe2', './Header');
        },
        { once: true }
      );
    </script>

    <!-- Include the orchestrator -->
    <script src="https://unpkg.com/@softarc/native-federation-orchestrator@4.10.0/quickstart.mjs"></script>
  </head>
  <body>
    <!-- Use your loaded components -->
    <my-header></my-header>
    <my-button>Click me</my-button>
  </body>
</html>
```

### Understanding the HTML Structure

The quick integration relies on three essential HTML components that work together to bootstrap the micro frontend system:

**Manifest Declaration**<br />
The manifest script tag tells the system where to find your micro frontends. The `id="mfe-manifest"` attribute is required because the quickstart runtime specifically searches for this element when initializing. Without this exact ID, the runtime cannot discover your micro frontends.

```html
<script type="application/json" id="mfe-manifest">
  {
    "team/mfe1": "http://localhost:3000/remoteEntry.json",
    "team/mfe2": "http://localhost:4000/remoteEntry.json"
  }
</script>
```

Each entry maps a logical name (like "@team/component") to the URL of that micro frontend's metadata file. The runtime fetches these URLs to understand what components are available and what dependencies they need.

> 🧠 In production environments it would make more sense to fetch the manifest from some sort of micro frontend discovery service or feed.

Manifest entries can also be supplied as objects to pin a remoteEntry.json against an SRI hash (the orchestrator verifies the bytes before parsing). Both forms can coexist:

```json
{
  "team/mfe1": "http://localhost:3000/remoteEntry.json",
  "team/mfe2": {
    "url": "http://localhost:4000/remoteEntry.json",
    "integrity": "sha384-…"
  }
}
```

> See [Security — Subresource Integrity](./security.md#subresource-integrity) for the full picture, including pinning the manifest URL itself and propagating module hashes into the import map.

**Event Handler Setup**<br />
The micro frontend loading process is asynchronous - the runtime needs time to fetch metadata, resolve dependencies, and set up import maps. The `mfe-loader-available` event signals when this process is complete and the `loadRemoteModule` function is ready to use.

```html
<script>
  window.addEventListener(
    'mfe-loader-available',
    event => {
      const { loadRemoteModule } = event.detail;

      loadRemoteModule('team/mfe1', './Button');
      loadRemoteModule('team/mfe2', './Header');
    },
    { once: true }
  );
</script>
```

The `{ once: true }` option ensures the event handler only runs once, preventing duplicate loading if the event somehow fires multiple times. Each `loadRemoteModule` call fetches and initializes a specific micro frontend. This function typically triggers side effects like registering custom elements rather than returning component instances directly.

**Runtime Inclusion**
The runtime script performs all the orchestration work: fetching the manifest, processing metadata, resolving dependencies, and setting up the browser's module loading system.

```html
<script src="https://unpkg.com/@softarc/native-federation-orchestrator@latest/quickstart.mjs"></script>
```

This script must be loaded after (so below in the HTML) the manifest and event listeners are defined, as it immediately begins looking for the manifest and will fire the `mfe-loader-available` event once initialization completes.

It also converts the metadata of remotes built with Native Federation 4 (see [Remotes built with Native Federation 4](./config.md#remotes-built-with-native-federation-4)). If all of your remotes are built with Native Federation 5, `quickstart-v5.mjs` does the same without the converter:

```html
<script src="https://unpkg.com/@softarc/native-federation-orchestrator@latest/quickstart-v5.mjs"></script>
```

Both scripts let devtools read [the import graph](./config.md#the-import-graph) of the page. They have no option to turn that off; call `initFederation` yourself if you need to.

### Component Rendering

```html
<body>
    <my-header></my-header>
    <my-button>Click me</my-button>
</body>
</html>
```

In this example, the micro frontends register themselves as custom elements (part of the [webcomponents](https://developer.mozilla.org/en-US/docs/Web/API/Web_components) spec). When `loadRemoteModule("team/mfe1", "./Button")` is called, the loaded component typically registers a custom element like `<my-button>`. The HTML elements in your page will remain empty until the corresponding micro frontends load and register themselves.

### Quickstart (pre-built)

```html
<!-- Development and quick testing -->
<script src="https://unpkg.com/@softarc/native-federation-orchestrator@4.10.0/quickstart.mjs"></script>
```

## Avoiding race conditions

Custom browser events are unfortunately vulnerable to unwanted race conditions: a listener added after the event was dispatched never hears it. Load the [communication bus](https://github.com/native-federation/communication) first instead: the quickstart announces `orch.init-ready` on it with the loaders, and a listener receives them whether it subscribed before or after initialization finished.

```html
<!DOCTYPE html>
<html>
  <head>
    <title>My Application</title>

    <!-- 1. The bus, before the orchestrator -->
    <script src="https://unpkg.com/@softarc/native-federation-communication@4/init-bus.js"></script>

    <!-- 2. Define your micro frontends -->
    <script type="application/json" id="mfe-manifest">
      {
        "team/mfe1": "http://localhost:3000/remoteEntry.json",
        "team/mfe2": "http://localhost:4000/remoteEntry.json"
      }
    </script>

    <!-- 3. Handle loaded modules -->
    <script>
      window.__NF_BUS__.on('orch.init-ready', ({ loadRemoteModule }) => {
        loadRemoteModule('team/mfe1', './Button');
        loadRemoteModule('team/mfe2', './Header');
      });
    </script>

    <!-- 4. Include the orchestrator runtime -->
    <script src="https://unpkg.com/@softarc/native-federation-orchestrator@4.10.0/quickstart.mjs"></script>
  </head>
  <body>
    <!-- 5. Use your loaded components -->
    <my-header></my-header>
    <my-button>Click me</my-button>
  </body>
</html>
```

The bus must be on the page before `quickstart.mjs` finishes initializing, so load `init-bus.js` first.

> **Note:** the same bus can be used for robust communication between micro frontends even after initialization. See the [communication package](https://github.com/native-federation/communication) for the full API.

## Custom implementation

For applications requiring specific configuration or integration patterns, a custom implementation provides more fine-grained control over the initialization process. This approach is necessary when you need to integrate with existing build systems, customize or tune the loading behavior, or handle errors in application-specific ways. This is especially handy for integration with frameworks like Angular, Vue etc.

### Implementation Process

Custom implementation involves three key steps: installing dependencies, creating an orchestrator script, and integrating with your HTML.

### Installation

```bash
npm install @softarc/native-federation-orchestrator es-module-shims
```

The [es-module-shims](https://www.npmjs.com/package/es-module-shims) package provides polyfill support for older browsers that don't natively support import maps. Even if you're targeting modern browsers, including this dependency ensures broader compatibility.

> I also found out that you can't create the import map and import the module defined in the import-map in the same "script". _that is, within the same script tag_. The es-module-shims polyfill however, does! This is also the reason why the orchestrator is in a different script and the loadRemoteModule is shared through an custom event that is fired after the import-map is added to the HTML.

### Creating the Orchestrator

```javascript
import 'es-module-shims';
import { initFederation } from '@softarc/native-federation-orchestrator';
import {
  consoleLogger,
  sessionStorageEntry,
  useShimImportMap,
} from '@softarc/native-federation-orchestrator/options';

(async () => {
  const manifest = {
    'team/button': 'http://localhost:3000/remoteEntry.json',
    'team/header': 'http://localhost:4000/remoteEntry.json',
  };

  try {
    const { loadRemoteModule } = await initFederation(manifest, {
      logLevel: 'error',
      logger: consoleLogger,
      storage: sessionStorageEntry,
      ...useShimImportMap({ shimMode: true }),
    });

    // Load specific modules; with native import maps this needs multiple-import-map support (see Import Map Implementation)
    await Promise.all([
      loadRemoteModule('team/button', './Button'),
      loadRemoteModule('team/header', './Header'),
    ]);

    console.log('All micro frontends loaded successfully');
  } catch (error) {
    console.error('Failed to initialize micro frontends:', error);
    // Handle initialization failure appropriately for your application
  }
})();
```

This approach gives you explicit control over the initialization timing, error handling, and configuration. The `try-catch` block allows you to implement fallback behavior if micro frontend loading fails.

### Using your custom orchestrator:

```html
<!DOCTYPE html>
<html>
  <head>
    <title>Application</title>
    <!-- Include es-module-shims for older browser compatibility -->
    <script type="esms-options">
      { "shimMode": true }
    </script>
    <script
      async
      src="https://ga.jspm.io/npm:es-module-shims@2.6.0/dist/es-module-shims.js"
    ></script>
  </head>
  <body>
    <!-- Your micro frontend components will render here -->
    <my-header></my-header>
    <my-button>Click me</my-button>

    <!-- Load your orchestrator script -->
    <script type="module-shim" src="./orchestrator.js"></script>
  </body>
</html>
```

The `type="module"` attribute is essential because the orchestrator uses ES module syntax (`import` statements). This tells the browser to treat the script as an ES module, enabling the use of modern JavaScript features and the native federation library. `type="module-shim"` provides fallback for legacy browsers for maximum compatibility.

> More info about shim-mode [here](https://github.com/guybedford/es-module-shims?tab=readme-ov-file#shim-mode).

## Configuration Options

The library provides extensive configuration options to control behavior, storage, logging, and dependency resolution. Different configuration can be used for production deployments and complex integration scenarios. For complete details, see the [Configuration Guide](./config.md).

### Storage Configuration

Storage configuration determines how the library caches micro frontend metadata and resolved dependencies between page loads. The choice significantly impacts performance and user experience.

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';
import {
  globalThisStorageEntry,
  sessionStorageEntry,
  localStorageEntry,
} from '@softarc/native-federation-orchestrator/options';

await initFederation(manifest, {
  // Memory only - fastest, lost on page reload (default)
  storage: globalThisStorageEntry,

  // Session storage - persists across page reloads within the same browser session
  storage: sessionStorageEntry,

  // Local storage - persists across browser sessions
  storage: localStorageEntry,

  // Clear existing cache on initialization
  clearStorage: true,

  // Choose a custom namespace for where the remoteEntries are stored.
  storageNamespace: '__NATIVE_FEDERATION__',
});
```

**Why Storage Matters**: Server-side applications often involve multiple page loads as users navigate. Keeping track of which dependencies were already are cached by the browser (even on previously visited pages) may prevent the download of redundant scripts.

For example. if a mfe on page A uses the same dependency as a mfe on page B. It would be a waste to redownload that dependency if the previously version could be reused!

**Memory vs Session vs Local Storage**:

- Memory storage is fastest but lost on every page reload
- Session storage persists during the browser session, ideal for multi-page (SSR) websites
- Local storage persists across browser restarts and is shared by all tabs: a page starts from the last save of any tab. Use it only if every remote build has its own URL, see [StorageConfig](./config.md#storageConfig)

### Import Map Implementation

Import map configuration determines how the browser loads JavaScript modules. This choice affects browser compatibility and loading performance.

```javascript
import {
  useDefaultImportMap,
  useShimImportMap,
} from '@softarc/native-federation-orchestrator/options';

// Use native browser import maps (default)
await initFederation(manifest, {
  ...useDefaultImportMap(),
});

// OR for older browser support:
await initFederation(manifest, {
  // Use es-module-shims polyfill
  ...useShimImportMap({ shimMode: true }),
});
```

**Why Import Map Configuration Matters**: Import maps are a relatively [new browser feature](https://caniuse.com/?search=import%20maps). Older browsers may not support them natively, so you might need a polyfill. The es-module-shims library provides this polyfill, but it adds overhead. If you're only supporting modern browsers, the default configuration is fastest. If you need broader compatibility, use the shim mode.

> **Native import maps need multiple-import-map support.** With `useDefaultImportMap()` the orchestrator usually adds its import map after module loading has started (`initFederation` typically runs from a module), and `initRemoteEntry` adds more maps later. Browsers that accept only one import map reject those. Multiple import maps are supported in Chrome/Edge 133+ and Safari 18.4+; Firefox supports them only behind the `dom.multiple_import_maps.enabled` preference. There is no feature test for this, so the orchestrator can't detect it. For browsers without support, use `useShimImportMap({ shimMode: true })`. See [caniuse](https://caniuse.com/mdn-html_elements_script_type_importmap_multiple_import_maps).

### Logging Configuration

Logging helps diagnose issues during development and can provide insights into loading performance in production.

```javascript
await initFederation(manifest, {
  // Log level: "debug", "warn", or "error"
  logLevel: 'debug',

  // Built-in loggers
  logger: consoleLogger, // Logs to browser console
  logger: noopLogger, // No logging

  // Custom logger
  logger: {
    debug: (step, msg, details) => console.log(`[${step}][DEBUG] ${msg}`, details),
    warn: (step, msg, details) => console.warn(`[${step}][WARN] ${msg}`, details),
    error: (step, msg, details) => console.error(`[${step}][ERROR] ${msg}`, details),
  },
});
```

**Fine-grained control**: During development, debug-level logging shows you exactly what micro frontends are being loaded, what dependencies are being shared, and how version conflicts are resolved. In production, you typically want error-level logging only to avoid console noise while still capturing critical issues.

### Mode Configuration

Mode configuration controls how the library handles dependency conflicts and optimization strategies.

```javascript
await initFederation(manifest, {
  // Fail on version conflicts (default: false)
  strict: true,

  // Choose a dependency resolution profile
  profile: defaultProfile, // Optimize for compatibility
  profile: cachingProfile, // Optimize for performance

  // Custom profile
  profile: {
    latestSharedExternal: true, // Always use latest dependency versions
    overrideCachedRemotes: 'never', // Skip re-fetching known micro frontends
    overrideCachedRemotesIfURLMatches: false,
    cacheTag: 'v1.2.3', // Get past the HTTP cache for every remoteEntry.json request
  },
});
```

The `profile.cacheTag` is explained in [Keeping remote entries fresh](#keeping-remote-entries-fresh).

**Optimize your orchestrator**: Different applications can have different tolerance for risk. A strict mode setup fails fast when dependency versions are incompatible, The errors will still be runtime so be aware! The caching profile optimizes for performance by skipping already downloaded micro frontends. This can be useful but will cause the orchestrator to miss recently deployed versions of the remotes since it only takes from cache.

### Host Remote Entry

Host remote entry configuration allows you to control over which versions of shared dependencies are used globally. The dependency versions of the hostRemoteEntry have a higher precedence than the versions defined in the remote remoteEntries. The `cacheTag` replaces `profile.cacheTag` for this file, see [Keeping remote entries fresh](#keeping-remote-entries-fresh).

```javascript
await initFederation(manifest, {
  // host remoteEntry configuration with (optional) cache busting
  hostRemoteEntry: {
    url: './host-remoteEntry.json',
    cacheTag: 'v1.2.3',
  },
});
```

**Why Host Configuration Matters**: Without a host configuration, the library automatically chooses dependency versions based on compatibility algorithms. With a host configuration, you can explicitly control critical dependencies like React or Angular versions. This is essential when you need to ensure all micro frontends use the same version of a core library, regardless of what individual teams specify in their configurations.

### Keeping remote entries fresh

A remote that is redeployed at the same URL can be hidden by an old `remoteEntry.json` in a cache. In order of preference:

1. **Give each build its own URL**, for example with the version in the path. A new build is then never hidden by an old entry, and the entries can be cached forever. The manifest that lists the URLs still has to be fresh.
2. **Let the server say so**: serve `remoteEntry.json` and the manifest with `Cache-Control: no-cache` and an `ETag`. The browser then asks each time, and downloads the file only when it changed. This also works for remotes that are deployed without the host.
3. **Set a `cacheTag`** when you can't change the URLs or headers. It adds `?cacheTag=<value>` to the requests, so a new value gets past the HTTP cache. It only helps if the value changes when a remote does, and only once the new build is live.

```javascript
await initFederation(manifest, {
  profile: {
    cacheTag: 'v1.2.3', // every remoteEntry.json, also with initRemoteEntry
    overrideCachedRemotesIfURLMatches: true, // also for stored remotes in the manifest, see below
  },
  hostRemoteEntry: {
    url: './remoteEntry.json',
    cacheTag: 'host-v5', // optional: another tag for the host's own entry
  },
});
```

- **Stored remotes**: with `localStorage` or `sessionStorage`, a stored remote at the same URL isn't requested at all, so a new tag alone changes nothing. Set `overrideCachedRemotesIfURLMatches: true` to request the entries of the host and the remotes in the manifest again on each init (not with `overrideCachedRemotes: 'never'`). As long as the tag stays the same, the browser can still answer from its HTTP cache. A stored remote that only `initRemoteEntry` loads keeps its stored build, even when you pass a new URL: list it in the manifest, or clear the storage.
- **The manifest** gets no tag. Its URL is yours: add a query yourself (`manifest.json?v=2`), or serve it with `no-cache`.
- **CDNs**: a CDN that ignores the query string also ignores the tag, and a server that rejects unknown parameters or uses signed URLs may refuse the request.

## Bundling the Orchestrator

For production deployments, it is recommended to bundle the orchestrator script. This creates a single JavaScript file which can be imported into the shell application. The example below shows a simple ESBuild configuration for bundling.

```javascript
// build.js
import * as esbuild from 'esbuild';

await esbuild.build({
  entryPoints: ['src/orchestrator.js'],
  bundle: true,
  format: 'esm',
  outfile: 'dist/orchestrator.min.js',
  minify: true,
  platform: 'browser',
  target: 'es2022',
});
```

## Loading Remote Modules

The `loadRemoteModule` function exposed by `initFederation` (also aliased as `load`) accepts a remote name and exposed module path and returns a Promise:

```javascript

const { as, loadRemoteModule, load, initRemoteEntry, config } = await initFederation(manifest, {/* options */ });

// Basic usage - loads module for side effects (e.g., custom element registration)
await loadRemoteModule('team/button', './Button');
await load('team/button', './Button');

// If the module exports something directly, you can access it
const buttonModule = await loadRemoteModule('team/button', './Button');

// Type-safe usage with TypeScript
const typedComponent = await as<ButtonComponent>().loadRemoteModule('team/button', './Button');

// Dynamically add a remote after initialization, rejects when the load fails (see docs/version-resolver.md#dynamic-init)
await initRemoteEntry('http://localhost:5000/remoteEntry.json', 'team/dashboard');

// initRemoteEntry can also pin the remoteEntry.json against an SRI hash
await initRemoteEntry('http://localhost:5000/remoteEntry.json', {
  name: 'team/dashboard',
  integrity: 'sha384-…',
});

// Reading the configuration
console.log(config); // type: ConfigContract
```

### Remotes that failed to load

Without `strict.strictRemoteEntry`, `initFederation` skips a remote whose remoteEntry can't be fetched or read and carries on. `failedRemotes` lists those remotes, so the host can show which one is missing and why:

```typescript
type FailedRemote = {
  name: string; // the key in the manifest, '__NF-HOST__' for a host entry without a name
  url: string; // as listed, without the cacheTag
  integrity?: string;
  host?: true;
  error: Error;
};

const { failedRemotes } = await initFederation(manifest, {/* options */ });

failedRemotes.forEach(({ name, error }) => console.warn(`${name} is missing:`, error));
```

- It has one row for each remote that failed: a timeout, a network error, an error status, an integrity mismatch, invalid JSON, an unsupported `$version` or a failing transform. It is empty when every remote loaded. The rows are in the order in which the remotes failed.
- It describes the init and doesn't change afterwards. `hasRemote(name)` tells whether a remote is there now.
- If init [started again without the stored cache](./config.md#starting-again-without-the-cache), it describes the second try only.
- A stored remote whose new URL failed is listed too, while its stored build still works.
- The [host's own remoteEntry](#host-remote-entry) is listed with `host: true`. Don't retry that one: `initRemoteEntry` can't make it the host.
- With `strict.strictRemoteEntry` `initFederation` rejects, so there is no list.

From 5.0.0 on, `failedRemotes` and `hasRemote` are covered by semver. A minor release may add optional fields to a row, and the text of `error.message` may change in any release. `adapters` gives access to internals and is not covered, except that `contains`, `tryGet` and `getAll` of `adapters.remoteInfoRepo` keep working in 5.x.

To load such a remote later, see [Handle Loading Failures Gracefully](./version-resolver.md#3-handle-loading-failures-gracefully).

### The ConfigContract

The initFederation takes the `options` explained above as input and merges them with the default 'fallback' options into a `config` object. This object is used as general "environment" object that decides how the orchestrator should behave. The config object can be used after initialization to interact with internals of the library like cache or the logger.

## Framework Integration

This library integrates with any frontend framework or backend technology with minimal interference. It only needs plain HTML and support for JavaScript. The orchestrator seamlessly integrates with the current native-federation ecosystem and can also be used as replacement for the default `@softarc/native-federation-runtime` library.

### Angular host

The orchestrator can also be used in Angular applications by updating the `main.ts`:

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';
import { useShimImportMap } from '@softarc/native-federation-orchestrator/options';

initFederation(
  {},
  {
    hostRemoteEntry: './remoteEntry.json',
    ...useShimImportMap({ shimMode: true }),
  }
)
  .then(async nf => {
    const app = await import('./bootstrap');
    await app.bootstrap(nf.loadRemoteModule);
  })
  .catch(err => {
    console.error('Failed to load app!');
    console.error(err);
  });
```

And then the `bootstrap.ts` to allow the use of the `loadRemoteModule`.

```typescript
import { bootstrapApplication } from '@angular/platform-browser';
import { ApplicationConfig, InjectionToken, provideZoneChangeDetection } from '@angular/core';
import { AppComponent } from './app/app.component';
import { LoadRemoteModule } from '@softarc/native-federation-orchestrator';

export const MODULE_LOADER = new InjectionToken<LoadRemoteModule>('MODULE_LOADER');

const appConfig = (loader: LoadRemoteModule): ApplicationConfig => ({
  providers: [
    { provide: MODULE_LOADER, useValue: loader },
    provideZoneChangeDetection({ eventCoalescing: true }),
  ],
});

export const bootstrap = (loader: LoadRemoteModule) =>
  bootstrapApplication(AppComponent, appConfig(loader)).catch(err => console.error(err));
```

`LoadRemoteModule` is itself a generic call signature (`<TModule = unknown>(remoteName, exposedModule) => Promise<TModule>`), so consumers pass the module type at the call site rather than on the type:

```typescript
const button = await loader<ButtonComponent>('team/button', './Button');
```

If you instead want to bind the module type to the loader variable itself, use `LoadRemoteModuleOf<TModule>`:

```typescript
import { LoadRemoteModuleOf } from '@softarc/native-federation-orchestrator';

const loadButton: LoadRemoteModuleOf<ButtonComponent> = loader;
const button = await loadButton('team/button', './Button'); // typed as ButtonComponent
```

## Examples

If you want to see how the orchestrator can be used check out these repositories! Want to add yours? create a PR or issue:

| techniques              | repo                                                         |
| ----------------------- | ------------------------------------------------------------ |
| Angular                 | https://github.com/Aukevanoost/native-federation-examples-ng |
| Angular + Java (wicket) | https://github.com/Aukevanoost/native-federation-examples    |

## Next Steps

For comprehensive configuration options and advanced features, see the [Configuration Guide](./config.md). For deeper understanding of the system:

- Check [Architecture Documentation](./architecture.md) for an overview of the concepts.
- Dive into [Version Resolution](./version-resolver.md) to learn about dependency management.

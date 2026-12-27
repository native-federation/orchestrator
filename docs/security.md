[< back](./../README.md)

# Security

The orchestrator ships two complementary security features:

1. [**Trusted Types**](#trusted-types) — wraps the orchestrator's two DOM sinks (the injected `<script type="importmap">` and the dynamic `import()` call) in a vetted policy so raw strings never reach a script-execution sink.
2. [**Subresource Integrity (SRI)**](#subresource-integrity) — verifies the bytes of the manifest, every `remoteEntry.json`, and every JavaScript module the import map points at against the SHA hashes published by the build.

The two features layer cleanly: Trusted Types makes sinks structurally safe, while SRI makes the data flowing through them tamper-evident.

## <a id="trusted-types"></a> Trusted Types

The orchestrator is compatible with the browser [Trusted Types](https://www.w3.org/TR/trusted-types/) API. When the host application enables Trusted Types via Content Security Policy, the orchestrator's two DOM sinks — the `<script type="importmap">` it injects and the dynamic `import()` it uses to load remote modules — flow through a vetted policy instead of writing raw strings.

### What the orchestrator protects

The library has two places where externally-fetched data reaches a script-execution sink:

| Sink                                          | Source of the data                            | Trusted type      |
| --------------------------------------------- | --------------------------------------------- | ----------------- |
| `<script type="importmap">` content (`replaceInDOM`) | Resolved import map built from `remoteEntry.json` files | `TrustedScript`   |
| Dynamic `import(url)` (`loadModuleFn`)        | Module URLs declared by remotes               | `TrustedScriptURL` |

Both go through a single Trusted Types policy named `nfo` by default. The policy applies two checks:

- **`createScript`** — re-parses the input and verifies it is a valid import map (a plain object with only `imports`, `scopes`, or `integrity` keys). Rejects anything else with a `TypeError`.
- **`createScriptURL`** — verifies the input parses as a URL with an `http:` or `https:` protocol. Rejects `javascript:`, `data:`, and malformed URLs.

On browsers without Trusted Types (and in test environments such as jsdom) the wrapper is a transparent pass-through, so the library behaves identically to a non-Trusted-Types build.

### Recommended CSP

For a host that wants Trusted Types enforced and uses the orchestrator's defaults:

```
Content-Security-Policy: require-trusted-types-for 'script'; trusted-types nfo
```

If the host registers its own policies in addition to `nfo`, list them all (and add `'allow-duplicates'` if a name is registered more than once):

```
Content-Security-Policy: require-trusted-types-for 'script'; trusted-types nfo my-host-policy 'allow-duplicates'
```

#### Phased rollout

Trusted Types is best deployed in stages. Start in report-only mode to surface every violation without breaking the page:

```
Content-Security-Policy-Report-Only: require-trusted-types-for 'script'; trusted-types nfo; report-uri /csp-reports
```

Once the report stream is empty, switch to the enforcing header above.

### Configuration

The Trusted Types policy is part of the [import-map configuration](./config.md#importMapConfig) and exposes a single option, `trustedTypesPolicyName`.

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';

initFederation('http://example.org/manifest.json', {
  // default
  trustedTypesPolicyName: 'nfo',
});
```

#### Renaming the policy

If your CSP `trusted-types` allowlist uses different names (for example to keep a project-wide naming convention), rename the orchestrator's policy:

```javascript
initFederation('http://example.org/manifest.json', {
  trustedTypesPolicyName: 'my-app-nfo',
});
```

```
Content-Security-Policy: require-trusted-types-for 'script'; trusted-types my-app-nfo
```

`trustedTypesPolicyName` only reaches the default import map. The presets take the name as an argument, so a host that spreads one passes it there too:

```javascript
initFederation('http://example.org/manifest.json', {
  ...useShimImportMap({ shimMode: true }, 'my-app-nfo'),
});
```

#### Opting out

Set the option to `false` when the host already wraps the import map and module URLs through its own policy (for example by overriding `setImportMapFn` and `loadModuleFn`):

```javascript
initFederation('http://example.org/manifest.json', {
  trustedTypesPolicyName: false,
  setImportMapFn: myHostsTrustedSetImportMap,
  loadModuleFn: myHostsTrustedImport,
});
```

With `trustedTypesPolicyName: false` the orchestrator will not call `trustedTypes.createPolicy` at all — useful when the CSP allowlist does not include `nfo` or when a `default` policy is already in place site-wide.

### Caveats

- **Default policy.** The orchestrator does not register a `default` policy. If your host uses one, the host's `default` policy is also consulted whenever a raw string reaches a sink — make sure it is compatible with the import-map and remote-URL data the orchestrator produces, or override the relevant functions.
- **Custom `setImportMapFn` / `loadModuleFn`.** The Trusted Types policy is only active inside the orchestrator's *default* implementations. When you supply your own functions you are responsible for producing trusted values yourself; setting `trustedTypesPolicyName: false` documents that intent.
- **Browser support.** Trusted Types is part of the 2026 Baseline (Chromium 83+, WebKit 26+, Gecko 148+). On older browsers the orchestrator's policy wrapper is a no-op, so existing deployments keep working without modification.
- **Policy ≠ sanitizer.** Trusted Types makes sinks structurally safe by funnelling all writes through a single, auditable choke point. The validators shipped with the orchestrator only check shape (JSON structure, URL protocol) — they are not a substitute for end-to-end controls on which manifests and remote origins your host trusts in the first place.

## <a id="csp-nonces"></a> Nonce-based CSP

The default `setImportMapFn` adds each import map as an inline `<script type="importmap">`, and the default `preloadModulesFn` adds `<link rel="modulepreload">` elements. Neither carries a nonce. Whether `script-src` allows them depends on the rest of the policy:

| `script-src`                     | Import map without nonce | Preload link without nonce          |
| -------------------------------- | ------------------------ | ----------------------------------- |
| `'nonce-…' 'strict-dynamic'`     | Allowed                  | Allowed                             |
| `'nonce-…' https://cdn.example`  | Blocked                  | Allowed when the URL matches a host |
| `'nonce-…'`                      | Blocked                  | Blocked                             |

Under `'strict-dynamic'`, elements that script inserts are trusted, so the defaults work. Without it, pass a setter that gives each import map the page's nonce, and do the same for preloads under a nonce-only policy:

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';
import { useDefaultImportMap } from '@softarc/native-federation-orchestrator/options';

// Read the property: browsers hide the nonce attribute after parsing.
const nonce = document.querySelector('script[nonce]')?.nonce;
const preloaded = new Set();

initFederation('http://example.org/manifest.json', {
  ...useDefaultImportMap(),
  setImportMapFn: (importMap, opts = {}) => {
    if (opts.override) document.head.querySelectorAll('script[type="importmap"]').forEach(s => s.remove());
    const script = Object.assign(document.createElement('script'), { type: 'importmap', nonce });
    script.textContent = JSON.stringify(importMap);
    document.head.appendChild(script);
    return Promise.resolve(importMap);
  },
  preloadModulesFn: urls => {
    for (const href of urls) {
      if (preloaded.has(href)) continue;
      preloaded.add(href);
      document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'modulepreload', href, nonce }));
    }
  },
});
```

If Trusted Types are enforced as well, a custom setter must pass the JSON through a policy of its own, since `textContent` on a script is a `TrustedScript` sink.

The modules themselves need nothing extra: a dynamic `import()` inherits the nonce of the script that calls it, so the default `loadModuleFn` works as long as the orchestrator's bundle was loaded by a script with the nonce.

In shim mode (`useShimImportMap({ shimMode: true })`) the browser does not run `importmap-shim` or `modulepreload-shim` elements, so CSP does not apply to them. Load es-module-shims itself with the nonce: it runs modules from `blob:` URLs, and those imports pass through the inherited nonce. Without it, `script-src` must allow `blob:`.

## <a id="subresource-integrity"></a> Subresource Integrity

The orchestrator can verify the bytes of every artifact it touches against an SRI-style hash before they are used. Verification is **opt-in per resource**: provide a hash and the bytes are checked, omit the hash and the resource is fetched as-is. This mirrors how the browser's `<script integrity="…">` attribute works.

### What can be pinned

| Resource | Where the hash lives | Verified by |
| --- | --- | --- |
| `manifest.json` | `manifestIntegrity` option on `initFederation` | Manifest provider hashes the response bytes before parsing |
| Each `remoteEntry.json` | `integrity` field on the manifest entry, or `hostRemoteEntry.integrity` | Remote-entry provider hashes the response bytes before parsing |
| Every shared external, exposed module, and chunk file | `integrity` map on `remoteEntry.json` (emitted by `@softarc/native-federation` when the build uses `features.integrityHashes: true`) | Browser / `es-module-shims` honors the `integrity` block of the generated import map |

These three layers form a trust chain: pinning the manifest pins which `remoteEntry.json` files are trusted, each of which pins the modules the page actually executes.

### Module & chunk integrity (import map)

When `@softarc/native-federation` is built with `features.integrityHashes: true`, the generated `remoteEntry.json` carries a top-level `integrity` map keyed by file name:

```json
{
  "$version": "v5",
  "name": "team/mfe1",
  "exposes": [{ "key": "./Button", "outFileName": "button.js" }],
  "shared": [
    {
      "packageName": "react",
      "entries": { "react": "react.js" },
      "version": "18.2.0",
      "preload": true,
      …
    }
  ],
  "chunks": {
    "react-3f2a9c01": { "packages": ["react"], "eager": ["chunk-ABCD1234.js"] }
  },
  "integrity": {
    "button.js": "sha384-…",
    "react.js": "sha384-…",
    "chunk-ABCD1234.js": "sha384-…"
  }
}
```

For every remote in the cache, the orchestrator resolves each of these files against the remote's URL and writes its hash into the `integrity` block of the import map it injects into the DOM. That includes files the map has no entry for, such as a chunk imported relatively:

```html
<script type="importmap">
{
  "imports": {
    "team/mfe1/./Button": "https://mfe1.example.org/button.js",
    "react":              "https://mfe1.example.org/react.js"
  },
  "integrity": {
    "https://mfe1.example.org/button.js":            "sha384-…",
    "https://mfe1.example.org/react.js":             "sha384-…",
    "https://mfe1.example.org/chunk-ABCD1234.js":    "sha384-…"
  }
}
</script>
```

A file the build did not hash is simply omitted from the `integrity` block (matching the SRI spec).

**Unused builds are left out.** When the page takes none of the packages in a [bundle](./architecture.md#chunks) from a remote, because other remotes serve them all, `initFederation` leaves out the hashes of that bundle's files. That keeps the import map small on pages with many remotes. It keeps every hash of:

- the exposed modules, and all chunks in an `eager` or `exposes` list;
- a file that no list names, or that two bundles write;
- a remote whose `remoteEntry.json` has no `chunks`;
- a remote added later with `initRemoteEntry`.

Nothing the orchestrator loads needs a hash that is left out. A URL you build yourself into an unused bundle does: the browser loads that file unchecked, or blocks it under an `Integrity-Policy`.

**Enforcement** depends on the import-map runtime:

- With `useShimImportMap()` ([es-module-shims](https://www.npmjs.com/package/es-module-shims)) the `integrity` block is fully enforced — modules with a mismatched hash fail to load.
- With `useDefaultImportMap()` (native browser `import()`) the `integrity` block is enforced by browsers that ship the [import-map `integrity` key](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap#integrity), now part of the [WHATWG HTML spec](https://html.spec.whatwg.org/multipage/webappapis.html#normalizing-a-module-integrity-map) ([whatwg/html#10269](https://github.com/whatwg/html/pull/10269), merged May 2024). Available in Chrome/Edge 127+, Firefox 138+, and Safari 18+. On older browsers the block is silently ignored, so the import map remains backwards-compatible.

### Blocking modules without a hash

The `integrity` block verifies the modules it lists, but a module it doesn't list still loads. To block those too, send the [`Integrity-Policy`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Integrity-Policy) header with the host page:

```
Integrity-Policy: blocked-destinations=(script)
```

Start with `Integrity-Policy-Report-Only`, which reports what would be blocked. Before you enforce it:

- **Build every remote with `features.integrityHashes: true`.** Every file of a remote without hashes is blocked.
- **Give every script tag `integrity` and `crossorigin`,** including the one that starts the orchestrator. Without `crossorigin` a classic script is blocked even when its hash is right.
- **Hash the host's own files yourself.** The orchestrator only knows the files in a `remoteEntry.json`, not the host application's `main`, `polyfills` and lazy chunks.
- **Safari blocks too much.** Safari 26 supports the header, but it blocks module scripts even when the import map has their hash ([WebKit bug 326340](https://bugs.webkit.org/show_bug.cgi?id=326340)). Chrome and Edge support it from 138.

In shim mode the header does nothing for modules, because es-module-shims fetches them itself and runs them from `blob:` URLs. Set its own option instead, which rejects a module without a hash:

```html
<script type="esms-options">{ "shimMode": true, "enforceIntegrity": true }</script>
```

### Pinning `remoteEntry.json` and `manifest.json`

`remoteEntry.json` and `manifest.json` are fetched as JSON, not as scripts, so SRI's `<script integrity>` attribute does not apply. The orchestrator instead computes a SHA-256 / SHA-384 / SHA-512 digest of the response bytes itself (`crypto.subtle.digest`) and compares it to the hash you provide. A mismatch rejects with an `NFError`.

#### Per-remote integrity in the manifest

A manifest entry can be either the existing string form or a `{ url, integrity }` object — they coexist freely:

```json
{
  "team/mfe1": "https://mfe1.example.org/remoteEntry.json",
  "team/mfe2": {
    "url": "https://mfe2.example.org/remoteEntry.json",
    "integrity": "sha384-…"
  }
}
```

#### Manifest URL integrity

When the orchestrator fetches the manifest itself from a URL, pass `manifestIntegrity` to verify it:

```javascript
import { initFederation } from '@softarc/native-federation-orchestrator';

initFederation('http://example.org/manifest.json', {
  manifestIntegrity: 'sha384-…',
});
```

#### Host remote-entry integrity

The host's own `remoteEntry.json` is configured separately and supports the same `integrity` field:

```javascript
initFederation(manifest, {
  hostRemoteEntry: {
    url: './host-remoteEntry.json',
    integrity: 'sha384-…',
  },
});
```

#### Dynamically added remotes

`initRemoteEntry` accepts the same `RemoteRef` shape, so a dynamically added remote can also be pinned:

```javascript
const { initRemoteEntry } = await initFederation(manifest, { /* … */ });

await initRemoteEntry('http://example.org/late-mfe/remoteEntry.json', {
  name: 'team/late-mfe',
  integrity: 'sha384-…',
});
```

### Caveats

- **Opt-in semantics.** Resources without a configured hash are *not* verified. The orchestrator has no global "strict integrity" switch — if you want every fetch to be pinned, configure a hash on every entry. The browser can refuse modules without one, see [Blocking modules without a hash](#blocking-modules-without-a-hash).
- **Supported algorithms.** `sha256-`, `sha384-`, and `sha512-` are accepted, matching the SRI spec. The build-side default (`@softarc/native-federation`) is `sha384-`.
- **Trust root.** Module hashes only protect the page if the `remoteEntry.json` that publishes them is itself trusted. Pin the manifest (or the host's own remoteEntry) at the top so an attacker who tampers with `remoteEntry.json` cannot also rewrite the hashes inside it.
- **JSON bytes, not the parsed value.** The manifest and remote-entry hashes are computed over the exact response bytes. Re-serialising the JSON (whitespace, key order) at the origin will invalidate the hash — pin the file you publish, not a regenerated copy.

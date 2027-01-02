import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { ImportGraph as Graph } from '@softarc/native-federation/domain';
import type { SharedInfo, RemoteEntry } from 'lib/core/1.domain';
import { chunkSpecifierOf, eagerChunksOf } from 'lib/testing/chunk-specifiers';
import { checkV5Entry } from 'lib/testing/v5-entry';
import {
  chunksOf,
  isV4ChunkPseudoExternal,
  lazyChunksOf,
  peersOf,
  recordedDocumentOf,
} from './portfolio';

/**
 * The network. One HTTP server dispatches on the `Host` header, and Chromium is launched with
 * `--host-resolver-rules=MAP * 127.0.0.1:<port>` (see `federation.ts`), so a remote declared at
 * `http://mfe1/remoteEntry.json` really is a separate origin to the browser: separate module map,
 * real CORS preflight-free simple requests, real `Referer` for import-map scope matching.
 *
 * Everything the browser fetches is generated from the portfolio a test declares, so a remote's
 * externals exist at exactly the paths its `remoteEntry.json` names.
 */

const HERE = __dirname;
const SHIMS = resolve(HERE, '../../node_modules/es-module-shims/dist/es-module-shims.js');

export const PAGE_HOST = 'host.service';
export const MANIFEST_URL = `http://${PAGE_HOST}/manifest.json`;

type File = { type: string; body: string };

/** What kind of thing a request was for, so a spec can count real downloads. */
export type RequestKind =
  'page' | 'entry' | 'manifest' | 'external' | 'module' | 'chunk' | 'graph' | 'miss';

export type Request = { url: string; kind: RequestKind };

type Site = Map<string, { file: File; kind: RequestKind }>;

export type Portfolio = {
  /** Entries listed in the manifest served at `MANIFEST_URL`. */
  manifest: Record<string, string>;
  sites: Map<string, Site>;
};

const js = (body: string): File => ({ type: 'text/javascript', body });

/**
 * An external's file. Every copy records itself in `__nfCopies` on evaluation, which is how a spec
 * asks "how many builds of @angular/core did this page actually instantiate?" — the question the
 * import map exists to answer and that map JSON alone cannot.
 *
 * The file imports its own eager chunks by the specifier its build gives them, the way a built external does —
 * so a deduped external drags its provider's chunk graph along, resolved against the provider
 * rather than the consumer's.
 *
 * `peers` are the specifiers this external's own code imports, and they are the reason a leaf fixture
 * cannot see a torn subpool: the importer is *this* file's origin, so the peer resolves in the
 * provider's scope and can land on a build the consumer never asked for. What each one bound to is
 * recorded as `boundTo`, beside `__id`.
 */
const externalModule = (
  from: string,
  pkg: string,
  version: string,
  entrypoint: string,
  eager: string[],
  peers: string[]
) => {
  const alias = (i: number) => `_p${i}`;
  return js(
    eager.map(key => `import ${JSON.stringify(key)};`).join('\n') +
      '\n' +
      peers
        .map((peer, i) => `import { __id as ${alias(i)} } from ${JSON.stringify(peer)};`)
        .join('\n') +
      `\nconst id = ${JSON.stringify(`${from}|${pkg}@${version}`)};\n` +
      `const boundTo = {${peers.map((peer, i) => ` ${JSON.stringify(peer)}: ${alias(i)},`).join('')} };\n` +
      `(globalThis.__nfCopies ??= []).push({ id, from: ${JSON.stringify(from)}, ` +
      `pkg: ${JSON.stringify(pkg)}, version: ${JSON.stringify(version)}, ` +
      `entrypoint: ${JSON.stringify(entrypoint)}, url: import.meta.url, boundTo });\n` +
      `export const __id = id;\nexport const __boundTo = boundTo;\n`
  );
};

const specifiersOf = (entry: RemoteEntry): string[] =>
  entry.shared
    .filter(shared => !isV4ChunkPseudoExternal(shared))
    .flatMap(shared => Object.keys(shared.entries));

/**
 * A remote's exposed module. It *statically imports every entrypoint its own remoteEntry declares*,
 * so loading it asserts the contract that a remote can resolve everything it shares, and reports
 * which build each specifier landed on — global for a dedup, its own for an island. Its eager
 * chunks are static imports; its lazy ones are imported only when `lazy()` is called, as a route would.
 */
const exposedModule = (entry: RemoteEntry, eager: string[], lazy: string[]) => {
  const specifiers = specifiersOf(entry);
  const alias = (i: number) => `_${i}`;
  return js(
    eager.map(key => `import ${JSON.stringify(key)};\n`).join('') +
      specifiers.map((s, i) => `import * as ${alias(i)} from ${JSON.stringify(s)};`).join('\n') +
      `\nexport const remote = ${JSON.stringify(entry.name)};\n` +
      `export const lazy = () => Promise.all([${lazy
        .map(key => `import(${JSON.stringify(key)})`)
        .join(', ')}]).then(chunks => chunks.map(chunk => chunk.__id));\n` +
      `export const seen = {\n` +
      specifiers.map((s, i) => `  ${JSON.stringify(s)}: ${alias(i)}.__id,`).join('\n') +
      `\n};\n`
  );
};

// A recorded entry's hashes are of placeholder content, so the browser would refuse the generated files.
const withServedIntegrity = (document: Record<string, unknown>, files: Site, folder: string) => {
  const integrity = document['integrity'] as Record<string, string> | undefined;
  if (!integrity) return document;
  const hashOf = (file: string) => {
    const served = files.get(`${folder}${file}`);
    if (!served) throw new Error(`integrity lists ${file}, which the entry never serves`);
    return `sha384-${createHash('sha384').update(served.file.body).digest('base64')}`;
  };
  return {
    ...document,
    integrity: Object.fromEntries(Object.keys(integrity).map(file => [file, hashOf(file)])),
  };
};

/**
 * With `importGraph` the remote serves that file too, and each of its scripts records how the browser itself
 * resolves what it imports, by `import.meta.resolve`, for a spec to compare the graph with.
 */
const addImportGraph = (files: Site, folder: string, name: string, imports: Graph['files']) => {
  for (const [file, { static: statics = [], dynamic = [] }] of Object.entries(imports)) {
    const served = files.get(`${folder}${file}`)!;
    served.file = js(
      `${served.file.body}\n(globalThis.__nfResolved ??= {})[import.meta.url] = () => ` +
        `${JSON.stringify([statics, dynamic])}.map(list => list.map(s => import.meta.resolve(s)));\n`
    );
  }
  files.set(`${folder}${name}`, {
    kind: 'graph',
    file: { type: 'application/json', body: JSON.stringify({ files: imports }) },
  });
};

const pathOf = (url: string) => new URL(url).pathname;
const hostOf = (url: string) => new URL(url).host;

export const compile = (entries: RemoteEntry[]): Portfolio => {
  const sites = new Map<string, Site>();
  const site = (host: string) => {
    if (!sites.has(host)) sites.set(host, new Map());
    return sites.get(host)!;
  };

  for (const entry of entries) {
    const host = hostOf(entry.url);
    const files = site(host);
    const folder = new URL('.', entry.url).pathname;
    const imports: Graph['files'] = {};
    // As published: the provider adds `url`, the step `remoteEntryUrl`.
    const {
      url: _url,
      remoteEntryUrl: _remoteEntryUrl,
      ...document
    } = entry as RemoteEntry & Record<string, unknown>;
    const body = JSON.stringify(document);
    const problems = checkV5Entry(JSON.parse(body));
    if (problems.length > 0)
      throw new Error(`${entry.url} is not a v5 remoteEntry:\n${problems.join('\n')}`);

    const specifierOf = chunkSpecifierOf(entry);
    // A converted fixture says what its files import only in its rows.
    const sharedChunks = (shared: SharedInfo) => [
      ...new Set([...chunksOf(shared), ...eagerChunksOf(entry, shared.packageName)]),
    ];
    const exposedChunks = entry.chunks?.['exposed']?.exposes ?? {};
    const lazy = lazyChunksOf(entry);

    for (const shared of entry.shared) {
      // A chunk declared as a pseudo-external is still a chunk file: served below, with `kind: 'chunk'`.
      if (isV4ChunkPseudoExternal(shared)) continue;
      const eager = sharedChunks(shared).map(specifierOf);
      for (const [pkg, file] of Object.entries(shared.entries)) {
        files.set(`${folder}${file}`, {
          kind: 'external',
          file: externalModule(
            host,
            shared.packageName,
            shared.version ?? '0.0.0',
            pkg,
            eager,
            peersOf(shared)
          ),
        });
        imports[file] = { static: [...eager, ...peersOf(shared)] };
      }
    }

    for (const exposed of entry.exposes) {
      const eager = (exposedChunks[exposed.key] ?? []).map(specifierOf);
      files.set(`${folder}${exposed.outFileName}`, {
        kind: 'module',
        file: exposedModule(entry, eager, lazy.map(specifierOf)),
      });
      imports[exposed.outFileName] = {
        static: [...eager, ...specifiersOf(entry)],
        dynamic: lazy.map(specifierOf),
      };
    }

    // A chunk carries `__id` like an external does, so `nf.resolve` can report which origin a chunk
    // specifier resolved to — the question the per-origin chunk mapping exists to answer.
    const chunkFiles = new Set([
      ...entry.shared.flatMap(sharedChunks),
      ...Object.values(exposedChunks).flat(),
      ...Object.values(entry.chunkImports ?? {}),
      ...lazy,
      ...entry.shared
        .filter(isV4ChunkPseudoExternal)
        .flatMap(shared => Object.values(shared.entries)),
    ]);
    for (const chunk of chunkFiles) {
      files.set(`${folder}${chunk}`, {
        kind: 'chunk',
        file: js(
          `export const __chunk = true;\nexport const __id = ${JSON.stringify(`${host}|${chunk}`)};\n`
        ),
      });
      imports[chunk] = {};
    }
    if (entry.importGraph) addImportGraph(files, folder, entry.importGraph, imports);

    files.set(pathOf(entry.url), {
      kind: 'entry',
      file: {
        type: 'application/json',
        body: JSON.stringify(
          withServedIntegrity(recordedDocumentOf(entry) ?? document, files, folder)
        ),
      },
    });
  }

  return {
    manifest: Object.fromEntries(entries.map(e => [e.name, e.url])),
    sites,
  };
};

export const EMPTY: Portfolio = { manifest: {}, sites: new Map() };

export type Harness = {
  port: number;
  /** Replace what the network serves. Called once per `nf.init` with the test's portfolio. */
  serve: (portfolio: Portfolio) => void;
  /** Add entries to what is fetchable without listing them in the manifest (the dynamic path). */
  add: (entries: RemoteEntry[]) => void;
  requests: Request[];
  close: () => Promise<void>;
};

export const startServer = async (boot: string, quickstart: string): Promise<Harness> => {
  const shims = readFileSync(SHIMS, 'utf8');
  let portfolio = EMPTY;
  const requests: Request[] = [];

  const sri = (body: string) => `sha384-${createHash('sha384').update(body).digest('base64')}`;
  const page = (shim: boolean, mapOverrides: boolean) => ({
    type: 'text/html',
    body:
      `<!doctype html><html><head><meta charset="utf-8"><title>nfo e2e</title>` +
      (shim
        ? `<script>window.esmsInitOptions={shimMode:true,mapOverrides:${mapOverrides}}</script>` +
          `<script src="/es-module-shims.js"></script>`
        : ``) +
      // A classic script, deliberately: a `type="module"` boot would itself be a module load, and a
      // native import map must be installed before the first one.
      `<script src="/nfo-e2e.js" crossorigin integrity="${sri(boot)}"></script></head><body></body></html>`,
  });

  // The page a quickstart.mjs user writes, plus a bus stub that records what is emitted.
  const quickstartPage = () => ({
    type: 'text/html',
    body:
      `<!doctype html><html><head><meta charset="utf-8"><title>nfo e2e quickstart</title>` +
      `<script type="application/json" id="mfe-manifest">${JSON.stringify(portfolio.manifest)}</script>` +
      `<script>globalThis.__NF_BUS__ = { emit: channel => (globalThis.__emitted ??= []).push(channel) };</script>` +
      `<script type="module" src="/quickstart.mjs"></script></head><body></body></html>`,
  });

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? PAGE_HOST}`);
    const host = url.host;
    const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };

    const send = (file: File, kind: RequestKind) => {
      requests.push({ url: `http://${host}${url.pathname}`, kind });
      res.writeHead(200, {
        ...cors,
        'content-type': file.type,
        ...(url.searchParams.has('policy')
          ? { 'integrity-policy': 'blocked-destinations=(script)' }
          : {}),
      });
      res.end(file.body);
    };

    // `?stall=headers` is never answered, `?stall=body` starts an answer that never ends.
    const stall = url.searchParams.get('stall');
    if (stall) {
      requests.push({ url: url.href, kind: 'entry' });
      if (stall === 'body')
        res.writeHead(200, { ...cors, 'content-type': 'application/json' }).write('{');
      return;
    }

    if (host === PAGE_HOST) {
      if (url.pathname === '/' && url.searchParams.has('quickstart'))
        return send(quickstartPage(), 'page');
      if (url.pathname === '/quickstart.mjs') return send(js(quickstart), 'page');
      // `/shell/` is a page with a folder of its own, for relative urls.
      if (url.pathname === '/' || url.pathname === '/shell/')
        return send(
          page(url.searchParams.get('shim') === '1', url.searchParams.get('overrides') !== '0'),
          'page'
        );
      if (url.pathname === '/es-module-shims.js') return send(js(shims), 'page');
      if (url.pathname === '/nfo-e2e.js') return send(js(boot), 'page');
      if (url.pathname === '/manifest.json')
        return send(
          { type: 'application/json', body: JSON.stringify(portfolio.manifest) },
          'manifest'
        );
    }

    const found = portfolio.sites.get(host)?.get(url.pathname);
    if (found) return send(found.file, found.kind);

    // `nf.resolve` probes one specifier from inside an origin: a module served by that origin whose
    // only job is to re-export whatever the import map resolves the specifier to.
    const probe = /^\/__probe\/(.+)\.js$/.exec(url.pathname);
    if (probe)
      return send(
        js(`export { __id } from ${JSON.stringify(decodeURIComponent(probe[1]!))};\n`),
        'module'
      );

    requests.push({ url: `http://${host}${url.pathname}`, kind: 'miss' });
    res.writeHead(404, cors);
    res.end(`no fixture for http://${host}${url.pathname}`);
  });

  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };

  return {
    port,
    serve: next => {
      portfolio = next;
    },
    add: entries => {
      const extra = compile(entries);
      for (const [host, files] of extra.sites) {
        const target = portfolio.sites.get(host) ?? new Map();
        for (const [path, file] of files) target.set(path, file);
        portfolio.sites.set(host, target);
      }
    },
    requests,
    close: () => new Promise<void>(done => server.close(() => done())),
  };
};

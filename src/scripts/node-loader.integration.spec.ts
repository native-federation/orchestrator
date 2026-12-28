/**
 * @vitest-environment node
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { ImportMap } from 'lib/core/1.domain';
import { initFederation } from 'lib/core/init-federation';

// Runs the real hooks in a child Node process (Node >= 23.6 strips the loader's types). The
// federated bundles sit under "type": "commonjs", so they only load as ESM because the loader
// marks import-map targets (and their relative chunks) as modules.
describe('node-loader in a real Node process', () => {
  let dir: string;
  const loaderURL = pathToFileURL(resolve(__dirname, 'node-loader.ts')).href;

  const write = (path: string, content: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  };

  // Writes a host script that registers the loader with `data` (unless null: the body registers
  // it), then runs `body`. Async on purpose: a test may hold the child's event loop for seconds.
  const runHost = async (name: string, data: object | null, body: string[]): Promise<string> => {
    write(
      name,
      [
        "import { register } from 'node:module';",
        `const loaderURL = ${JSON.stringify(loaderURL)};`,
        ...(data ? [`register(loaderURL, { data: ${JSON.stringify(data)} });`] : []),
        ...body,
      ].join('\n')
    );
    const { stdout } = await promisify(execFile)(process.execPath, ['--no-warnings', name], {
      cwd: dir,
      encoding: 'utf8',
      // A deadlocked child never exits on its own; kill it so a regression fails without an orphan.
      timeout: 8_000,
      killSignal: 'SIGKILL',
    });
    return stdout;
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'nf-loader-'));
    write('dist/package.json', JSON.stringify({ type: 'commonjs' }));
    write('dist/exposed/List.js', "export { list } from './chunk.js';\n");
    write('dist/exposed/chunk.js', "export const list = 'exposed';\n");
    write('dist/exposed dir/List.js', "export { list } from './chunk.js';\n");
    write('dist/exposed dir/chunk.js', "export const list = 'exposed';\n");
    symlinkSync(join(dir, 'dist/exposed'), join(dir, 'dist/exposed-link'), 'dir');
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // #79: the CJS package mirrors rxjs 7, whose `node` export condition points at dist/cjs.
  it('loads a CJS host dependency and a federated ESM bundle side by side', async () => {
    write(
      'node_modules/fakerx/package.json',
      JSON.stringify({
        name: 'fakerx',
        exports: {
          '.': {
            node: './dist/cjs/index.js',
            require: './dist/cjs/index.js',
            default: './dist/esm/index.js',
          },
        },
      })
    );
    write(
      'node_modules/fakerx/dist/cjs/index.js',
      '"use strict";\nexports.BehaviorSubject = class BehaviorSubject {};\n'
    );
    write('node_modules/fakerx/dist/esm/index.js', 'export class BehaviorSubject {}\n');
    write('dist/mfe/entry.js', "export { chunk } from './chunk.js';\n");
    write('dist/mfe/chunk.js', "export const chunk = 'federated';\n");
    const importMap = { imports: { mfe: pathToFileURL(join(dir, 'dist/mfe/entry.js')).href } };

    const out = await runHost('host-79.mjs', { initialImportMap: importMap }, [
      "const { BehaviorSubject } = await import('fakerx');",
      "const { chunk } = await import('mfe');",
      'console.log(JSON.stringify({ rx: typeof BehaviorSubject, chunk }));',
    ]);

    expect(JSON.parse(out)).toEqual({ rx: 'function', chunk: 'federated' });
  });

  // loadRemoteModule imports an exposed module by its URL (a map value, not a key). Node resolves
  // that URL to its realpath and percent-encodes it, so the match must happen before nextResolve.
  it.each([
    ['a plain dir', 'dist/exposed/'],
    ['a dir with a space', 'dist/exposed dir/'],
    ['a symlinked dir', 'dist/exposed-link/'],
  ])('loads an exposed module imported by its file:// URL from %s', async (_, folder) => {
    const exposedURL = pathToFileURL(join(dir, folder, 'List.js')).href;
    const importMap = { imports: { 'mfe/./List': exposedURL } };

    const out = await runHost('host-exposed.mjs', { initialImportMap: importMap }, [
      `const { list } = await import(${JSON.stringify(exposedURL)});`,
      'console.log(JSON.stringify({ list }));',
    ]);

    expect(JSON.parse(out)).toEqual({ list: 'exposed' });
  });

  // Remote modules are served from a worker thread: the hooks block the child's main thread
  // while they fetch, so a server on that thread could never answer. Sets `base` to its origin.
  const serveFromWorker = (sources: Record<string, string>): string[] => [
    "import { Worker } from 'node:worker_threads';",
    'const worker = new Worker(`',
    "  const { createServer } = require('node:http');",
    "  const { parentPort, workerData } = require('node:worker_threads');",
    '  const server = createServer((req, res) => {',
    "    res.writeHead(200, { 'content-type': 'text/javascript' });",
    '    res.end(workerData[req.url]);',
    '  });',
    '  server.listen(0, () => parentPort.postMessage(server.address().port));',
    `\`, { eval: true, workerData: ${JSON.stringify(sources)} });`,
    "const base = `http://127.0.0.1:${await new Promise(r => worker.once('message', r))}`;",
  ];

  it('names the specifier and parent of an unmapped bare import from an http module, and keeps builtins', async () => {
    const sources = {
      '/unmapped.js': "import 'not-in-the-map';\nexport const ok = true;\n",
      '/builtins.js':
        "import { sep } from 'node:path';\nimport { EOL } from 'os';\nexport const ok = !!sep && !!EOL;\n",
    };
    const out = await runHost('host-bare.mjs', {}, [
      ...serveFromWorker(sources),
      "const unmapped = await import(base + '/unmapped.js').then(() => null, e => e.message);",
      "const { ok: builtins } = await import(base + '/builtins.js');",
      'await worker.terminate();',
      'console.log(JSON.stringify({ base, unmapped, builtins }));',
    ]);

    const { base, unmapped, builtins } = JSON.parse(out);
    expect(unmapped).toBe(
      `Unable to resolve 'not-in-the-map' imported from ${base}/unmapped.js: not in the import map`
    );
    expect(builtins).toBe(true);
  });

  // #77 claimed parentURL could arrive empty for a remote's nested imports, which is why the
  // loader once fell back to the last fetched remote. The chunk's parentURL is set (also checked
  // by hand on Node 20.6.0, 20.20.2, 22.0.0 and 22.23.5, which can't run this spec as-is),
  // so its relative import and its scoped bare import (scope = the remote's origin) resolve.
  it("resolves a remote chunk's relative and scoped bare imports through their real parent", async () => {
    const sources = {
      '/remote/entry.js': "export { value } from './chunk.js';\n",
      '/remote/chunk.js': "export { value } from 'scoped-dep';\n",
      '/remote/scoped-dep.js': "export const value = 'scoped';\n",
    };
    const out = await runHost('host-77.mjs', null, [
      "import { MessageChannel } from 'node:worker_threads';",
      ...serveFromWorker(sources),
      'const { port1, port2 } = new MessageChannel();',
      'register(loaderURL, { data: { port: port2 }, transferList: [port2] });',
      'const map = { imports: {}, scopes: { [base + "/remote/"]: { "scoped-dep": base + "/remote/scoped-dep.js" } } };',
      "port1.postMessage({ type: 'set-import-map', map });",
      "await new Promise(r => port1.once('message', r));",
      'port1.close();',
      "const { value } = await import(base + '/remote/entry.js');",
      'await worker.terminate();',
      'console.log(JSON.stringify({ value }));',
    ]);

    expect(JSON.parse(out)).toEqual({ value: 'scoped' });
  });

  // The map comes from a real init, so this covers the whole way from `chunkImports` to the loader. The folder is
  // "type": "commonjs": a bare chunk loads as ESM because it is an import-map target, a relative one because a
  // federated module imports it.
  it('loads the bare chunks and the relative chunks of a remote through the generated map', async () => {
    const build = (name: string, specifier: (chunk: string) => string) => {
      write(
        `dist/${name}/comp.js`,
        `import { eager } from '${specifier('eager')}';\n` +
          `export const load = async () => [eager, (await import('${specifier('lazy')}')).lazy];\n`
      );
      for (const chunk of ['eager', 'lazy'])
        write(`dist/${name}/chunk-${chunk}.js`, `export const ${chunk} = '${name} ${chunk}';\n`);
      return {
        $version: 'v5',
        name,
        exposes: [{ key: './comp', outFileName: 'comp.js' }],
        shared: [],
        chunks: { exposed: { exposes: { './comp': ['chunk-eager.js'] } } },
      };
    };
    const urlOf = (name: string) => pathToFileURL(join(dir, `dist/${name}/remoteEntry.json`)).href;
    const entries: Record<string, object> = {
      [urlOf('bare')]: {
        ...build('bare', chunk => `@node-chunk/${chunk}`),
        chunkImports: {
          '@node-chunk/eager': 'chunk-eager.js',
          '@node-chunk/lazy': 'chunk-lazy.js',
        },
      },
      [urlOf('relative')]: build('relative', chunk => `./chunk-${chunk}.js`),
    };
    vi.stubGlobal('fetch', async (url: string) => ({ ok: true, json: async () => entries[url] }));
    let importMap: ImportMap | undefined;
    await initFederation(
      { bare: urlOf('bare'), relative: urlOf('relative') },
      {
        setImportMapFn: async map => (importMap = map),
        loadModuleFn: async () => ({}),
        preloadModulesFn: () => {},
      }
    ).finally(() => vi.unstubAllGlobals());

    const out = await runHost('host-chunks.mjs', { initialImportMap: importMap! }, [
      "const modules = [await import('bare/./comp'), await import('relative/./comp')];",
      'console.log(JSON.stringify(await Promise.all(modules.map(m => m.load()))));',
    ]);

    expect(JSON.parse(out)).toEqual([
      ['bare eager', 'bare lazy'],
      ['relative eager', 'relative lazy'],
    ]);
  });

  // The hooks block the child's main thread during the fetch, so its own server can never answer.
  it('rejects an import from a URL that never answers once the fetch timeout passes', async () => {
    const out = await runHost('host-timeout.mjs', { fetchTimeoutMs: 300 }, [
      "import { createServer } from 'node:http';",
      'const server = createServer(() => {});',
      'await new Promise(r => server.listen(0, r));',
      'const url = `http://127.0.0.1:${server.address().port}/remoteEntry.js`;',
      'const error = await import(url).then(() => null, e => e.message);',
      'server.close();',
      'console.log(JSON.stringify({ url, error }));',
    ]);

    const { url, error } = JSON.parse(out);
    expect(error).toBe(
      `Failed to fetch module from ${url}: no response within 300 ms (if this URL is served by the same Node process, it can never answer)`
    );
  });
});

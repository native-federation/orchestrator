import fc from 'fast-check';
import type { ImportMap, RemoteEntry } from 'lib/core/1.domain';
import type { ImportGraphFunctions } from 'lib/core/2.app/config/orchestrator-global.contract';
import {
  extraRemoteArbitrary,
  hostOf,
  portfolioArbitrary,
  toRemoteEntries,
  toRemoteEntry,
} from 'lib/testing/pooling/generate-portfolio';
import { portfolio } from 'lib/testing/pooling/portfolio';
import { convertV4RemoteEntry } from 'lib/v4/convert-v4-remote-entry';
import { createExposeImportGraph } from './expose-import-graph';

/**
 * What the graph says each import resolves to, against the maps the page was given, on random pages: an init, one to three runtime loads and a
 * warm page. The judge below reads the merged map by the browser's rules, on its own. `changed` counts
 * the answers a runtime load changed, so a resolver that only knows the init's map fails too.
 */
const PAGES = 50;

type Answer = (specifier: string, fromUrl: string) => string;

const folderOf = {
  'own origin': (i: number) => `http://r${i}/`,
  nested: (i: number): string =>
    i === 0 ? 'http://s/' : `${folderOf.nested(Math.floor((i - 1) / 2))}r${i}/`,
};

const place = (entry: RemoteEntry, folder: string): RemoteEntry => ({
  ...entry,
  url: `${folder}remoteEntry.json`,
  remoteEntryUrl: `${folder}remoteEntry.json`,
  exposes: [{ key: './x', outFileName: 'x.js' }],
  importGraph: 'nf-graph.json',
});

const judge =
  ({ imports, scopes = {} }: ImportMap): Answer =>
  (specifier, fromUrl) => {
    for (
      let folder = fromUrl.slice(0, fromUrl.lastIndexOf('/') + 1);
      folder !== 'http://';
      folder = folder.slice(0, folder.lastIndexOf('/', folder.length - 2) + 1)
    ) {
      const url = scopes[folder]?.[specifier];
      if (url) return url;
    }
    return imports[specifier] ?? specifier;
  };

const merge = (maps: ImportMap[]): ImportMap =>
  maps.reduceRight<ImportMap>(
    (merged, { imports, scopes = {} }) => ({
      imports: { ...merged.imports, ...imports },
      scopes: {
        ...merged.scopes,
        ...Object.fromEntries(
          Object.entries(scopes).map(([scope, names]) => [
            scope,
            { ...merged.scopes?.[scope], ...names },
          ])
        ),
      },
    }),
    { imports: {} }
  );

describe.each<keyof typeof folderOf>(['own origin', 'nested'])('%s', layout => {
  it.each([undefined, 'team', 'strict'])(
    'resolve gives the file the page gets, with share scope %s',
    async mixedScope => {
      const pages = fc.sample(
        portfolioArbitrary({
          minRemotes: 2,
          maxRemotes: 6,
          dense: true,
          chunks: true,
          mixedScope,
        }).chain(spec =>
          fc.record({
            spec: fc.constant(spec),
            loads: fc.array(extraRemoteArbitrary(spec), { minLength: 1, maxLength: 3 }),
          })
        ),
        { numRuns: PAGES, seed: 7 }
      );
      const wrong: string[] = [];
      const counts = { names: 0, loads: 0, changed: 0 };

      for (const [id, { spec, loads }] of pages.entries()) {
        const host = hostOf(spec);
        const p = portfolio(
          {},
          {
            hosts: host ? [host] : [],
            strict: spec.strict,
            storage: `nf-import-graph-${layout}-${mixedScope}-${id}`,
            realRepositories: true,
            assertNoTear: false,
          }
        );
        let functions: ImportGraphFunctions;
        let names: string[] = [];
        const maps: ImportMap[] = [];
        const attach = () => {
          maps.length = 0;
          p.config.exposeImportGraph = given => (functions = given);
          const { commitChanges } = p.drivers;
          p.drivers.commitChanges = (map, opts) => (maps.push(map), commitChanges(map, opts));
          p.drivers.exposeImportGraph = createExposeImportGraph(p.config, {
            ...p.adapters,
            importGraphProvider: {
              baseUrl: () => document.baseURI,
              provide: async urls => {
                const text = JSON.stringify({ files: { 'x.js': { static: names } } });
                return Object.fromEntries(urls.map(url => [url, { text }]));
              },
            },
          });
        };

        const check = async (entries: RemoteEntry[], before?: Answer) => {
          const expected = judge(merge(maps));
          names = [
            ...new Set(
              entries.flatMap(e => [
                ...e.shared.flatMap(s => Object.keys(s.entries)),
                ...Object.keys(e.chunkImports ?? {}),
                `${e.name}/./x`,
              ])
            ),
          ];
          const { files } = await functions.loadImportGraph();
          for (const { url } of entries)
            for (const [i, name] of names.entries()) {
              const from = new URL('x.js', url).href;
              const [want, got] = [expected(name, from), files[from]!.imports!.static[i]];
              counts.names++;
              if (got !== want) wrong.push(`${name} from ${from}: page ${want}, got ${got}`);
              if (before && before(name, from) !== got) counts.changed++;
            }
        };

        attach();
        const entries = toRemoteEntries(spec).map((e, i) => place(e, folderOf[layout](i)));
        try {
          await p.runInit(structuredClone(entries));
        } catch {
          continue; // A strict portfolio may be refused.
        }
        const seen = (e: RemoteEntry) =>
          (e.$version as string) === 'v4'
            ? { ...e, ...convertV4RemoteEntry(structuredClone(e)) }
            : e;
        const onPage = entries.map(seen);
        await check(onPage);

        for (const [i, load] of loads.entries()) {
          if (i === 2) {
            p.reload();
            attach();
            await p.runInit();
            await check(onPage);
          }
          const index = spec.remotes.length + i;
          const entry = place(
            toRemoteEntry(load, index, 0, spec.shareScope),
            folderOf[layout](index)
          );
          const before = judge(merge(maps));
          const known = [...onPage];
          try {
            await p.runDynamic(structuredClone(entry));
          } catch {
            await check(known);
            continue;
          }
          onPage.push(seen(entry));
          counts.loads++;
          await check(onPage, before);
        }
      }

      expect(wrong).toEqual([]);
      expect(counts.names).toBeGreaterThan(10_000);
      expect(counts.loads).toBeGreaterThan(PAGES / 2);
      expect(counts.changed).toBeGreaterThan(100);
    },
    60_000
  );
});

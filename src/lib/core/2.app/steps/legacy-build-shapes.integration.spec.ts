import type { DenseSharedInfo, ImportMap, RemoteEntry } from 'lib/core/1.domain';
import { portfolio } from 'lib/testing/pooling/portfolio';

/**
 * One package at two tags in one build, past the provider. A v4 build reaches the resolver as the converter's
 * one record per package; a v5 entry that still lists a package at two tags gets no handling of its own (core
 * 5 never writes one, and broken builds are detected in the build).
 */

let storage = 0;
// The harness's no-tear oracle reads the published entries, which for a v4 remote are not what the converter
// hands on; each case reads the map itself instead.
const fresh = (hosts: string[] = []) =>
  portfolio(
    {},
    { storage: `nf-legacy-shapes-${storage++}`, realRepositories: true, hosts, assertNoTear: false }
  );

const COMMON = '@angular/common';
const HTTP = '@angular/common/http';
const CORE = '@angular/core';
const file = (s: string) => `${s.slice(1).replace(/\//g, '_')}.js`;

const rows = (p: ReturnType<typeof fresh>, name: string) =>
  p.stored()[name]!.versions.map(v => `${v.tag}:${v.action}:[${v.remotes.map(r => r.name)}]`);

describe('a converted native-federation-core#169 remote', () => {
  // What a builder before native-federation-core#170 published: flat records, the wildcard secondary stamped
  // with the range's floor (17.1.0) beside the installed root (17.1.1). The provider hands it to the converter.
  const stamped = (name: string, pool?: string) =>
    ({
      $version: 'v4',
      name,
      url: `http://${name}/remoteEntry.json`,
      exposes: [],
      shared: [
        ...(pool ? [flat(CORE, '17.1.1', pool)] : []),
        flat(HTTP, '17.1.0', pool),
        flat(COMMON, '17.1.1', pool),
      ],
    }) as unknown as RemoteEntry;
  const flat = (packageName: string, version: string, pool?: string) => ({
    packageName,
    outFileName: file(packageName),
    version,
    requiredVersion: '^17.1.0',
    singleton: true,
    strictVersion: true,
    ...(pool ? { pool } : {}),
  });

  const dense = (packageName: string, specifiers: string[], pool?: string): DenseSharedInfo => ({
    packageName,
    version: '17.1.1',
    requiredVersion: '^17.1.0',
    singleton: true,
    strictVersion: true,
    ...(pool ? { pool } : {}),
    entries: Object.fromEntries(specifiers.map(s => [s, file(s)])),
  });

  for (const pool of [undefined, 'ng'])
    describe(pool ? 'pooled' : 'unpooled', () => {
      it("serves the package once, from its own build, at the root's version", async () => {
        const p = fresh();
        const map = await p.runInit([stamped('mfe', pool)]);

        expect(rows(p, COMMON)).toEqual(['17.1.1:share:[mfe]']);
        expect(map.imports[COMMON]).toBe(`http://mfe/${file(COMMON)}`);
        expect(map.imports[HTTP]).toBe(`http://mfe/${file(HTTP)}`);
        expect(map.scopes ?? {}).toEqual({});
      });

      // The host ships the package at the root's version, so the converted remote follows it whole.
      it('follows a host at the root version', async () => {
        const host: RemoteEntry = {
          $version: 'v5',
          name: 'shell',
          url: 'http://shell/remoteEntry.json',
          remoteEntryUrl: 'http://shell/remoteEntry.json',
          exposes: [],
          shared: [
            ...(pool ? [dense(CORE, [CORE], pool)] : []),
            dense(COMMON, [COMMON, HTTP], pool),
          ],
        };
        const p = fresh(['shell']);
        const map = await p.runInit([host, stamped('mfe', pool)]);

        expect(rows(p, COMMON)).toEqual(['17.1.1:share:[shell,mfe]']);
        expect(map.imports[COMMON]).toBe(`http://shell/${file(COMMON)}`);
        expect(map.imports[HTTP]).toBe(`http://shell/${file(HTTP)}`);
        expect(map.scopes ?? {}).toEqual({});
      });
    });
});

describe('a v5 entry that lists one package at two tags', () => {
  // The #169 shape written by hand as v5: two records of `@angular/common`, the root at 17.1.1 and `http` at
  // 17.1.0. Nothing merges them, so the record holds two rows of mfe.
  const twoTags = (name: string): RemoteEntry => ({
    $version: 'v5',
    name,
    url: `http://${name}/remoteEntry.json`,
    remoteEntryUrl: `http://${name}/remoteEntry.json`,
    exposes: [],
    shared: [record(COMMON, '17.1.1', [COMMON]), record(COMMON, '17.1.0', [HTTP])],
  });
  const record = (packageName: string, version: string, specifiers: string[]): DenseSharedInfo => ({
    packageName,
    version,
    requiredVersion: '^17.1.0',
    singleton: true,
    strictVersion: false,
    entries: Object.fromEntries(specifiers.map(s => [s, file(s)])),
  });

  // A build at two tags is no serving candidate, so mfe serves the package from its own build: both rows scope
  // and `http` is mapped. Without that exclusion the election shared 17.1.1, whose copy lists only the root, and
  // left `http` out silently.
  it('runs the package from its own build on a cold init, and logs nothing', async () => {
    const p = fresh();
    const map: ImportMap = await p.runInit([twoTags('mfe')]);

    expect(rows(p, COMMON)).toEqual(['17.1.1:scope:[mfe]', '17.1.0:scope:[mfe]']);
    expect(map).toEqual({
      imports: {},
      scopes: {
        'http://mfe/': {
          [COMMON]: `http://mfe/${file(COMMON)}`,
          [HTTP]: `http://mfe/${file(HTTP)}`,
        },
      },
    });
    expect(p.config.log.warn).not.toHaveBeenCalled();
    expect(p.config.log.error).not.toHaveBeenCalled();
  });

  // A runtime load decides every copy before it stores any, so both of mfe's records must land in the one
  // stored record, as on a cold init. Reading the record before the first write kept only the last copy:
  // the warm page then mapped `http` without its root. A load elects no serving build, so both rows share.
  it('stores both copies on a dynamic load, and the next page maps both', async () => {
    const p = fresh();
    const other: RemoteEntry = {
      $version: 'v5',
      name: 'other',
      url: 'http://other/remoteEntry.json',
      remoteEntryUrl: 'http://other/remoteEntry.json',
      exposes: [],
      shared: [record(CORE, '17.1.1', [CORE])],
    };
    await p.runInit([other]);
    await p.runDynamic(twoTags('mfe'));

    expect(rows(p, COMMON)).toEqual(['17.1.1:share:[mfe]', '17.1.0:share:[mfe]']);

    p.reload();
    const warm = await p.runInit();
    expect(warm.scopes?.['http://mfe/']).toEqual({
      [COMMON]: `http://mfe/${file(COMMON)}`,
      [HTTP]: `http://mfe/${file(HTTP)}`,
    });
  });

  // A host at two tags is no serving candidate either: it runs the package from its own build, so `http` is
  // mapped. As a candidate it shared 17.1.1, whose copy lists only the root, and dropped `http` silently.
  it('runs the package from its own build when the build is the host', async () => {
    const p = fresh(['mfe']);
    const map: ImportMap = await p.runInit([twoTags('mfe')]);

    expect(map.scopes?.['http://mfe/']).toEqual({
      [COMMON]: `http://mfe/${file(COMMON)}`,
      [HTTP]: `http://mfe/${file(HTTP)}`,
    });
  });
});

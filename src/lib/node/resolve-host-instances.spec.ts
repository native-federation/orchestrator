/**
 * @vitest-environment node
 */
import type { DenseSharedInfo, FederationInfo, RemoteEntry } from 'lib/core/1.domain';
import type { LogHandler } from 'lib/core/2.app/config/log.contract';
import type { ForProvidingRemoteEntries } from 'lib/core/2.app/driving-ports/for-providing-remote-entries.port';
import { resolveHostInstances } from './resolve-host-instances';
import { normalizeRemoteEntry } from 'lib/core/3.adapters/remote-entry/normalize-remote-entry';
import { mockConfig } from 'lib/testing/config.mock';
import { NFError } from 'lib/core/native-federation.error';

const shared = (packageName: string, singleton: boolean): DenseSharedInfo =>
  ({
    packageName,
    singleton,
    entries: { [packageName]: `${packageName}.js` },
    requiredVersion: '*',
  }) as DenseSharedInfo;

// A dense record, as a remote entry publishes one package with its secondary entrypoints.
const dense = (packageName: string, singleton: boolean, specifiers: string[]): DenseSharedInfo =>
  ({
    packageName,
    singleton,
    entries: Object.fromEntries(specifiers.map(s => [s, `${s}.js`])),
    requiredVersion: '*',
  }) as DenseSharedInfo;

const makeDeps = (
  sharedInfos: DenseSharedInfo[],
  hostRemoteEntry: Parameters<
    typeof resolveHostInstances
  >[1]['hostRemoteEntry'] = './remoteEntry.json'
) => {
  const provide = vi.fn(
    async (url: string): Promise<RemoteEntry> => ({ url, shared: sharedInfos }) as RemoteEntry
  );
  const log = {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    level: 'debug',
  } as unknown as LogHandler;
  return {
    provide,
    log,
    deps: {
      remoteEntryProvider: { provide } as ForProvidingRemoteEntries,
      hostRemoteEntry,
      log,
    },
  };
};

describe('resolveHostInstances', () => {
  it('returns undefined when no option is given', async () => {
    const { deps } = makeDeps([]);
    await expect(resolveHostInstances(undefined, deps)).resolves.toBeUndefined();
  });

  // The forms of 4.x: a JavaScript caller gets no type error for them.
  it.each([
    ['all', 'all'],
    ['a map of instances', { '@angular/core': { Component: class {} } }],
    ['a filter without load', { include: ['@angular/'] }],
    ['an empty object', {}],
  ])('rejects %s before reading the remoteEntry', async (_, option) => {
    const { deps, provide } = makeDeps([shared('@angular/core', true)]);

    const error = await resolveHostInstances(option as never, deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NFError);
    expect((error as Error).message).toContain("hostInstances needs a 'load' function");
    expect(provide).not.toHaveBeenCalled();
  });

  // Ignoring a leftover filter would bridge more than the host asked for.
  it.each(['include', 'exclude'])('rejects a leftover %s next to load', async filter => {
    const { deps, provide } = makeDeps([shared('@angular/core', true)]);
    const load = vi.fn(async (s: string) => ({ name: s }));

    const error = await resolveHostInstances({ load, [filter]: ['@angular/'] }, deps).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(NFError);
    expect((error as Error).message).toContain("no longer supports 'include' and 'exclude'");
    expect(provide).not.toHaveBeenCalled();
  });

  it('loads every shared singleton of the host remoteEntry', async () => {
    const core = { Component: 1 };
    const common = { NgIf: 1 };
    const { deps } = makeDeps([
      shared('@angular/core', true),
      shared('@angular/common', true),
      shared('only-scoped', false),
    ]);
    const load = vi.fn(
      async (s: string) => ({ '@angular/core': core, '@angular/common': common })[s]!
    );

    const result = await resolveHostInstances({ load }, deps);

    expect(result).toEqual({ '@angular/core': core, '@angular/common': common });
    expect(load).not.toHaveBeenCalledWith('only-scoped');
  });

  // Compare the keys: toEqual ignores a key whose value is undefined.
  it('leaves out a specifier load returns undefined for, without a warning', async () => {
    const modules: Record<string, object> = { rxjs: { of: 1 } };
    const { deps, log } = makeDeps([dense('rxjs', true, ['rxjs', 'rxjs/operators'])]);

    const result = await resolveHostInstances({ load: s => modules[s] }, deps);

    expect(Object.keys(result!)).toEqual(['rxjs']);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it.each([null, 42, 'text', true])(
    'skips a specifier load returns %j for and warns',
    async value => {
      const { deps, log } = makeDeps([shared('@angular/core', true), shared('broken', true)]);
      const load = (s: string) => (s === 'broken' ? (value as never) : { name: s });

      const result = await resolveHostInstances({ load }, deps);

      expect(Object.keys(result!)).toEqual(['@angular/core']);
      expect(log.warn).toHaveBeenCalledExactlyOnceWith(
        0,
        expect.stringContaining("could not load 'broken'")
      );
    }
  );

  // A CommonJS package loaded through require() can be a function.
  it('bridges a function', async () => {
    const lodash = Object.assign(() => undefined, { map: 1 });
    const { deps } = makeDeps([shared('lodash', true)]);

    const result = await resolveHostInstances({ load: () => lodash }, deps);

    expect(result!['lodash']).toBe(lodash);
  });

  it('deduplicates repeated package names', async () => {
    const { deps } = makeDeps([shared('@angular/core', true), shared('@angular/core', true)]);
    const load = vi.fn(async (s: string) => ({ name: s }));

    const result = await resolveHostInstances({ load }, deps);

    expect(Object.keys(result!)).toEqual(['@angular/core']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('skips a specifier that fails to load and warns, keeping the rest', async () => {
    const { deps, log } = makeDeps([shared('@angular/core', true), shared('broken', true)]);
    const load = vi.fn(async (s: string) => {
      if (s === 'broken') throw new Error('cannot resolve');
      return { name: s };
    });

    const result = await resolveHostInstances({ load }, deps);

    expect(Object.keys(result!)).toEqual(['@angular/core']);
    expect(log.warn).toHaveBeenCalledWith(0, expect.stringContaining("could not load 'broken'"));
  });

  it('rejects without a hostRemoteEntry', async () => {
    const { deps } = makeDeps([], false);
    const load = vi.fn();

    const error = await resolveHostInstances({ load }, deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NFError);
    expect((error as Error).message).toContain('hostInstances needs a hostRemoteEntry');
    expect(load).not.toHaveBeenCalled();
  });

  it('passes the host remoteEntry integrity through to the provider', async () => {
    const { deps, provide } = makeDeps([shared('@angular/core', true)], {
      url: 'file:///remoteEntry.json',
      integrity: 'sha384-abc',
    });
    const load = vi.fn(async (s: string) => ({ name: s }));

    await resolveHostInstances({ load }, deps);

    expect(provide).toHaveBeenCalledWith('file:///remoteEntry.json', { integrity: 'sha384-abc' });
  });

  // A remote bound to the host's rxjs-interop file but the app's own core runs two Angular cores (NG0203).
  it('bridges every entrypoint of a dense singleton record', async () => {
    const { deps } = makeDeps([
      dense('@angular/core', true, ['@angular/core', '@angular/core/rxjs-interop']),
    ]);
    const load = vi.fn(async (s: string) => ({ name: s }));

    const result = await resolveHostInstances({ load }, deps);

    expect(Object.keys(result!)).toEqual(['@angular/core', '@angular/core/rxjs-interop']);
  });

  it('bridges no entrypoint of a dense record that is not a singleton', async () => {
    const { deps } = makeDeps([dense('@s/ui', false, ['@s/ui', '@s/ui/table'])]);
    const load = vi.fn(async (s: string) => ({ name: s }));

    const result = await resolveHostInstances({ load }, deps);

    expect(result).toEqual({});
    expect(load).not.toHaveBeenCalled();
  });

  it('bridges a specifier two singleton records list once', async () => {
    const { deps } = makeDeps([
      dense('@angular/core', true, ['@angular/core', '@angular/core/rxjs-interop']),
      dense('@angular/core/rxjs-interop', true, ['@angular/core/rxjs-interop']),
    ]);
    const load = vi.fn(async (s: string) => ({ name: s }));

    await resolveHostInstances({ load }, deps);

    expect(load.mock.calls.map(([s]) => s)).toEqual([
      '@angular/core',
      '@angular/core/rxjs-interop',
    ]);
  });
  it('bridges a singleton record by its own specifier once it is normalized', async () => {
    const raw: FederationInfo = {
      $version: 'v5',
      name: 'host',
      exposes: [],
      shared: [
        {
          packageName: 'rxjs',
          entries: { rxjs: 'rxjs.js' },
          singleton: true,
          strictVersion: false,
          requiredVersion: '^7.0.0',
          version: '7.8.0',
        },
      ],
    };
    const { shared: records } = normalizeRemoteEntry(raw, './remoteEntry.json', mockConfig());
    const { deps } = makeDeps(records);
    const load = vi.fn(async (s: string) => ({ name: s }));

    const result = await resolveHostInstances({ load }, deps);

    expect(Object.keys(result!)).toEqual(['rxjs']);
  });
});

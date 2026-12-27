import {
  ScopedVersion,
  SharedVersion,
  SharedVersionAction,
  SharedVersionMeta,
} from 'lib/core/1.domain';
import type { ForVersionChecking } from 'lib/core/2.app/driving-ports/for-version-checking.port';

/**
 * Mirrors the newest-first sort that every `write()` performs (`createStoreRemoteEntry`), so a
 * hand-seeded fixture cannot encode a version order production is unable to produce. Seed helpers that
 * write straight into the repository must go through this — `determine` reads `versions[0]` as the latest
 * and keeps the first candidate of equal cost, both of which are only correct on a sorted list.
 */
export const newestFirst = (
  versions: SharedVersion[],
  compare: ForVersionChecking['compare']
): SharedVersion[] => [...versions].sort((a, b) => compare(b.tag, a.tag));

export const mockVersionRemote = (
  name: string,
  external: string = 'test-dep',
  options: Partial<SharedVersionMeta> & { file?: string } = {}
): SharedVersionMeta => ({
  name,
  requiredVersion: options.requiredVersion || '~2.1.0',
  strictVersion: options.strictVersion ?? true,
  cached: options.cached ?? false,
  ...(options.eagerChunks ? { eagerChunks: options.eagerChunks } : {}),
  ...(options.preload ? { preload: options.preload } : {}),
  pool: options.pool,
  servedBy: options.servedBy,
  entries: options.entries ?? { [external]: options.file ?? `${external}.js` },
});

type mockSharedVersionOptions = {
  remotes:
    string[] | Record<string, Partial<SharedVersionMeta> & { host?: boolean; file?: string }>;
  host?: boolean;
  action?: SharedVersionAction;
};

export const mockSharedVersion = (
  tag: string,
  external: string = 'test-dep',
  opt: mockSharedVersionOptions
): SharedVersion => {
  const remoteList = Array.isArray(opt.remotes)
    ? opt.remotes.map(name =>
        mockVersionRemote(name, external, { requiredVersion: `~${tag.substring(0, 3)}.0` })
      )
    : Object.entries(opt.remotes).map(([name, remoteOpt]) =>
        mockVersionRemote(name, external, {
          requiredVersion: `~${tag.substring(0, 3)}.0`,
          ...remoteOpt,
        })
      );

  return {
    tag,
    host:
      remoteList.some(r => r.name.includes('host')) ||
      Object.values(opt.remotes).some((opts: any) => opts?.host) ||
      false,
    action: 'skip',
    ...opt,
    remotes: remoteList,
  };
};

export const mockScopedVersion = (tag: string, external: string = 'test-dep'): ScopedVersion => ({
  tag,
  entries: { [external]: `${external}.js` },
});

export const mockVersion = {
  shared: mockSharedVersion,
  scoped: mockScopedVersion,
};

export const mockVersion_A = {
  v2_1_3: (opt: Partial<mockSharedVersionOptions> = {}) =>
    mockVersion.shared('2.1.3', 'dep-a', {
      remotes: opt.remotes ?? ['team/host'],
      host: true,
      ...opt,
    }),
  v2_1_2: (opt: Partial<mockSharedVersionOptions> = {}) =>
    mockVersion.shared('2.1.2', 'dep-a', {
      remotes: opt.remotes ?? ['team/mfe1', 'team/mfe2'],
      ...opt,
    }),
  v2_1_1: (opt: Partial<mockSharedVersionOptions> = {}) =>
    mockVersion.shared('2.1.1', 'dep-a', { remotes: opt.remotes ?? ['team/mfe3'], ...opt }),
};

export const mockVersion_B = {
  v2_2_2: (opt: Partial<mockSharedVersionOptions> = {}) =>
    mockVersion.shared('2.2.2', 'dep-b', { remotes: opt.remotes ?? ['team/mfe1'], ...opt }),
  v2_1_2: (opt: Partial<mockSharedVersionOptions> = {}) =>
    mockVersion.shared('2.1.2', 'dep-b', { remotes: opt.remotes ?? ['team/mfe2'], ...opt }),
  v2_1_1: (opt: Partial<mockSharedVersionOptions> = {}) =>
    mockVersion.shared('2.1.1', 'dep-b', { remotes: opt.remotes ?? ['team/mfe3'], ...opt }),
};

export const mockVersion_E = {
  v1_2_3: () => mockVersion.scoped('1.2.3', 'dep-e'),
  v1_2_4: () => mockVersion.scoped('1.2.4', 'dep-e'),
};

export const mockVersion_F = {
  v1_2_3: () => mockVersion.scoped('1.2.3', 'dep-f'),
  v1_2_4: () => mockVersion.scoped('1.2.4', 'dep-f'),
};

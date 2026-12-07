import type { ForPoolingDynamicExternals } from '../../driver-ports/init/for-pooling-dynamic-externals.port';
import { createPoolDynamicExternals } from './pool-dynamic-externals';
import type { ConfigContract } from 'lib/core/2.app/config';
import { mockConfig } from 'lib/testing/config.mock';
import type {
  DenseSharedInfo,
  RemoteEntry,
  SharedExternal,
  SharedVersion,
} from 'lib/core/1.domain';
import type { LoadActions } from 'lib/core/1.domain/remote-entry/load-actions.contract';
import { mockSharedInfo } from 'lib/testing/domain/remote-entry/shared-info.mock';
import { mockVersionRemote } from 'lib/testing/domain/externals/version.mock';
import { labelStoredByNpmScope } from 'lib/testing/pooling/label-by-npm-scope';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { Optional } from 'lib/utils/optional';
import type { RemoteInfo } from 'lib/core/1.domain';
import type { DrivingContract } from '../../driving-ports/driving.contract';
import { createVersionCheck } from 'lib/core/3.adapters/checks/version.check';

// A committed external: the first version is the `share` one, i.e. `remotes[0]` of it is the build
// serving that member. Later versions are copies other builds hold.
//
// `update-cache` runs before this step and writes the loaded remote's own copies too, so a fixture that
// leaves `mfe` out of the record models a state production cannot reach — and the gate reads what the
// remote imports off exactly those copies. Every portfolio below that expects a verdict lists `mfe`.
//
// Every copy is `cached`, as generate-import-map marks a copy the committed map publishes: the gate counts only
// those as serving `imports`. mfe's flag is never read, being the load's own.
const committed = (
  name: string,
  ...versions: {
    tag: string;
    remotes: string[];
    action?: SharedVersion['action'];
    // `store-remote-entry` persists a declared `pool` onto the copy, so the committed record is where
    // membership is read from — a label on somebody else's copy groups this family for the whole portfolio.
    pool?: string;
    // The specifiers each copy lists; the external's own name when absent.
    entries?: string[];
  }[]
): SharedExternal => ({
  dirty: false,
  versions: versions.map((v, i) => ({
    tag: v.tag,
    host: false,
    action: v.action ?? (i === 0 ? 'share' : 'skip'),
    remotes: v.remotes.map(remote =>
      mockVersionRemote(remote, name, {
        requiredVersion: `^${v.tag.split('.')[0]}.0.0`,
        pool: v.pool,
        cached: true,
        ...(v.entries && { entries: Object.fromEntries(v.entries.map(e => [e, `${e}.js`])) }),
      })
    ),
  })),
});

const shared = (
  name: string,
  opt: { pool?: string; shareScope?: string; entries?: string[] } = {}
): DenseSharedInfo =>
  mockSharedInfo(name, {
    requiredVersion: '^17.0.0',
    singleton: true,
    pool: opt.pool,
    shareScope: opt.shareScope,
    ...(opt.entries && { entries: Object.fromEntries(opt.entries.map(e => [e, `${e}.js`])) }),
  });

const entryWith = (...externals: DenseSharedInfo[]): RemoteEntry => ({
  $version: 'v5',
  name: 'mfe',
  url: 'http://mfe/remoteEntry.json',
  exposes: [],
  shared: externals,
});

describe('createPoolDynamicExternals', () => {
  let poolDynamicExternals: ForPoolingDynamicExternals;
  let config: ConfigContract;
  let adapters: DrivingContract;

  // Scoped packages are labelled by their npm scope, as the build labels them by default; explicit labels win.
  const givenCommitted = (externals: Record<string, SharedExternal>) => {
    // Labelled up front, so a spec snapshotting `externals` sees the record as the step reads it.
    labelStoredByNpmScope(externals);
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => externals);
  };

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({}));
    // Real semver: the gate's newest-first record order and its v-prefixed tags go through it too.
    adapters.versionCheck = createVersionCheck();
    poolDynamicExternals = createPoolDynamicExternals(config, adapters);
  });

  const writes = () => vi.mocked(adapters.sharedExternalsRepo.addOrUpdate).mock.calls;

  // Last write wins: the name sync may write a member again after its verdict.
  const writtenFor = (name: string): SharedExternal | undefined =>
    writes()
      .filter(c => c[0] === name)
      .at(-1)?.[1];

  // Every verdict the record ends up holding: a scoped copy's `poolCause` and any `servedBy`. Islands are
  // read from here, not from the warnings.
  const verdictsWritten = (): string[] =>
    [...new Set(writes().map(c => c[0]))]
      .flatMap(name =>
        writtenFor(name)!
          .versions.flatMap(v => v.remotes)
          .flatMap(r => [
            ...(r.poolCause ? [`${r.name}@${name}: ${r.poolCause}`] : []),
            ...(r.servedBy ? [`${r.name}@${name}: served by ${r.servedBy}`] : []),
          ])
      )
      .sort();

  // A record the orchestrator never writes itself: mfe lists core twice. A remote ships one copy per
  // member, so the gate reads mfe's first row, as the election does: core 17.0.0, which the map serves. The
  // second row's ^16 would reject the committed 17.0.0 and island mfe for a copy it does not run.
  it('reads a duplicated row of the loaded remote as the first one', async () => {
    givenCommitted({
      '@framework/core': committed(
        '@framework/core',
        { tag: '17.0.0', remotes: ['host', 'mfe'] },
        { tag: '16.0.0', remotes: ['mfe'] }
      ),
      '@framework/common': committed('@framework/common', {
        tag: '17.0.0',
        remotes: ['host', 'mfe'],
      }),
    });

    const result = await poolDynamicExternals({
      entry: entryWith(shared('@framework/core'), shared('@framework/common')),
      actions: {
        '@framework/core': { action: 'skip', covered: ['@framework/core'] },
        '@framework/common': { action: 'skip', covered: ['@framework/common'] },
      },
    });

    expect(result.actions['@framework/core']).toEqual({
      action: 'skip',
    });
    expect(verdictsWritten()).toEqual([]);
  });

  it('scopes the family when no committed build ships the combination it would be handed', async () => {
    // The capture's shape: forms@22.0.8 and forms/signals@21.2.18 are both committed, from two builds
    // that ship neither of the other's members. Nobody so far consumed both; this remote would be the one
    // to bridge them, running forms from one build and signals from another. Comparing the two committed
    // builds with each other would be version arithmetic; what counts is whether *any* build shipped the
    // pair, and none did.
    givenCommitted({
      '@framework/forms': committed(
        '@framework/forms',
        { tag: '22.0.8', remotes: ['team/a', 'mfe'] },
        { tag: '21.2.18', remotes: ['team/legacy'] }
      ),
      '@framework/forms/signals': committed(
        '@framework/forms/signals',
        { tag: '21.2.18', remotes: ['team/legacy'] },
        { tag: '22.0.8', remotes: ['mfe'] }
      ),
    });
    const entry = entryWith(shared('@framework/forms'), shared('@framework/forms/signals'));
    const actions: LoadActions = {
      '@framework/forms': { action: 'skip', covered: ['@framework/forms'] },
      '@framework/forms/signals': { action: 'skip', covered: ['@framework/forms/signals'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/forms']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/forms/signals']).toEqual({ action: 'scope' });
    // mfe's ^22 rejects the committed signals@21.2.18, so this is a range rejection, not a missing
    // entrypoint: `incompatible` on every copy mfe holds.
    expect(verdictsWritten()).toEqual([
      'mfe@@framework/forms/signals: incompatible',
      'mfe@@framework/forms: incompatible',
    ]);
  });

  it('dedups when a committed build did ship the whole combination', async () => {
    // The same shape with the bridge present: team/a ships both members at the tags the committed map
    // serves them at, so the combination mfe is handed is one a build compiled — provider identity is
    // irrelevant at equal versions — and mfe keeps both dedups, adding nothing to the map.
    givenCommitted({
      '@framework/forms': committed('@framework/forms', {
        tag: '22.0.8',
        remotes: ['team/a', 'mfe'],
      }),
      '@framework/forms/signals': committed('@framework/forms/signals', {
        tag: '22.0.8',
        remotes: ['team/a', 'mfe'],
      }),
    });
    const entry = entryWith(shared('@framework/forms'), shared('@framework/forms/signals'));
    const actions: LoadActions = {
      '@framework/forms': { action: 'skip', covered: ['@framework/forms'] },
      '@framework/forms/signals': { action: 'skip', covered: ['@framework/forms/signals'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions).toEqual({
      '@framework/forms': { action: 'skip' },
      '@framework/forms/signals': { action: 'skip' },
    });
  });

  it('lets a remote that agrees with the committed map add the package it introduces', async () => {
    // mfe ships core at exactly the committed tag and cdk, which nobody committed. Agreeing, it takes the
    // global core and its own cdk is what the map adds: both actions stand.
    givenCommitted({
      '@framework/core': committed('@framework/core', {
        tag: '22.0.8',
        remotes: ['team/a', 'mfe'],
      }),
      '@framework/cdk': committed('@framework/cdk', { tag: '22.0.6', remotes: ['mfe'] }),
    });
    const entry = entryWith(shared('@framework/core'), shared('@framework/cdk'));
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/cdk': { action: 'share' },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions).toEqual({
      '@framework/core': { action: 'skip' },
      '@framework/cdk': { action: 'share' },
    });
    // Whatever is written names the pool; no copy of mfe carries a verdict.
    for (const [, written] of vi.mocked(adapters.sharedExternalsRepo.addOrUpdate).mock.calls)
      for (const version of written.versions)
        for (const meta of version.remotes.filter(r => r.name === 'mfe')) {
          expect(meta.servedBy).toBeUndefined();
          expect(meta.poolCause).toBeUndefined();
        }
  });

  it('does not let an entrypoint at another tag than its committed siblings agree', async () => {
    // Material ships entrypoints only, no root. The map serves `/sort` at 17.0.2; mfe introduces `/table` at
    // 17.0.0. Same package, so mfe disagrees: publishing its table would put two Material builds in the map.
    const SORT = '@framework/material/sort';
    const TABLE = '@framework/material/table';
    givenCommitted({
      '@framework/core': committed('@framework/core', {
        tag: '17.0.0',
        remotes: ['team/a', 'mfe'],
      }),
      '@framework/material': committed(
        '@framework/material',
        { tag: '17.0.2', remotes: ['team/a'], entries: [SORT] },
        { tag: '17.0.0', remotes: ['mfe'], entries: [TABLE], action: 'share' }
      ),
    });
    const entry = entryWith(
      shared('@framework/core'),
      shared('@framework/material', { entries: [TABLE] })
    );
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/material': { action: 'share' },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/material']).toEqual({ action: 'scope' });
  });

  it('does not count its own new copies as served by the committed map', async () => {
    // update-cache has already recorded mfe's forms as a shared version, but the committed map holds no
    // forms at all. mfe also runs router@22.0.5 against the committed 22.1.0, so it cannot add forms beside
    // it either: forms is the gap, and mfe serves its own family.
    givenCommitted({
      '@framework/router': committed(
        '@framework/router',
        { tag: '22.1.0', remotes: ['team/a'] },
        { tag: '22.0.5', remotes: ['mfe'] }
      ),
      '@framework/forms': committed('@framework/forms', { tag: '22.0.5', remotes: ['mfe'] }),
    });
    const entry = entryWith(shared('@framework/router'), shared('@framework/forms'));
    const actions: LoadActions = {
      '@framework/router': { action: 'skip', covered: ['@framework/router'] },
      '@framework/forms': { action: 'share' },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/forms']).toEqual({ action: 'scope' });
    // Its router@22.0.5 accepts the committed 22.1.0: what it lacks is forms, so the family is uncovered.
    expect(verdictsWritten()).toEqual([
      'mfe@@framework/forms: uncovered',
      'mfe@@framework/router: uncovered',
    ]);
  });

  it('accepts the committed tag as its own when its copy ships it v-prefixed, whatever its range', async () => {
    // A copy is never incompatible with its own version, compared by semver (`v17.0.0` is `17.0.0`).
    // mfe's ranges drifted to ~16 and exclude the committed 17.0.0, which is still its own build.
    const record = {
      '@framework/core': committed(
        '@framework/core',
        { tag: '17.0.0', remotes: ['team/a'] },
        { tag: 'v17.0.0', remotes: ['mfe'] }
      ),
      '@framework/common': committed(
        '@framework/common',
        { tag: '17.0.0', remotes: ['team/a'] },
        { tag: 'v17.0.0', remotes: ['mfe'] }
      ),
    };
    for (const external of Object.values(record))
      external.versions[1]!.remotes[0]!.requiredVersion = '~16.0.0';
    givenCommitted(record);
    const entry = entryWith(shared('@framework/core'), shared('@framework/common'));
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/common': { action: 'skip', covered: ['@framework/common'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions).toEqual({
      '@framework/core': { action: 'skip' },
      '@framework/common': { action: 'skip' },
    });
    expect(verdictsWritten()).toEqual([]);
  });

  it('scopes patch drift across two committed builds that no build shipped together', async () => {
    // The committed map serves core@22.0.8 from team/a and cdk@22.0.6 from team/b; mfe imports both. The
    // two sit on one minor line, but no build shipped that pair, so mfe serves its own family and pays the
    // download.
    givenCommitted({
      '@framework/core': committed(
        '@framework/core',
        { tag: '22.0.8', remotes: ['team/a'] },
        { tag: '22.0.6', remotes: ['team/b'] },
        { tag: '22.0.5', remotes: ['mfe'] }
      ),
      '@framework/cdk': committed(
        '@framework/cdk',
        { tag: '22.0.6', remotes: ['team/b'] },
        { tag: '22.0.5', remotes: ['mfe'] }
      ),
    });
    const entry = entryWith(shared('@framework/core'), shared('@framework/cdk'));
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/cdk': { action: 'skip', covered: ['@framework/cdk'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/cdk']).toEqual({ action: 'scope' });
  });

  it('scopes the family when a build serving it runs an entrypoint of a mapped package at another tag', async () => {
    // mfe ships router only, and team/b's router file binds core/testing where team/b runs it: from its own
    // scope, at 17.0.1. The map lists no core/testing; its package core is at 17.0.0, and one package is one
    // version, so mfe would reach core's family at two tags.
    givenCommitted({
      '@framework/core': committed(
        '@framework/core',
        { tag: '17.0.0', remotes: ['team/a'] },
        {
          tag: '17.0.1',
          remotes: ['team/b'],
          action: 'scope',
          entries: ['@framework/core/testing'],
        }
      ),
      '@framework/router': committed('@framework/router', {
        tag: '17.0.0',
        remotes: ['team/b', 'mfe'],
      }),
    });
    const entry = entryWith(shared('@framework/router'));

    const result = await poolDynamicExternals({
      entry,
      actions: { '@framework/router': { action: 'skip', covered: ['@framework/router'] } },
    });

    expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
    expect(verdictsWritten()).toEqual(['mfe@@framework/router: uncovered']);
  });

  it('scopes the family when a build serving it runs a pool-mate from a subpool at another tag', async () => {
    // team/b publishes router, yet runs core from team/c's subpool at 17.0.1, so its router file binds that
    // core, while the map serves team/a's 17.0.0. Init never pairs the two (only global remotes publish), but
    // a load that merges two pools can.
    const core = committed(
      '@framework/core',
      { tag: '17.0.1', remotes: ['team/c'], action: 'scope' },
      { tag: '17.0.1', remotes: ['team/b'], action: 'skip' },
      { tag: '17.0.0', remotes: ['team/a', 'mfe'], action: 'share' }
    );
    core.versions[1]!.remotes[0]!.servedBy = 'team/c';
    givenCommitted({
      '@framework/core': core,
      '@framework/router': committed('@framework/router', {
        tag: '17.0.0',
        remotes: ['team/b', 'mfe'],
      }),
    });
    const entry = entryWith(shared('@framework/core'), shared('@framework/router'));
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/router': { action: 'skip', covered: ['@framework/router'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
  });

  it("scopes the family when a build serving it runs its subpool build's tag, though its own copy is the map's", async () => {
    // team/b's core copy sits at the map's 17.0.0, but it is served by team/c's subpool and runs team/c's
    // 17.0.1 files, so team/b's router binds core at 17.0.1.
    const core = committed(
      '@framework/core',
      { tag: '17.0.1', remotes: ['team/c'], action: 'scope' },
      { tag: '17.0.0', remotes: ['team/a', 'mfe'], action: 'share' },
      { tag: '17.0.0', remotes: ['team/b'], action: 'skip' }
    );
    core.versions[2]!.remotes[0]!.servedBy = 'team/c';
    givenCommitted({
      '@framework/core': core,
      '@framework/router': committed('@framework/router', {
        tag: '17.0.0',
        remotes: ['team/b', 'mfe'],
      }),
    });
    const entry = entryWith(shared('@framework/core'), shared('@framework/router'));
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/router': { action: 'skip', covered: ['@framework/router'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
  });

  it('scopes the family when a build serving it runs its own tag of a pool-mate the map serves at another', async () => {
    // mfe ships core 17.0.1, its range accepts the map's 17.0.0, and team/a witnesses the map's pair. But
    // team/b serves router and runs core at 17.0.1 from its scope: mfe reaches core at the map's 17.0.0
    // through team/a's file and at 17.0.1 through team/b's. Where the map has a tag, the load's own is no
    // reference.
    givenCommitted({
      '@framework/core': committed(
        '@framework/core',
        { tag: '17.0.1', remotes: ['team/b'], action: 'scope' },
        { tag: '17.0.1', remotes: ['mfe'], action: 'skip' },
        { tag: '17.0.0', remotes: ['team/a'], action: 'share' }
      ),
      '@framework/router': committed('@framework/router', {
        tag: '17.0.0',
        remotes: ['team/b', 'team/a', 'mfe'],
      }),
    });
    const entry = entryWith(shared('@framework/core'), shared('@framework/router'));
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/router': { action: 'skip', covered: ['@framework/router'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
  });

  describe('a pool-mate the map does not serve, run off the map by a build serving the load', () => {
    // team/b serves router and runs its own cdk; the map serves no cdk.
    const cdkOf = (
      ...versions: {
        tag: string;
        remotes: string[];
        action: SharedVersion['action'];
        entries?: string[];
      }[]
    ) => committed('@framework/cdk', ...versions);
    const routerFrom = (remote: string) =>
      committed('@framework/router', { tag: '17.0.0', remotes: [remote, 'mfe'] });
    const actionsOf = (...names: string[]): LoadActions =>
      Object.fromEntries(names.map(n => [n, { action: 'skip' as const, covered: [n] }]));

    it('scopes the family when the load ships it at another tag', async () => {
      // mfe agrees with the map and publishes its own cdk 17.0.0, yet team/b's router binds cdk 17.0.1.
      givenCommitted({
        '@framework/router': routerFrom('team/b'),
        '@framework/cdk': cdkOf(
          { tag: '17.0.1', remotes: ['team/b'], action: 'scope' },
          { tag: '17.0.0', remotes: ['mfe'], action: 'share' }
        ),
      });
      const entry = entryWith(shared('@framework/router'), shared('@framework/cdk'));
      const actions = {
        ...actionsOf('@framework/router'),
        '@framework/cdk': { action: 'share' as const },
      };

      const result = await poolDynamicExternals({ entry, actions });

      expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
      expect(result.actions['@framework/cdk']).toEqual({ action: 'scope' });
    });

    it('scopes the family when two builds serving it run it at two tags', async () => {
      // team/b's router binds cdk 17.0.1 and team/c's forms binds cdk 17.0.2; mfe ships no cdk.
      givenCommitted({
        '@framework/router': routerFrom('team/b'),
        '@framework/forms': committed('@framework/forms', {
          tag: '17.0.0',
          remotes: ['team/c', 'mfe'],
        }),
        '@framework/cdk': cdkOf(
          { tag: '17.0.2', remotes: ['team/c'], action: 'scope' },
          { tag: '17.0.1', remotes: ['team/b'], action: 'scope' }
        ),
      });
      const entry = entryWith(shared('@framework/router'), shared('@framework/forms'));

      const result = await poolDynamicExternals({
        entry,
        actions: actionsOf('@framework/router', '@framework/forms'),
      });

      expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
      expect(result.actions['@framework/forms']).toEqual({ action: 'scope' });
    });

    it('scopes the family when two builds serving it run two entrypoints of it at two tags', async () => {
      // team/b runs cdk/a at 17.0.1 and team/c runs cdk/b at 17.0.2: two specifiers, one package, so two
      // versions of cdk.
      givenCommitted({
        '@framework/router': routerFrom('team/b'),
        '@framework/forms': committed('@framework/forms', {
          tag: '17.0.0',
          remotes: ['team/c', 'mfe'],
        }),
        '@framework/cdk': cdkOf(
          { tag: '17.0.2', remotes: ['team/c'], action: 'scope', entries: ['@framework/cdk/b'] },
          { tag: '17.0.1', remotes: ['team/b'], action: 'scope', entries: ['@framework/cdk/a'] }
        ),
      });
      const entry = entryWith(shared('@framework/router'), shared('@framework/forms'));

      const result = await poolDynamicExternals({
        entry,
        actions: actionsOf('@framework/router', '@framework/forms'),
      });

      expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
      expect(result.actions['@framework/forms']).toEqual({ action: 'scope' });
    });

    it('takes the map when one build runs it and the load ships none', async () => {
      // mfe reaches cdk only through team/b's router, so only at 17.0.1.
      givenCommitted({
        '@framework/router': routerFrom('team/b'),
        '@framework/cdk': cdkOf({ tag: '17.0.1', remotes: ['team/b'], action: 'scope' }),
      });
      const entry = entryWith(shared('@framework/router'));

      const result = await poolDynamicExternals({ entry, actions: actionsOf('@framework/router') });

      expect(result.actions['@framework/router']!.action).toBe('skip');
      expect(verdictsWritten()).toEqual([]);
    });
  });

  it('scopes the family when the build serving it runs a pool-mate from its own scope, even at the tag the map serves', async () => {
    // team/b runs core from its own scope row at the map's 17.0.0, but its own file: its router binds team/b's
    // core, a second instance beside team/a's core the map hands mfe.
    givenCommitted({
      '@framework/core': committed(
        '@framework/core',
        { tag: '17.0.0', remotes: ['team/a', 'mfe'], action: 'share' },
        { tag: '17.0.0', remotes: ['team/b'], action: 'scope' }
      ),
      '@framework/router': committed('@framework/router', {
        tag: '17.0.0',
        remotes: ['team/b', 'mfe'],
      }),
    });
    const entry = entryWith(shared('@framework/core'), shared('@framework/router'));
    const actions: LoadActions = {
      '@framework/core': { action: 'skip', covered: ['@framework/core'] },
      '@framework/router': { action: 'skip', covered: ['@framework/router'] },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'scope' });
    expect(result.actions['@framework/router']).toEqual({ action: 'scope' });
    expect(config.log.warn).toHaveBeenCalledWith(
      8,
      // Wording is pinned in island-warnings.contract.spec.ts alone.
      expect.stringContaining("'team/b'")
    );
  });

  it("never touches another remote's copy, whatever it decides", async () => {
    const externals = {
      '@framework/forms': committed(
        '@framework/forms',
        { tag: '22.0.8', remotes: ['team/a', 'mfe'] },
        { tag: '21.2.18', remotes: ['team/legacy'] }
      ),
      '@framework/forms/signals': committed(
        '@framework/forms/signals',
        { tag: '21.2.18', remotes: ['team/legacy'] },
        { tag: '22.0.8', remotes: ['mfe'] }
      ),
    };
    givenCommitted(externals);
    const snapshot = JSON.stringify(externals);
    const entry = entryWith(shared('@framework/forms'), shared('@framework/forms/signals'));

    await poolDynamicExternals({
      entry,
      actions: {
        '@framework/forms': { action: 'skip', covered: ['@framework/forms'] },
        '@framework/forms/signals': { action: 'skip', covered: ['@framework/forms/signals'] },
      },
    });

    expect(JSON.stringify(externals)).toBe(snapshot);
    // Whatever it writes back is the loaded remote's own copies: every other remote's copy is exactly as
    // the committed map was built from it — same version, same action, same meta.
    const others = (external: SharedExternal) =>
      external.versions.flatMap(v =>
        v.remotes.filter(r => r.name !== 'mfe').map(r => ({ tag: v.tag, action: v.action, r }))
      );
    for (const [name, written] of vi.mocked(adapters.sharedExternalsRepo.addOrUpdate).mock.calls)
      expect(others(written)).toEqual(others(externals[name as keyof typeof externals]));
  });

  it('passes actions through when the committed scope carries no pool state at all', async () => {
    // No `pool` label or stored pool anywhere in the committed scope (unscoped packages carry no npm-scope
    // label) → no pool, so update-cache's actions pass through even though the family is right there.
    const entry = entryWith(shared('foo'), shared('bar'));
    givenCommitted({
      foo: committed('foo', { tag: '17.0.0', remotes: ['host', 'mfe'] }),
      bar: committed('bar', { tag: '17.0.0', remotes: ['host', 'mfe'] }),
    });
    const actions: LoadActions = {
      foo: { action: 'skip', covered: ['foo'], override: { foo: 'http://host/foo.js' } },
      bar: { action: 'scope' },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions).toEqual({
      foo: { action: 'skip', override: { foo: 'http://host/foo.js' } },
      bar: { action: 'scope' },
    });
    expect(adapters.sharedExternalsRepo.addOrUpdate).not.toHaveBeenCalled();
  });

  it('never pools the strict scope (an incompatible global sibling cannot island it)', async () => {
    // The strict scope is never pooled: a strict @framework/core must not be islanded by an
    // incompatible global sibling. mfe's common is 18, which the committed 17 rejects. The mocked
    // repository hands this record out for every scope, so pooling the strict scope would island core.
    const entry = entryWith(
      shared('@framework/core', { shareScope: 'strict' }),
      shared('@framework/common')
    );
    givenCommitted({
      '@framework/core': committed('@framework/core', { tag: '17.0.0', remotes: ['host', 'mfe'] }),
      '@framework/common': committed(
        '@framework/common',
        { tag: '17.0.0', remotes: ['host'] },
        { tag: '18.0.0', remotes: ['mfe'], action: 'scope' }
      ),
    });
    const actions: LoadActions = {
      '@framework/core': { action: 'share' },
      '@framework/common': { action: 'scope' },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'share' });
    expect(result.actions['@framework/common']).toEqual({ action: 'scope' });
  });

  it('coordinates each shareScope independently (no cross-scope pooling)', async () => {
    // Same pool name but different scopes (core in team-a, common in global): they must not coordinate.
    // In global, common is 18 against the committed 17 and scopes; core, alone in team-a, is a lone label
    // and passes through, where one cross-scope family would scope it too.
    const entry = entryWith(
      shared('@framework/core', { shareScope: 'team-a' }),
      shared('@framework/common')
    );
    const global = {
      '@framework/core': committed('@framework/core', { tag: '17.0.0', remotes: ['host'] }),
      '@framework/common': committed(
        '@framework/common',
        { tag: '17.0.0', remotes: ['host'] },
        { tag: '18.0.0', remotes: ['mfe'], action: 'scope' }
      ),
    };
    const teamA = {
      '@framework/core': committed('@framework/core', { tag: '17.0.0', remotes: ['mfe'] }),
    };
    labelStoredByNpmScope(global);
    labelStoredByNpmScope(teamA);
    adapters.sharedExternalsRepo.getFromScope = vi.fn(scope =>
      scope === 'team-a' ? teamA : global
    );
    const actions: LoadActions = {
      '@framework/core': { action: 'share' },
      '@framework/common': { action: 'scope' },
    };

    const result = await poolDynamicExternals({ entry, actions });

    expect(result.actions['@framework/core']).toEqual({ action: 'share' });
    expect(result.actions['@framework/common']).toEqual({ action: 'scope' });
  });

  // The delta decides in `actions`; these pin that the record agrees, because a plain reload rebuilds the
  // map from the record alone. Before this, the record kept `update-cache`'s verdicts and a reload served
  // the combination the delta had refused (e2e/pooling/lifecycle.e2e.spec.ts, "the dynamic island").
  describe('verdicts in the record', () => {
    const copies = (external: SharedExternal | undefined) =>
      (external?.versions ?? []).map(v => [
        `${v.tag}:${v.action}`,
        v.remotes.map(r => ({
          name: r.name,
          ...(r.poolCause && { poolCause: r.poolCause }),
          ...(r.servedBy && { servedBy: r.servedBy }),
        })),
      ]);

    it('moves an islanded remote out of the shared version into a scope version', async () => {
      const entry = entryWith(shared('@framework/core'), shared('@framework/common'));
      // The resolver scopes a copy only for a reason: here mfe ships common 18, whose range rejects the
      // shared 17. (A range rejecting its own tag would be no reason: a copy always accepts what it ships.)
      const common = committed(
        '@framework/common',
        { tag: '18.0.0', remotes: ['mfe'], action: 'scope' },
        { tag: '17.0.0', remotes: ['host'], action: 'share' }
      );
      // The init election's winner: the dynamic path never re-elects, so it must survive the write.
      givenCommitted({
        '@framework/core': {
          ...committed('@framework/core', { tag: '17.0.0', remotes: ['host', 'mfe'] }),
          poolWinner: 'host',
        },
        '@framework/common': { ...common, poolWinner: 'host' },
      });

      await poolDynamicExternals({
        entry,
        actions: {
          '@framework/core': { action: 'skip', covered: ['@framework/core'] },
          '@framework/common': { action: 'scope' },
        },
      });

      // Both members, the matching one included: the island is the whole family.
      expect(copies(writtenFor('@framework/core'))).toEqual([
        ['17.0.0:share', [{ name: 'host' }]],
        ['17.0.0:scope', [{ name: 'mfe', poolCause: 'incompatible' }]],
      ]);
      expect(copies(writtenFor('@framework/common'))).toEqual([
        ['18.0.0:scope', [{ name: 'mfe', poolCause: 'incompatible' }]],
        ['17.0.0:share', [{ name: 'host' }]],
      ]);
      for (const name of ['@framework/core', '@framework/common']) {
        expect(writtenFor(name)!.poolName).toBe('framework');
        expect(writtenFor(name)!.poolWinner).toBe('host');
      }
    });

    it('drops a servedBy the islanded copy still carries from an earlier verdict', async () => {
      // Defensive: unreachable through the flows, 'always' evicts first. mfe's stored core copy still names the
      // build it ran before; scoped now, it runs its own files, so a kept servedBy would point a reload at
      // another build's.
      const entry = entryWith(shared('@framework/core'), shared('@framework/common'));
      const core = committed('@framework/core', { tag: '17.0.0', remotes: ['host', 'mfe'] });
      core.versions[0]!.remotes[1]!.servedBy = 'host';
      givenCommitted({
        '@framework/core': core,
        '@framework/common': committed(
          '@framework/common',
          { tag: '18.0.0', remotes: ['mfe'], action: 'scope' },
          { tag: '17.0.0', remotes: ['host'], action: 'share' }
        ),
      });

      await poolDynamicExternals({
        entry,
        actions: {
          '@framework/core': { action: 'skip', covered: ['@framework/core'] },
          '@framework/common': { action: 'scope' },
        },
      });

      expect(copies(writtenFor('@framework/core'))).toEqual([
        ['17.0.0:share', [{ name: 'host' }]],
        ['17.0.0:scope', [{ name: 'mfe', poolCause: 'incompatible' }]],
      ]);
    });

    it("records a resolver scope for a missing entrypoint as 'uncovered', not a range rejection", async () => {
      // mfe's common@17.0.1 arrives scoped though its range takes the committed 17.0.0, whose surface lacks
      // its `/http` entrypoint. The family self-serves for coverage.
      const entry = entryWith(shared('@framework/core'), shared('@framework/common'));
      const common = committed('@framework/common', { tag: '17.0.0', remotes: ['host'] });
      common.versions.push({
        tag: '17.0.1',
        host: false,
        action: 'scope',
        remotes: [
          mockVersionRemote('mfe', '@framework/common', {
            requiredVersion: '^17.0.0',
            entries: {
              '@framework/common': 'common.js',
              '@framework/common/http': 'http.js',
            },
          }),
        ],
      });
      givenCommitted({
        '@framework/core': committed('@framework/core', {
          tag: '17.0.0',
          remotes: ['host', 'mfe'],
        }),
        '@framework/common': common,
      });

      await poolDynamicExternals({
        entry,
        actions: {
          '@framework/core': { action: 'skip', covered: ['@framework/core'] },
          '@framework/common': { action: 'scope' },
        },
      });

      expect(copies(writtenFor('@framework/core'))).toEqual([
        ['17.0.0:share', [{ name: 'host' }]],
        ['17.0.0:scope', [{ name: 'mfe', poolCause: 'uncovered' }]],
      ]);
    });

    it('records a range rejection as incompatible, and drops a share only it provided', async () => {
      givenCommitted({
        '@framework/forms': committed(
          '@framework/forms',
          { tag: '22.0.8', remotes: ['team/a', 'mfe'] },
          { tag: '21.2.18', remotes: ['team/legacy'] }
        ),
        '@framework/forms/signals': committed(
          '@framework/forms/signals',
          { tag: '21.2.18', remotes: ['team/legacy'] },
          { tag: '22.0.8', remotes: ['mfe'] }
        ),
        // `update-cache` made mfe the sole provider of a member nobody had shared yet.
        '@framework/animations': committed('@framework/animations', {
          tag: '22.0.8',
          remotes: ['mfe'],
        }),
      });
      const entry = entryWith(
        shared('@framework/forms'),
        shared('@framework/forms/signals'),
        shared('@framework/animations')
      );

      await poolDynamicExternals({
        entry,
        actions: {
          '@framework/forms': { action: 'skip', covered: ['@framework/forms'] },
          '@framework/forms/signals': { action: 'skip', covered: ['@framework/forms/signals'] },
          '@framework/animations': { action: 'share' },
        },
      });

      // mfe's ^22 rejects the committed signals@21.2.18: a range rejection, so `incompatible`.
      expect(copies(writtenFor('@framework/forms'))).toEqual([
        ['22.0.8:share', [{ name: 'team/a' }]],
        ['22.0.8:scope', [{ name: 'mfe', poolCause: 'incompatible' }]],
        ['21.2.18:skip', [{ name: 'team/legacy' }]],
      ]);
      expect(copies(writtenFor('@framework/forms/signals'))).toEqual([
        ['22.0.8:scope', [{ name: 'mfe', poolCause: 'incompatible' }]],
        ['21.2.18:share', [{ name: 'team/legacy' }]],
      ]);
      // The delta never published it globally, so the record must not either: it is scope-only now.
      expect(copies(writtenFor('@framework/animations'))).toEqual([
        ['22.0.8:scope', [{ name: 'mfe', poolCause: 'incompatible' }]],
      ]);
    });

    // Within-tag order is observable (round 1's record-order ties, determine's `versions[0]`). The verdict
    // write orders by tag alone: a `scope` row ahead of the `share` row at its tag stays ahead.
    it("keeps a tag's rows in the order the record had them", async () => {
      givenCommitted({
        '@framework/core': committed(
          '@framework/core',
          { tag: '17.0.0', remotes: ['solo'], action: 'scope' },
          { tag: '17.0.0', remotes: ['host', 'mfe'], action: 'share' }
        ),
        '@framework/common': committed(
          '@framework/common',
          { tag: '18.0.0', remotes: ['mfe'], action: 'scope' },
          { tag: '17.0.0', remotes: ['host'], action: 'share' }
        ),
      });

      await poolDynamicExternals({
        entry: entryWith(shared('@framework/core'), shared('@framework/common')),
        actions: {
          '@framework/core': { action: 'skip', covered: ['@framework/core'] },
          '@framework/common': { action: 'scope' },
        },
      });

      expect(copies(writtenFor('@framework/core'))).toEqual([
        ['17.0.0:scope', [{ name: 'solo' }, { name: 'mfe', poolCause: 'incompatible' }]],
        ['17.0.0:share', [{ name: 'host' }]],
      ]);
    });
  });

  /**
   * Flat and dense builds of one pool: a specifier can be an entry of one external and a package of its own
   * in another. On a global verdict the load runs the map's file for every specifier the map serves, which
   * `update-cache`'s per-external `covered` and `share` cannot see. `F` ships `@fw/core` and, flat, the
   * package `@fw/http/testing` at 17.0.0; mfe loads 17.1.1, which its `^17.0.0` takes, so F's build
   * witnesses the global verdict.
   */
  describe('a global verdict serves the load by specifier', () => {
    const file = (specifier: string) => `${specifier.slice(1).replace(/\//g, '_')}.js`;
    const copy = (remote: string, specifiers: string[], cached = false) =>
      mockVersionRemote(remote, specifiers[0], {
        requiredVersion: '^17.0.0',
        strictVersion: false,
        cached,
        entries: Object.fromEntries(specifiers.map(s => [s, file(s)])),
      });
    const row = (
      tag: string,
      action: SharedVersion['action'],
      ...remotes: ReturnType<typeof copy>[]
    ): SharedVersion => ({ tag, action, host: false, remotes });
    const external = (...versions: SharedVersion[]): SharedExternal => ({ dirty: false, versions });

    const copies = (name: string) =>
      (writtenFor(name)?.versions ?? []).map(v => [
        `${v.tag}:${v.action}`,
        v.remotes.map(r => ({
          name: r.name,
          cached: r.cached,
          ...(r.poolCause && { poolCause: r.poolCause }),
          ...(r.servedBy && { servedBy: r.servedBy }),
        })),
      ]);

    const scopeUrls = (...remotes: string[]) => {
      adapters.remoteInfoRepo.tryGet = vi.fn(name =>
        remotes.includes(name)
          ? Optional.of({ scopeUrl: `http://${name}/`, exposes: [] } as RemoteInfo)
          : Optional.empty<RemoteInfo>()
      );
    };

    // mfe's `@fw/http` ships only `@fw/http/testing` (plus `extra` when given), with a share row for its copy.
    // A real load never hands the gate this `share`: `update-cache` decides the package as a whole and already
    // skips it onto the map's `@fw/http/testing` (or scopes it when `extra` adds a root the map lacks). These
    // specs pin how the gate would treat it all the same.
    const givenHttp = (o: { tag?: string; extra?: string[]; skipOnly?: string } = {}) =>
      givenCommitted({
        '@fw/core': external(
          row('17.1.1', 'skip', copy('mfe', ['@fw/core'])),
          row('17.0.0', 'share', copy('F', ['@fw/core'], true))
        ),
        '@fw/http/testing': external(row('17.0.0', 'share', copy('F', ['@fw/http/testing'], true))),
        '@fw/http': external(
          row(
            o.tag ?? '17.1.1',
            'share',
            copy('mfe', [...(o.extra ?? []), '@fw/http/testing'], true)
          ),
          ...(o.skipOnly ? [row(o.skipOnly, 'skip', copy('D', ['@fw/http/testing']))] : [])
        ),
      });
    const load = (shareScope?: string) => ({
      entry: entryWith(shared('@fw/core', { shareScope }), shared('@fw/http', { shareScope })),
      actions: {
        '@fw/core': { action: 'skip', covered: ['@fw/core'] },
        '@fw/http': { action: 'share' },
      } as LoadActions,
    });

    it('turns a share the map serves into a skip', async () => {
      givenHttp();

      const { actions } = await poolDynamicExternals(load());

      expect(actions['@fw/http']).toEqual({ action: 'skip' });
      // The share row `update-cache` opened becomes the skip row: a copy that points at the map publishes
      // nothing, so the next page must not read it as a shared version.
      expect(copies('@fw/http')).toEqual([['17.1.1:skip', [{ name: 'mfe', cached: false }]]]);
    });

    it('points a share the map serves at the serving file in a named scope', async () => {
      givenHttp();
      scopeUrls('F');

      const { actions } = await poolDynamicExternals(load('team'));

      // A named scope has no `imports` to inherit from: the override is the only mapping it gets.
      expect(actions['@fw/http']).toEqual({
        action: 'skip',
        override: { '@fw/http/testing': 'http://F/fw_http_testing.js' },
      });
    });

    it('joins the skip row already at its tag rather than adding a second one', async () => {
      // D's `@fw/http` 17.1.1 is committed skip-only: it runs F's flat package through the map's claims.
      givenHttp({ skipOnly: '17.1.1' });

      await poolDynamicExternals(load());

      expect(copies('@fw/http')).toEqual([
        [
          '17.1.1:skip',
          [
            { name: 'D', cached: false },
            { name: 'mfe', cached: false },
          ],
        ],
      ]);
    });

    // mfe's `@fw/http` arrives scoped though no range rejects the shared version, which lacks its testing
    // entrypoint. The map serves that entrypoint from F's flat package, so the gate judges mfe
    // global, as init would, and the scope becomes a skip. X is a committed island at the same tag.
    it('turns a resolver scope the map serves into a skip, leaving the scope row to the others', async () => {
      givenCommitted({
        '@fw/core': external(
          row('17.1.1', 'skip', copy('mfe', ['@fw/core'])),
          row('17.0.0', 'share', copy('F', ['@fw/core'], true))
        ),
        '@fw/http/testing': external(row('17.0.0', 'share', copy('F', ['@fw/http/testing'], true))),
        '@fw/http': external(
          row(
            '17.1.1',
            'scope',
            copy('X', ['@fw/http/testing'], true),
            copy('mfe', ['@fw/http/testing'], true)
          )
        ),
      });

      const { actions } = await poolDynamicExternals({
        ...load(),
        actions: {
          '@fw/core': { action: 'skip', covered: ['@fw/core'] },
          '@fw/http': { action: 'scope' },
        },
      });

      expect(actions['@fw/http']).toEqual({ action: 'skip' });
      expect(copies('@fw/http')).toEqual([
        ['17.1.1:scope', [{ name: 'X', cached: true }]],
        ['17.1.1:skip', [{ name: 'mfe', cached: false }]],
      ]);
    });

    // A strict ^18 scoped mfe's `@fw/http` 18.0.0: the gate's own range check rejects the map's 17.0.0 too.
    it("keeps a resolver scope a range rejects self, as 'incompatible'", async () => {
      givenCommitted({
        '@fw/core': external(
          row('17.1.1', 'skip', copy('mfe', ['@fw/core'])),
          row('17.0.0', 'share', copy('F', ['@fw/core'], true))
        ),
        '@fw/http/testing': external(row('17.0.0', 'share', copy('F', ['@fw/http/testing'], true))),
        '@fw/http': external(
          row('18.0.0', 'scope', {
            ...copy('mfe', ['@fw/http/testing'], true),
            requiredVersion: '^18.0.0',
            strictVersion: true,
          })
        ),
      });

      const { actions } = await poolDynamicExternals({
        ...load(),
        actions: {
          '@fw/core': { action: 'skip', covered: ['@fw/core'] },
          '@fw/http': { action: 'scope' },
        },
      });

      expect(actions).toEqual({ '@fw/core': { action: 'scope' }, '@fw/http': { action: 'scope' } });
      expect(copies('@fw/http')).toEqual([
        ['18.0.0:scope', [{ name: 'mfe', cached: true, poolCause: 'incompatible' }]],
      ]);
    });

    it('scopes the family when the map serves a share only in part', async () => {
      // mfe ships `@fw/http` 17.0.0 with its root, which nobody serves, beside the testing entrypoint F serves
      // at the same 17.0.0. A cover from the map is whole or nothing, so mfe runs the fw family itself.
      givenCommitted({
        '@fw/core': external(
          row('17.0.0', 'share', copy('F', ['@fw/core'], true), copy('mfe', ['@fw/core']))
        ),
        '@fw/http/testing': external(row('17.0.0', 'share', copy('F', ['@fw/http/testing'], true))),
        '@fw/http': external(
          row('17.0.0', 'share', copy('mfe', ['@fw/http', '@fw/http/testing'], true))
        ),
      });

      const { actions } = await poolDynamicExternals(load());

      expect(actions).toEqual({ '@fw/core': { action: 'scope' }, '@fw/http': { action: 'scope' } });
      expect(copies('@fw/http')).toEqual([
        ['17.0.0:scope', [{ name: 'mfe', cached: true, poolCause: 'uncovered' }]],
      ]);
    });

    // The same load from a chunked build: mfe's own `@fw/http` root imports mfe's http internals, and F's
    // testing entrypoint F's. Running the root beside the map's testing file would run both, so the whole
    // family serves itself, as for any family the map can serve only in part.
    it('scopes the family when a chunked copy would run beside the map', async () => {
      givenCommitted({
        '@fw/core': external(
          row('17.0.0', 'share', copy('F', ['@fw/core'], true), copy('mfe', ['@fw/core']))
        ),
        '@fw/http/testing': external(row('17.0.0', 'share', copy('F', ['@fw/http/testing'], true))),
        '@fw/http': external(
          row('17.0.0', 'share', {
            ...copy('mfe', ['@fw/http', '@fw/http/testing'], true),
            chunks: { '@mfe-chunk/a': { file: 'chunk-a.js', initial: true } },
          })
        ),
      });
      const { actions } = await poolDynamicExternals(load());

      expect(actions).toEqual({ '@fw/core': { action: 'scope' }, '@fw/http': { action: 'scope' } });
      expect(verdictsWritten()).toEqual(['mfe@@fw/core: uncovered', 'mfe@@fw/http: uncovered']);
    });

    // mfe opens `@fw/http` alone, so no committed file binds its pool-mates: the map serves only the testing
    // entrypoint, from F's flat package. Sharing mfe's copy would restate that key from mfe's own build beside
    // F's, so mfe serves the package itself, from a chunked build as from a flat one.
    it('scopes a share the map serves only in part, with no pool-mate to bind it', async () => {
      for (const chunked of [false, true]) {
        vi.clearAllMocks();
        givenCommitted({
          '@fw/http/testing': external(
            row('17.0.0', 'share', copy('F', ['@fw/http/testing'], true))
          ),
          '@fw/http': external(
            row('17.0.0', 'share', {
              ...copy('mfe', ['@fw/http', '@fw/http/testing'], true),
              ...(chunked && { chunks: { '@mfe-chunk/a': { file: 'chunk-a.js', initial: true } } }),
            })
          ),
        });
        const { actions } = await poolDynamicExternals({
          entry: entryWith(shared('@fw/http')),
          actions: { '@fw/http': { action: 'share' } },
        });

        expect(actions).toEqual({ '@fw/http': { action: 'scope' } });
        expect(verdictsWritten()).toEqual(['mfe@@fw/http: uncovered']);
        expect(config.log.warn).toHaveBeenCalledWith(
          8,
          // Wording is pinned in island-warnings.contract.spec.ts alone.
          expect.stringContaining("gap '@fw/http'")
        );
      }
    });

    // A named scope under `strictImportMap` refuses a skip-only package with an entrypoint no shared version
    // serves on the next page, so the partial share would publish its own testing. But mfe takes F's core,
    // whose file resolves testing to F's: two files of one specifier, so mfe serves its whole family itself.
    it('scopes the family of a partly served share under strictImportMap', async () => {
      config.strict.strictImportMap = true;
      scopeUrls('F');
      givenCommitted({
        '@fw/core': external(
          row('17.0.0', 'share', copy('F', ['@fw/core'], true), copy('mfe', ['@fw/core']))
        ),
        '@fw/http/testing': external(row('17.0.0', 'share', copy('F', ['@fw/http/testing'], true))),
        '@fw/http': external(
          row('17.0.0', 'share', copy('mfe', ['@fw/http', '@fw/http/testing'], true))
        ),
      });

      const { actions } = await poolDynamicExternals(load('team'));

      expect(actions).toEqual({
        '@fw/core': { action: 'scope' },
        '@fw/http': { action: 'scope' },
      });
      expect(verdictsWritten()).toEqual(['mfe@@fw/core: uncovered', 'mfe@@fw/http: uncovered']);
      // F runs testing on the map; the line names the build whose file binds it all the same.
      expect(config.log.warn).toHaveBeenCalledOnce();
      expect(config.log.warn).toHaveBeenCalledWith(
        8,
        // Wording is pinned in island-warnings.contract.spec.ts alone.
        expect.stringContaining("committed build 'F'")
      );
    });

    describe('a skip whose entrypoint another package serves', () => {
      // G ships `@fw/core` 17.0.1 and, flat, `@fw/core/testing`. The shared version of `@fw/core` lacks
      // testing, so `update-cache` covered only the root, and mfe would self-fill testing from its 17.0.0.
      beforeEach(() =>
        givenCommitted({
          '@fw/core': external(
            row('17.0.1', 'share', copy('G', ['@fw/core'], true)),
            row('17.0.0', 'skip', copy('mfe', ['@fw/core', '@fw/core/testing']))
          ),
          '@fw/core/testing': external(
            row('17.0.1', 'share', copy('G', ['@fw/core/testing'], true))
          ),
        })
      );
      const loadCore = (shareScope?: string, override?: Record<string, string>) => ({
        entry: entryWith(shared('@fw/core', { shareScope })),
        actions: {
          '@fw/core': { action: 'skip', covered: ['@fw/core'], ...(override && { override }) },
        } as LoadActions,
      });

      it('covers it', async () => {
        const { actions } = await poolDynamicExternals(loadCore());

        expect(actions['@fw/core']).toEqual({
          action: 'skip',
        });
        // The copy keeps its place in the record: only the actions change.
        expect(verdictsWritten()).toEqual([]);
      });

      it('maps it beside the resolver override in a named scope', async () => {
        scopeUrls('G');

        const { actions } = await poolDynamicExternals(
          loadCore('team', { '@fw/core': 'http://G/fw_core.js' })
        );

        expect(actions['@fw/core']).toEqual({
          action: 'skip',
          override: {
            '@fw/core': 'http://G/fw_core.js',
            '@fw/core/testing': 'http://G/fw_core_testing.js',
          },
        });
      });

      it('serves its own family in a named scope when the serving build cannot be mapped', async () => {
        // mfe reaches the global verdict through G's witness, at a tag of its own: self-filling testing
        // from its 17.0.0 beside G's 17.0.1 core would tear it, so no member runs the map's files.
        scopeUrls();

        const { actions } = await poolDynamicExternals(
          loadCore('team', { '@fw/core': 'http://G/fw_core.js' })
        );

        expect(actions['@fw/core']).toEqual({ action: 'scope' });
        expect(verdictsWritten()).toEqual(['mfe@@fw/core: uncovered']);
        expect(config.log.warn).toHaveBeenCalledWith(
          8,
          // Wording is pinned in island-warnings.contract.spec.ts alone.
          expect.stringContaining("'G'")
        );
      });
    });
  });

  describe('pool names in the record', () => {
    const namesWritten = () =>
      Object.fromEntries(
        vi
          .mocked(adapters.sharedExternalsRepo.addOrUpdate)
          .mock.calls.map(([name, external]) => [name, external.poolName])
      );

    it('writes the committed pool name onto a member that has none', async () => {
      const entry = entryWith(shared('@framework/core'), shared('@framework/common'));
      givenCommitted({
        '@framework/core': committed('@framework/core', {
          tag: '17.0.0',
          remotes: ['host', 'mfe'],
        }),
        '@framework/common': committed('@framework/common', {
          tag: '17.0.0',
          remotes: ['host', 'mfe'],
        }),
      });
      const actions: LoadActions = {
        '@framework/core': {
          action: 'skip',
          covered: ['@framework/core'],
          override: { '@framework/core': 'http://host/core.js' },
        },
        '@framework/common': {
          action: 'skip',
          covered: ['@framework/common'],
          override: { '@framework/common': 'http://host/common.js' },
        },
      };

      const result = await poolDynamicExternals({ entry, actions });

      expect(namesWritten()).toEqual({
        '@framework/core': 'framework',
        '@framework/common': 'framework',
      });
      // Names only: the loaded remote's verdicts are untouched by the write.
      expect(result.actions['@framework/core']).toEqual({
        action: 'skip',
        override: { '@framework/core': 'http://host/core.js' },
      });
    });

    // Committed pools x = {p, q} and y = {r, s}. The loaded remote labels its copy of r `x`, which joins
    // both into one pool named `x` (three declarations against two). s is no member the load declares and
    // gets no verdict, yet its stored `y` must become `x`, the pool the record now computes.
    it('renames a committed member of a pool a load merged into another', async () => {
      const entry = entryWith(shared('r', { pool: 'x' }));
      const labelled = (name: string, pool: string) =>
        committed(name, { tag: '17.0.0', remotes: ['host'], pool });
      givenCommitted({
        p: { ...labelled('p', 'x'), poolName: 'x' },
        q: { ...labelled('q', 'x'), poolName: 'x' },
        r: {
          ...committed(
            'r',
            { tag: '17.0.0', remotes: ['host'], pool: 'y' },
            { tag: '17.0.0', remotes: ['mfe'], pool: 'x' }
          ),
          poolName: 'y',
        },
        s: { ...labelled('s', 'y'), poolName: 'y' },
      });

      await poolDynamicExternals({ entry, actions: { r: { action: 'skip', covered: ['r'] } } });

      expect(namesWritten()).toEqual({ r: 'x', s: 'x' });
    });

    describe('a member already carrying its name', () => {
      const entry = entryWith(shared('@framework/core'), shared('@framework/common'));
      let externals: Record<string, SharedExternal>;
      const actions = (): LoadActions => ({
        '@framework/core': { action: 'skip', covered: ['@framework/core'] },
        '@framework/common': { action: 'skip', covered: ['@framework/common'] },
      });

      beforeEach(() => {
        externals = {
          '@framework/core': {
            ...committed('@framework/core', { tag: '17.0.0', remotes: ['host', 'mfe'] }),
            poolName: 'framework',
          },
          '@framework/common': {
            ...committed('@framework/common', { tag: '17.0.0', remotes: ['host', 'mfe'] }),
            poolName: 'framework',
          },
        };
        givenCommitted(externals);
      });

      // The gate judged mfe against a map it could not change; the dirty mark lets the next init re-elect
      // the pool with mfe in it. The name and the versions stay as committed.
      it('is marked dirty, not renamed', async () => {
        await poolDynamicExternals({ entry, actions: actions() });

        expect(Object.fromEntries(writes().map(([name, external]) => [name, external]))).toEqual({
          '@framework/core': { ...externals['@framework/core'], dirty: true },
          '@framework/common': { ...externals['@framework/common'], dirty: true },
        });
      });

      // A strict re-election would refuse a pool the gate accepted, so a strict page keeps the gate's verdicts.
      it('is not written under strictExternalCompatibility', async () => {
        config.strict.strictExternalCompatibility = true;

        await poolDynamicExternals({ entry, actions: actions() });

        expect(adapters.sharedExternalsRepo.addOrUpdate).not.toHaveBeenCalled();
      });
    });

    it('leaves a stale pool name on an external in no pool any more to the next init', async () => {
      // `rxjs` is unlabelled and alone, yet the record still names a pool for it from an earlier portfolio.
      const entry = entryWith(shared('rxjs'));
      givenCommitted({
        rxjs: { ...committed('rxjs', { tag: '7.0.0', remotes: ['host', 'mfe'] }), poolName: 'old' },
      });

      await poolDynamicExternals({
        entry,
        actions: { rxjs: { action: 'skip', covered: ['rxjs'] } },
      });

      // An external in no pool keeps its stored name until the next dirty init strips it.
      expect(adapters.sharedExternalsRepo.addOrUpdate).not.toHaveBeenCalled();
    });
  });
});

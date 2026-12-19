import type { DrivingContract } from '../driving-ports/driving.contract';
import type { ConfigContract } from 'lib/core/2.app/config';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { mockVersionRemote, newestFirst } from 'lib/testing/domain/externals/version.mock';
import type { SharedVersion } from 'lib/core/1.domain';
import { createCacheStore } from 'lib/core/3.adapters/storage/cache.store';
import { createVersionCheck } from 'lib/core/3.adapters/checks/version.check';
import { globalThisStorageEntry } from 'lib/core/4.config/storage/global-this.storage';
import { createDetermineSharedExternals } from './determine-shared-externals';
import { createGenerateImportMap } from './generate-import-map';
import { Optional } from 'lib/utils/optional';
import type { RemoteInfo } from 'lib/core/1.domain';
import { createProcessRemoteEntries } from './process-remote-entries';
import { mockRemoteEntry_MFE2 } from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockSharedInfo } from 'lib/testing/domain/remote-entry/shared-info.mock';

/**
 * Verdict granularity: `applyWinner` marks the copies that objected, not the rows they sit in. The whole
 * portfolio effect is in `pooling/pooling.regression.spec.ts` (per-copy verdicts); this file is the
 * mechanics — what splits, what does not, and what the resulting record looks like.
 */
describe('determine: splitting a version on election', () => {
  let config: ConfigContract;
  let adapters: DrivingContract;

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();
    adapters.versionCheck = createVersionCheck();
    ({ cache: adapters.cache, sharedExternalsRepo: adapters.sharedExternalsRepo } =
      createCacheStore({
        storage: globalThisStorageEntry('nf-split-on-election'),
        clearStorage: true,
      }));
  });

  const version = (
    tag: string,
    remotes: {
      remote: string;
      req: string;
      strict?: boolean;
      cached?: boolean;
      entries?: Record<string, string>;
      servedBy?: string;
    }[],
    o: { host?: boolean } = {}
  ): SharedVersion => ({
    tag,
    host: o.host ?? false,
    action: 'skip',
    remotes: remotes.map(r =>
      mockVersionRemote(r.remote, 'dep-a', {
        requiredVersion: r.req,
        strictVersion: r.strict ?? true,
        cached: r.cached ?? false,
        ...(r.entries ? { entries: r.entries } : {}),
        ...(r.servedBy ? { servedBy: r.servedBy } : {}),
      })
    ),
  });

  const seed = (versions: SharedVersion[]) =>
    adapters.sharedExternalsRepo.addOrUpdate(
      'dep-a',
      { dirty: true, versions: newestFirst(versions, adapters.versionCheck.compare) },
      undefined
    );

  const rows = () =>
    adapters.sharedExternalsRepo
      .getFromScope(undefined)
      ['dep-a']!.versions.map(
        v => `${v.tag}:${v.action}:[${v.remotes.map(r => r.name).join(',')}]`
      );

  // The majority row is deliberately larger than the row that loses in every fixture below: the cost
  // model prices a scoped row at its uncached copies, so a mixed row only loses the election when the
  // winner's row has more copies than it does.
  const majority = (tag: string, count: number) =>
    version(
      tag,
      Array.from({ length: count }, (_, i) => ({ remote: `team/maj${i + 1}`, req: `^${tag}` }))
    );

  const majorityRow = (tag: string, count: number) =>
    `${tag}:share:[${Array.from({ length: count }, (_, i) => `team/maj${i + 1}`).join(',')}]`;

  it('leaves a row whole when every copy in it objects', async () => {
    seed([
      majority('2.2.0', 4),
      version('2.1.0', [
        { remote: 'team/mfe-c', req: '~2.1.0' },
        { remote: 'team/mfe-d', req: '~2.1.0' },
      ]),
    ]);

    await createDetermineSharedExternals(config, adapters)();

    // No empty `skip` row beside it.
    expect(rows()).toEqual([majorityRow('2.2.0', 4), '2.1.0:scope:[team/mfe-c,team/mfe-d]']);
  });

  it('splits three ways: acceptors and non-strict objectors dedup, strict objectors scope', async () => {
    seed([
      majority('2.2.0', 4),
      version('2.1.0', [
        { remote: 'team/mfe-a', req: '^2.1.0' }, // accepts 2.2.0
        { remote: 'team/mfe-c', req: '~2.1.0' }, // rejects, strict
        { remote: 'team/mfe-d', req: '~2.1.0', strict: false }, // rejects, but takes what is shared
      ]),
    ]);

    await createDetermineSharedExternals(config, adapters)();

    expect(rows()).toEqual([
      majorityRow('2.2.0', 4),
      '2.1.0:skip:[team/mfe-a,team/mfe-d]',
      '2.1.0:scope:[team/mfe-c]',
    ]);
  });

  it('never splits the winner, even where a copy of it rejects its own tag', async () => {
    // `latestSharedExternal` elects the newest row regardless of cost, so the winner is settled without
    // the fixture having to out-price anything.
    config.profile.latestSharedExternal = true;
    seed([
      version('22.1.0', [
        { remote: 'team/mfe1', req: '~22.0.0' }, // >=22.0.0 <22.1.0 — excludes the tag it ships
        { remote: 'team/mfe2', req: '^22.0.0' },
      ]),
      version('21.0.0', [{ remote: 'team/mfe3', req: '^21.0.0' }]),
    ]);

    await createDetermineSharedExternals(config, adapters)();

    // mfe1 stays in the shared row. A copy of the winner is never asked to accept the winner, so per-copy
    // verdicts must not start scoping copies that dedup today.
    expect(rows()).toEqual(['22.1.0:share:[team/mfe1,team/mfe2]', '21.0.0:scope:[team/mfe3]']);
  });

  it('never splits a host row', async () => {
    seed([
      version(
        '22.1.0',
        [
          { remote: 'team/host', req: '~22.0.0' },
          { remote: 'team/mfe2', req: '^22.0.0' },
        ],
        { host: true }
      ),
      version('21.0.0', [{ remote: 'team/mfe3', req: '^21.0.0' }]),
    ]);

    await createDetermineSharedExternals(config, adapters)();

    // Host precedence makes the host row the winner, so the winner exemption covers it — which is what
    // keeps a host copy out of a `scope` row, where `memberRecord` would drop its `host` bit.
    expect(rows()).toEqual(['22.1.0:share:[team/host,team/mfe2]', '21.0.0:scope:[team/mfe3]']);
  });

  it('inserts the scope row beside its source, keeping the record newest-first', async () => {
    seed([
      majority('22.3.0', 3),
      version('22.2.0', [
        { remote: 'team/mfe-a', req: '^22.0.0' },
        { remote: 'team/mfe-c', req: '~22.2.0' },
      ]),
      version('22.1.0', [{ remote: 'team/mfe-x', req: '^22.0.0' }]),
    ]);

    await createDetermineSharedExternals(config, adapters)();

    // Appending the split row instead would put 22.2.0 after 22.1.0.
    expect(rows()).toEqual([
      majorityRow('22.3.0', 3),
      '22.2.0:skip:[team/mfe-a]',
      '22.2.0:scope:[team/mfe-c]',
      '22.1.0:skip:[team/mfe-x]',
    ]);

    const tags = adapters.sharedExternalsRepo
      .getFromScope(undefined)
      ['dep-a']!.versions.map(v => v.tag);
    tags.forEach((tag, i) => {
      if (i > 0) expect(adapters.versionCheck.compare(tags[i - 1]!, tag)).toBeGreaterThanOrEqual(0);
    });
  });

  it('still refuses the portfolio under strictExternalCompatibility', async () => {
    config.strict.strictExternalCompatibility = true;
    seed([
      majority('2.2.0', 4),
      version('2.1.0', [
        { remote: 'team/mfe-a', req: '^2.1.0' },
        { remote: 'team/mfe-c', req: '~2.1.0' },
      ]),
    ]);

    // The strict check is asked of the row, above the split: one objecting copy still fails the portfolio.
    await expect(createDetermineSharedExternals(config, adapters)()).rejects.toThrow();
  });

  // Pooling runs first and leaves nothing dirty with pool results (plan.spec.ts, the portfolio harness), so
  // determine never reads a `servedBy`. Should a stale one reach it anyway, pricing still honours it: such a
  // copy publishes no files of its own, so it is never the basis a candidate is priced on. Both candidates
  // here then leave one entrypoint uncovered (2.2.0 lacks mfe-a's dep-a/extra; 2.1.0 has no basis, so
  // mfe-b's dep-a), downloads are equal (all non-strict), and the tie goes to the newer version. Read
  // without `servedBy`, 2.1.0 would cover both and win.
  it('never prices a version on a copy carrying a stale servedBy', async () => {
    seed([
      version('2.2.0', [
        { remote: 'team/mfe-b', req: '^2.1.0', strict: false, entries: { 'dep-a': 'a.js' } },
      ]),
      version('2.1.0', [
        {
          remote: 'team/mfe-a',
          req: '^2.1.0',
          strict: false,
          servedBy: 'team/mfe9',
          entries: { 'dep-a': 'a.js', 'dep-a/extra': 'x.js' },
        },
      ]),
    ]);

    await createDetermineSharedExternals(config, adapters)();

    expect(rows()).toEqual(['2.2.0:share:[team/mfe-b]', '2.1.0:skip:[team/mfe-a]']);
  });

  // The objective has to price a rejected row at the copies that really self-serve. Charging it for every
  // copy — which is what a whole-row verdict cost — both overstates candidates and makes the price depend
  // on whether the record was already split, i.e. on assembly order.
  describe('pricing the election', () => {
    // 2.3.0 costs one download (b1 alone keeps its build), 2.1.0 costs two (a1 and a2 both do). Charging
    // 2.1.0's whole row instead made 2.3.0 look like four and elected 2.1.0 — three downloads for a
    // portfolio that resolves in two.
    const flipPortfolio = () => [
      version('2.3.0', [
        { remote: 'team/a1', req: '~2.3.0' },
        { remote: 'team/a2', req: '~2.3.0' },
      ]),
      version('2.1.0', [
        { remote: 'team/b1', req: '~2.1.0' },
        { remote: 'team/b2', req: '^2.1.0' },
        { remote: 'team/b3', req: '^2.1.0' },
        { remote: 'team/b4', req: '^2.1.0' },
      ]),
    ];

    it('elects the candidate whose objectors are fewest, not whose rows are smallest', async () => {
      seed(flipPortfolio());

      await createDetermineSharedExternals(config, adapters)();

      // One shared build plus b1's own: two downloads, where electing 2.1.0 needs three.
      expect(rows()).toEqual([
        '2.3.0:share:[team/a1,team/a2]',
        '2.1.0:skip:[team/b2,team/b3,team/b4]',
        '2.1.0:scope:[team/b1]',
      ]);
    });

    it('charges nothing for an objector that is already downloaded', async () => {
      seed([
        version('2.3.0', [{ remote: 'team/a1', req: '~2.3.0' }]),
        version('2.1.0', [
          { remote: 'team/b1', req: '~2.1.0', cached: true },
          { remote: 'team/b2', req: '^2.1.0' },
        ]),
      ]);

      await createDetermineSharedExternals(config, adapters)();

      // b1 still scopes — `cached` changes the price, never the verdict.
      expect(rows()).toEqual([
        '2.3.0:share:[team/a1]',
        '2.1.0:skip:[team/b2]',
        '2.1.0:scope:[team/b1]',
      ]);
    });

    it('charges nothing for a non-strict objector, which takes what is shared', async () => {
      seed([
        version('2.3.0', [{ remote: 'team/a1', req: '~2.3.0' }]),
        version('2.1.0', [
          { remote: 'team/b1', req: '~2.1.0', strict: false },
          { remote: 'team/b2', req: '~2.1.0', strict: false },
        ]),
      ]);

      await createDetermineSharedExternals(config, adapters)();

      expect(rows()).toEqual(['2.3.0:share:[team/a1]', '2.1.0:skip:[team/b1,team/b2]']);
    });

    // The serving build is decided after the election and may be any copy of the elected tag, so a candidate is
    // priced on the union of its copies. 2.1.0's copies (b1's dep-a/y, b2's dep-a/x) cover a1 fully, while
    // electing 2.2.0 leaves b1's dep-a/y uncovered. Equal downloads (all non-strict), fewer tears: 2.1.0 wins,
    // a tag every range accepts. Priced on its basis copy b1 alone (cached outranks coverage) the two would tie
    // and the newer version would win.
    it("prices a candidate on every copy's entrypoints, not its basis copy's alone", async () => {
      seed([
        version('2.2.0', [
          {
            remote: 'team/a1',
            req: '^2.1.0',
            strict: false,
            entries: { 'dep-a': 'a.js', 'dep-a/x': 'x.js' },
          },
        ]),
        version('2.1.0', [
          {
            remote: 'team/b1',
            req: '^2.1.0',
            strict: false,
            cached: true,
            entries: { 'dep-a': 'a.js', 'dep-a/y': 'y.js' },
          },
          {
            remote: 'team/b2',
            req: '^2.1.0',
            strict: false,
            entries: { 'dep-a': 'a.js', 'dep-a/x': 'x.js' },
          },
        ]),
      ]);

      await createDetermineSharedExternals(config, adapters)();

      expect(rows()).toEqual(['2.2.0:skip:[team/a1]', '2.1.0:share:[team/b1,team/b2]']);
    });

    // Priced on its basis copy a1 alone, 17.1.1 left c1's dep-a/y uncovered, while 17.0.0, which the 17.1.1
    // copies reject, counted none of them: 17.0.0 won and b1 ran a tag its `^17.1.1` rejects. b1 ships
    // dep-a/y at 17.1.1, so 17.1.1 covers c1, ties on tears and wins as the newer version.
    it('never shares a tag the newer copies reject for a tear another copy of the newer tag covers', async () => {
      seed([
        version('17.1.1', [
          {
            remote: 'a1',
            req: '^17.1.1',
            strict: false,
            entries: { 'dep-a': 'a.js', 'dep-a/x': 'x.js' },
          },
          {
            remote: 'b1',
            req: '^17.1.1',
            strict: false,
            entries: { 'dep-a': 'a.js', 'dep-a/y': 'y.js' },
          },
        ]),
        version('17.0.0', [
          { remote: 'c1', req: '^17.0.0', entries: { 'dep-a': 'a.js', 'dep-a/y': 'y.js' } },
        ]),
      ]);

      await createDetermineSharedExternals(config, adapters)();

      expect(rows()).toEqual(['17.1.1:share:[a1,b1]', '17.0.0:skip:[c1]']);
    });

    // r0 ships a strict 1.0.0 (`~1.0.0`) that r1's `^1.0.0` accepts: a cold init shares r0's 1.0.0, since electing
    // 1.1.0 would cost r0's own download. Re-marked dirty on a warm init (a dropped or overridden sibling does
    // that), every copy is cached and costs nothing, so both tags tie; the newer one used to win, scoping r0, or
    // throwing under strictExternalCompatibility where the cold init passed.
    describe('a warm re-election', () => {
      const warmRecord = (r1Entries: Record<string, string> = { 'dep-a': 'a.js' }) => {
        const shared = version('1.0.0', [
          { remote: 'r0', req: '~1.0.0', cached: true, entries: { 'dep-a': 'a.js' } },
        ]);
        shared.action = 'share';
        return [
          version('1.1.0', [
            { remote: 'r1', req: '^1.0.0', strict: false, cached: true, entries: r1Entries },
          ]),
          shared,
        ];
      };

      it('keeps the version a cold init shared', async () => {
        seed(warmRecord());

        await createDetermineSharedExternals(config, adapters)();

        expect(rows()).toEqual(['1.1.0:skip:[r1]', '1.0.0:share:[r0]']);
      });

      it('does not throw under strictExternalCompatibility', async () => {
        config.strict.strictExternalCompatibility = true;
        seed(warmRecord());

        await createDetermineSharedExternals(config, adapters)();

        expect(rows()).toEqual(['1.1.0:skip:[r1]', '1.0.0:share:[r0]']);
      });

      // r1 also ships dep-a/sub, which 1.0.0 lacks, so coverage favours 1.1.0. A cold init never got that far
      // (1.1.0 costs r0's download), so the version already shared has to win the warm tie before coverage is
      // asked, or r0 is scoped and strictExternalCompatibility throws.
      it('keeps the version already shared before coverage breaks the tie', async () => {
        config.strict.strictExternalCompatibility = true;
        seed(warmRecord({ 'dep-a': 'a.js', 'dep-a/sub': 'sub.js' }));

        await createDetermineSharedExternals(config, adapters)();

        expect(rows()).toEqual(['1.1.0:skip:[r1]', '1.0.0:share:[r0]']);
      });

      // Least downloads: r1 is added on a warm page with a newer non-strict version. Both tags cost no download,
      // and keeping the cached 7.0.0 saves the new one, so the page keeps 7.0.0 and r1 runs below its range, as
      // native federation allows a non-strict copy. A cold init, where nothing is cached and
      // the tie goes to the newest, shares 7.1.0: the newer version is adopted on a cold init.
      it('keeps the version already shared when an added remote ships a newer non-strict one', async () => {
        const shared = version('7.0.0', [
          { remote: 'r0', req: '^7.0.0', strict: false, cached: true },
        ]);
        shared.action = 'share';
        seed([version('7.1.0', [{ remote: 'r1', req: '^7.1.0', strict: false }]), shared]);

        await createDetermineSharedExternals(config, adapters)();

        expect(rows()).toEqual(['7.1.0:skip:[r1]', '7.0.0:share:[r0]']);

        seed([
          version('7.1.0', [{ remote: 'r1', req: '^7.1.0', strict: false }]),
          version('7.0.0', [{ remote: 'r0', req: '^7.0.0', strict: false }]),
        ]);
        await createDetermineSharedExternals(config, adapters)();

        expect(rows()).toEqual(['7.1.0:share:[r1]', '7.0.0:skip:[r0]']);
      });

      // The shared 1.1.0 leads the tie, and the skipped 1.0.0 would tear fewer entrypoints (r0's dep-a/sub, which
      // 1.1.0 lacks): once the version already shared leads, no later tie on tears takes it over.
      it('keeps the version already shared when it leads a tie against fewer tears', async () => {
        const shared = version('1.1.0', [
          {
            remote: 'r1',
            req: '^1.0.0',
            strict: false,
            cached: true,
            entries: { 'dep-a': 'a.js' },
          },
        ]);
        shared.action = 'share';
        seed([
          shared,
          version('1.0.0', [
            {
              remote: 'r0',
              req: '^1.0.0',
              strict: false,
              cached: true,
              entries: { 'dep-a': 'a.js', 'dep-a/sub': 'sub.js' },
            },
          ]),
        ]);

        await createDetermineSharedExternals(config, adapters)();

        expect(rows()).toEqual(['1.1.0:share:[r1]', '1.0.0:skip:[r0]']);
      });
    });
  });

  it("keeps the winner's share row when it is the second row at its tag", async () => {
    // [share T, skip T] at one tag is what a dissolved pool leaves behind: the subpool row `memberRecord`
    // wrote beside the share row stays once `withoutPoolResults` strips its copies' servedBy. team/c's row
    // exposes more entrypoints, so the tear tie-break (same tag, same cost) elects it. Merging the tag's
    // rows must fold team/a into the winner, not the winner into team/a's row — or no row is `share`.
    const share = version('2.0.0', [
      { remote: 'team/a', req: '^2.0.0', entries: { 'dep-a': 'a.js' } },
    ]);
    share.action = 'share';
    const skip = version('2.0.0', [
      { remote: 'team/c', req: '^2.0.0', entries: { 'dep-a': 'a.js', 'dep-a/extra': 'extra.js' } },
    ]);
    seed([share, skip]);

    await createDetermineSharedExternals(config, adapters)();

    // The winner's copy first: `remotes[0]` is the build that serves the tag.
    expect(rows()).toEqual(['2.0.0:share:[team/c,team/a]']);

    // So the map serves dep-a globally, every entrypoint from team/c's build.
    adapters.remoteInfoRepo.getAll = vi.fn(() => ({}));
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));
    adapters.remoteInfoRepo.tryGet = vi.fn(remote =>
      Optional.of({
        scopeUrl: `http://${remote.slice('team/'.length)}/`,
        exposes: [],
      } as RemoteInfo)
    );
    const importMap = await createGenerateImportMap(config, adapters)();
    expect(importMap.imports).toEqual({
      'dep-a': 'http://c/a.js',
      'dep-a/extra': 'http://c/extra.js',
    });
  });

  it('routes a joiner at a split tag into the deduping row, then re-splits it', async () => {
    // `findVersionForTag` prefers the non-`scope` row, so a joiner at a tag that now has two lands in the
    // one that dedups whatever its own range says. That is only correct because joining dirties the
    // external: the re-election that follows is what puts it where it belongs.
    seed([
      majority('2.2.0', 4),
      version('2.1.0', [
        { remote: 'team/mfe-a', req: '^2.1.0' },
        { remote: 'team/mfe-c', req: '~2.1.0' },
      ]),
    ]);
    await createDetermineSharedExternals(config, adapters)();

    await createProcessRemoteEntries(
      config,
      adapters
    )([
      mockRemoteEntry_MFE2({
        shared: [
          mockSharedInfo('dep-a', {
            singleton: true,
            version: '2.1.0',
            requiredVersion: '~2.1.0', // rejects the 2.2.0 winner, like mfe-c
            strictVersion: true,
          }),
        ],
      }),
    ]);

    // Landed in the `skip` row beside a copy whose range accepts the winner, which on its own would have
    // it dedup onto a tag it rejects.
    expect(rows()).toEqual([
      majorityRow('2.2.0', 4),
      '2.1.0:skip:[team/mfe-a,team/mfe2]',
      '2.1.0:scope:[team/mfe-c]',
    ]);

    await createDetermineSharedExternals(config, adapters)();

    // Re-split, and merged with the scope row that was already there rather than left as a second one at
    // the same tag: `findVersionForTag` and `memberRecord` both read a tag as at most one row per action.
    // Within a scope row the order is immaterial — every copy self-serves, so `remotes[0]` is not a basis.
    expect(rows()).toEqual([
      majorityRow('2.2.0', 4),
      '2.1.0:skip:[team/mfe-a]',
      '2.1.0:scope:[team/mfe2,team/mfe-c]',
    ]);
  });

  it('re-elects a record it has already split to the same thing', async () => {
    // Nothing merges the halves back, so a later init elects from a record holding two rows at one tag
    // where the first init saw one. Cold and warm therefore have to agree — both on the winner and on the
    // price behind it, which is why the objective counts copies rather than rows.
    seed([
      majority('22.3.0', 3),
      version('22.2.0', [
        { remote: 'team/mfe-a', req: '^22.0.0' },
        { remote: 'team/mfe-c', req: '~22.2.0' },
      ]),
    ]);

    await createDetermineSharedExternals(config, adapters)();
    const cold = rows();
    expect(cold).toEqual([
      majorityRow('22.3.0', 3),
      '22.2.0:skip:[team/mfe-a]',
      '22.2.0:scope:[team/mfe-c]',
    ]);

    // Exactly what the cold run persisted, handed back as a warm init reads it.
    const warm = structuredClone(adapters.sharedExternalsRepo.getFromScope(undefined)['dep-a']!);
    warm.dirty = true;
    adapters.sharedExternalsRepo.addOrUpdate('dep-a', warm, undefined);

    await createDetermineSharedExternals(config, adapters)();

    expect(rows()).toEqual(cold);
  });
});

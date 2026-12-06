import type {
  SharedExternal,
  SharedVersion,
  SharedVersionMeta,
  shareScope,
} from 'lib/core/1.domain';
import { mockVersionRemote } from 'lib/testing/domain/externals/version.mock';
import { createAcceptsTag } from 'lib/core/1.domain/externals/compatibility';
import { createVersionCheck } from 'lib/core/3.adapters/checks/version.check';
import { elect } from './election';
import type { PoolMember } from './membership';
import { memberRecord, movedRecord, renamedRecords } from './records';
import { npmPackageOf, SpecifierTags } from 'lib/core/1.domain/externals/specifier';

/**
 * The records the init step writes are computed here, before any write, and nothing here may change what it
 * reads. Which rows they hold is the step's spec (`pool-shared-externals.spec.ts`).
 */
const { compare, isCompatible } = createVersionCheck();

// A pool already elected once: copies carry the verdicts of last time, which a new record must not keep and
// the read must not strip from the stored one.
const pool = (): PoolMember[] =>
  ['@x/core', '@x/common'].map(name => ({
    name,
    external: {
      dirty: true,
      poolName: 'x',
      poolWinner: 'team/a',
      versions: [
        {
          tag: '17.0.0',
          host: true,
          action: 'share',
          remotes: [
            mockVersionRemote('team/h', name, { requiredVersion: '^17.0.0' }),
            mockVersionRemote('team/a', name, { requiredVersion: '^17.0.0' }),
          ],
        },
        {
          tag: '16.0.0',
          host: false,
          action: 'scope',
          remotes: [
            mockVersionRemote('team/b', name, {
              requiredVersion: '~16.0.0',
              poolCause: 'incompatible',
            }),
            mockVersionRemote('team/c', name, { requiredVersion: '~16.0.0', servedBy: 'team/b' }),
          ],
        },
      ] satisfies SharedVersion[],
    },
  }));

describe('memberRecord', () => {
  it('memberRecord reads an elected pool without changing it', () => {
    const members = pool();
    const before = structuredClone(members);
    const election = elect({
      members,
      packageOf: npmPackageOf,
      acceptsTag: createAcceptsTag(isCompatible, compare),
      compare,
      latestFirst: false,
    });
    const placed = { ...election, poolName: 'x' };

    const records = members.map(m => memberRecord(m, placed, compare));

    expect(members).toStrictEqual(before);
    // b and c run one build at 16.0.0: a subpool, so the record is new and not a copy of the stored one.
    expect(records[0]!.versions.map(v => `${v.tag}:${v.action}`)).toEqual([
      '17.0.0:share',
      '16.0.0:skip',
    ]);
  });

  // A dynamic load stores its moved copy `cached`; the gate reads that flag as "on the global map", but the
  // map after a re-election is rebuilt from scratch, and generate-import-map re-marks what it publishes.
  it('writes every copy uncached, whatever the stored flag', () => {
    const members = pool();
    for (const { external } of members)
      for (const version of external.versions)
        for (const meta of version.remotes) (meta as SharedVersionMeta).cached = true;
    const election = elect({
      members,
      packageOf: npmPackageOf,
      acceptsTag: createAcceptsTag(isCompatible, compare),
      compare,
      latestFirst: false,
    });
    const placed = { ...election, poolName: 'x' };

    const flags = members.flatMap(m =>
      memberRecord(m, placed, compare).versions.flatMap(v => v.remotes.map(r => r.cached))
    );

    expect(flags).toEqual(Array(8).fill(false));
  });
});

describe('memberRecord of a package whose copies ship different entrypoints', () => {
  // The host r2 ships the root at 17.2.0 and sub at 17.2.1; r7's dense copy of the root, listed first, ships
  // only sub.
  const remote = (name: string, entries: string[]) => ({
    ...mockVersionRemote(name, '@y/pkg', { requiredVersion: '*' }),
    entries: Object.fromEntries(entries.map(e => [e, `${e.slice(1).replace(/\//g, '_')}.js`])),
  });
  const row = (
    tag: string,
    host: boolean,
    ...remotes: SharedVersion['remotes']
  ): SharedVersion => ({
    tag,
    host,
    action: 'share',
    remotes,
  });
  const members = (): PoolMember[] => [
    {
      name: '@y/pkg',
      external: {
        dirty: true,
        poolName: 'y',
        versions: [
          row('18.0.1', false, remote('r7', ['@y/pkg/sub'])),
          row('17.2.0', true, remote('r2', ['@y/pkg'])),
        ],
      },
    },
    {
      name: '@y/pkg/sub',
      external: {
        dirty: true,
        poolName: 'y',
        versions: [row('17.2.1', true, remote('r2', ['@y/pkg/sub']))],
      },
    },
  ];

  it("shares the copy at its own specifier's global tag, not at a secondary's", () => {
    const pool = members();
    const election = elect({
      members: pool,
      packageOf: npmPackageOf,
      acceptsTag: createAcceptsTag(isCompatible, compare),
      compare,
      latestFirst: false,
    });

    const record = memberRecord(pool[0]!, { ...election, poolName: 'y' }, compare);

    expect(record.versions.find(v => v.action === 'share')?.tag).toBe('17.2.0');
  });
});

describe('memberRecord of a winner split across bundles', () => {
  // The winner ships `@x/core` at one tag in two records (#133), stored with another global copy between them.
  // The import map publishes the first copy listing a specifier, so both of the winner's records must lead, or
  // `other` serves the root while the winner serves only its locale.
  it('puts every record of the winner in front of the row, in stored order', () => {
    const member: PoolMember = {
      name: '@x/core',
      external: {
        dirty: true,
        versions: [
          {
            tag: '22.0.0',
            host: false,
            action: 'share',
            remotes: [
              mockVersionRemote('other', '@x/core', { entries: { '@x/core': 'o.js' } }),
              mockVersionRemote('w', '@x/core', { entries: { '@x/core': 'c.js' } }),
              mockVersionRemote('w', '@x/core', { entries: { '@x/core/l': 'l.js' } }),
            ],
          },
        ],
      },
    };
    const placed = {
      poolName: 'x',
      winner: 'w',
      winnerIsHost: false,
      globalTags: new SpecifierTags(npmPackageOf, [['@x/core', '22.0.0']]),
      placements: new Map([
        ['w', { kind: 'global' as const }],
        ['other', { kind: 'global' as const }],
      ]),
      misses: new Map(),
    };

    const record = memberRecord(member, placed, compare);

    expect(
      record.versions.map(v => ({
        at: `${v.tag}:${v.action}`,
        remotes: v.remotes.map(r => `${r.name}:${Object.keys(r.entries).join(',')}`),
      }))
    ).toEqual([{ at: '22.0.0:share', remotes: ['w:@x/core', 'w:@x/core/l', 'other:@x/core'] }]);
  });
});

describe('renamedRecords', () => {
  const pooled = (poolName?: string): SharedExternal => ({
    dirty: false,
    ...(poolName === undefined ? {} : { poolName }),
    poolWinner: 'team/a',
    versions: [
      {
        tag: '17.0.0',
        host: false,
        action: 'skip',
        remotes: [mockVersionRemote('team/b', '@framework/core', { servedBy: 'team/c' })],
      },
    ],
  });
  const pool = (scope: shareScope, ...names: string[]) =>
    names.map(name => ({ name, external: scope[name]! }));

  // A dynamic load writes the pools it judged; one it merged renames committed members it never rewrote.
  it('names a member that stored no pool yet, and skips one already named right', () => {
    const scope: shareScope = { core: pooled('framework'), common: pooled() };

    expect(renamedRecords(scope, new Map([['framework', pool(scope, 'core', 'common')]]))).toEqual([
      ['common', { ...pooled(), poolName: 'framework' }],
    ]);
  });

  it('renames a member stored under another name, and nothing in no pool', () => {
    const scope: shareScope = { '@framework/core': pooled('old'), stale: pooled('gone') };

    expect(renamedRecords(scope, new Map([['angular', pool(scope, '@framework/core')]]))).toEqual([
      ['@framework/core', { ...pooled('old'), poolName: 'angular' }],
    ]);
  });

  it('reads the stored name from the scope, not from the member it was handed', () => {
    // The dynamic path passes the committed records merged with what it just wrote.
    const before = pooled('old');
    const scope: shareScope = { a: pooled('p') };

    expect(renamedRecords(scope, new Map([['p', [{ name: 'a', external: before }]]]))).toEqual([]);
  });

  it('keeps poolWinner and servedBy on a rename: the pool was not re-elected', () => {
    const record = pooled('framework');
    const scope: shareScope = { '@framework/core': record };

    expect(renamedRecords(scope, new Map([['angular', pool(scope, '@framework/core')]]))).toEqual([
      ['@framework/core', { ...pooled('framework'), poolName: 'angular' }],
    ]);
    expect(record).toEqual(pooled('framework'));
  });
});

// The host h ships core alone; r ships core and interop at h's tag as flat externals of their own, so each
// is a member of its own. Round 1 borrows nothing, so r leaves for its family: interop is uncovered, and its
// core must leave with it. Taking the global core while interop scopes would run core from h's build beside
// r's interop.
describe('a remote that leaves the pool for its family', () => {
  it('takes no global files for one flat member while another scopes', () => {
    const copy = (remote: string, name: string) =>
      mockVersionRemote(remote, name, { requiredVersion: '~17.0.0', strictVersion: false });
    const members: PoolMember[] = [
      {
        name: '@fw/core',
        external: {
          dirty: true,
          versions: [
            {
              tag: '17.0.0',
              host: true,
              action: 'share',
              remotes: [copy('h', '@fw/core'), copy('r', '@fw/core')],
            },
          ],
        },
      },
      {
        name: '@fw/core/interop',
        external: {
          dirty: true,
          versions: [
            {
              tag: '17.0.0',
              host: false,
              action: 'share',
              remotes: [copy('r', '@fw/core/interop')],
            },
          ],
        },
      },
    ];
    for (const order of [members, [...members].reverse()]) {
      const election = elect({
        members: order,
        packageOf: npmPackageOf,
        acceptsTag: createAcceptsTag(isCompatible, compare),
        compare,
        latestFirst: false,
      });
      const placed = { ...election, poolName: 'fw' };

      const rows = members.map(m =>
        memberRecord(m, placed, compare).versions.map(
          v => `${v.tag}:${v.action}:[${v.remotes.map(r => r.name).join(',')}]`
        )
      );

      expect(placed.placements.get('r')).toEqual({ kind: 'self', cause: 'uncovered' });
      expect(rows).toEqual([['17.0.0:share:[h]', '17.0.0:scope:[r]'], ['17.0.0:scope:[r]']]);
    }
  });
});

describe('movedRecord', () => {
  // A build split across bundles lists one member twice at one tag (#133): a move takes both rows along.
  const split = (): SharedExternal => ({
    dirty: true,
    versions: [
      {
        tag: '22.0.0',
        host: false,
        action: 'share',
        remotes: [
          mockVersionRemote('team/h', '@x/core', { cached: true }),
          mockVersionRemote('team/m', '@x/core', { cached: true, entries: { '@x/core': 'c.js' } }),
          mockVersionRemote('team/m', '@x/core', {
            cached: true,
            entries: { '@x/core/l': 'l.js' },
          }),
        ],
      },
    ],
  });
  const rows = (record: SharedExternal) =>
    record.versions.map(v => ({
      at: `${v.tag}:${v.action}`,
      remotes: v.remotes.map(r => `${r.name}:${Object.keys(r.entries).join(',')}`),
    }));

  it('islands every row of the remote', () => {
    expect(rows(movedRecord(split(), 'team/m', { cause: 'uncovered' }, compare))).toEqual([
      { at: '22.0.0:share', remotes: ['team/h:@x/core'] },
      { at: '22.0.0:scope', remotes: ['team/m:@x/core', 'team/m:@x/core/l'] },
    ]);
  });

  it('moves every row of the remote onto the map', () => {
    expect(rows(movedRecord(split(), 'team/m', { fromMap: true }, compare))).toEqual([
      { at: '22.0.0:share', remotes: ['team/h:@x/core'] },
      { at: '22.0.0:skip', remotes: ['team/m:@x/core', 'team/m:@x/core/l'] },
    ]);
  });
});

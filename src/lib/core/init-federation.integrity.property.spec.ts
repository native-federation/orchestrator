import fc from 'fast-check';
import { NFError } from 'lib/core/native-federation.error';
import { build, mappedIn, openPage, type Build, type Dep } from 'lib/testing/integrity-page';
import { run, TIMEOUT } from 'lib/testing/pooling/property-harness';

/**
 * Integrity rows over generated pages: an init, a runtime load of every other remote and a reload over what they
 * stored. Each remote's files import relative and lazy chunks, so a row dropped by mistake blocks a script. Seeds and
 * a deeper search: see `property-harness.ts`.
 */

const PACKAGES = {
  '@ng/core': { versions: ['1.0.0', '1.0.1', '1.1.0', '2.0.0'], subs: ['signals'], pool: 'ng' },
  '@ng/common': { versions: ['1.0.0', '1.1.0', '2.0.0'], subs: ['http'], pool: 'ng' },
  rx: { versions: ['7.0.0', '7.1.0', '8.0.0'], subs: ['operators'], pool: undefined },
} as const;

type Pkg = keyof typeof PACKAGES;

const depArbitrary = (pkg: Pkg): fc.Arbitrary<Dep> => {
  const { versions, subs, pool } = PACKAGES[pkg];
  return fc
    .record({
      version: fc.constantFrom(...versions),
      range: fc.constantFrom('^', '~', ''),
      strict: fc.boolean(),
      singleton: fc.integer({ min: 0, max: 5 }).map(n => n > 0),
      shareScope: fc.constantFrom(undefined, undefined, 'team', 'team', 'strict'),
      pooled: fc.boolean(),
      preload: fc.boolean(),
      subs: fc.subarray([...subs]),
    })
    .map(({ version, range, shareScope, pooled, preload, ...dep }) => ({
      ...dep,
      version,
      range: `${range}${version}`,
      ...(shareScope ? { shareScope } : {}),
      ...(pooled && pool ? { pool } : {}),
      ...(preload ? { preload: true as const } : {}),
    }));
};

type Remote = { bareChunks: boolean; deps: Partial<Record<Pkg, Dep>> };

const remoteArbitrary: fc.Arbitrary<Remote> = fc.record({
  bareChunks: fc.boolean(),
  deps: fc.record(
    {
      '@ng/core': depArbitrary('@ng/core'),
      '@ng/common': depArbitrary('@ng/common'),
      rx: depArbitrary('rx'),
    },
    { requiredKeys: [] }
  ),
});

const pageArbitrary = fc.record({
  remotes: fc.array(remoteArbitrary, { minLength: 2, maxLength: 5 }),
  atInit: fc.integer({ min: 1, max: 4 }),
  host: fc.boolean(),
  strict: fc.integer({ min: 0, max: 4 }).map(n => n === 0),
});

const toBuild = ({ deps, bareChunks }: Remote, i: number): Build => {
  const common = deps['@ng/common'];
  const peers = deps['@ng/core'] ? ['@ng/core'] : [];
  return build(
    `r${i}`,
    { ...deps, ...(common ? { '@ng/common': { ...common, peers } } : {}) },
    {
      bareChunks,
    }
  );
};

describe('integrity rows (property)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it(
    'every page hashes each script it can fetch, and no entry of a copy it never serves',
    async () => {
      let overrides = 0;
      await run(700, pageArbitrary, 150, async ({ remotes, atInit, host: withHost, strict }) => {
        const [first, ...rest] = remotes.map(toBuild);
        const host = withHost ? first : undefined;
        const all = withHost ? rest : [first!, ...rest];
        const [initial, later] = [all.slice(0, atInit), all.slice(atInit)];

        // Under strict a refused portfolio has no page to judge.
        const refused = (error: unknown) => {
          if (!strict || !(error instanceof NFError)) throw error;
        };
        const page = await openPage(initial, { host, strict, later }).catch(refused);
        if (!page) return;
        const judge = (p: typeof page) => {
          expect(p.blocked()).toEqual([]);
          expect(p.needless()).toEqual([]);
        };
        judge(page);

        for (const remote of later) {
          const served = new Set(page.maps.flatMap(mappedIn));
          const before = page.maps.length;
          await page.load(remote).catch(refused);
          // A load points at another build's file only where a committed map already did.
          const borrowed = page.maps
            .slice(before)
            .flatMap(mappedIn)
            .filter(url => !url.startsWith(remote.scopeUrl));
          overrides += borrowed.length;
          expect(borrowed.filter(url => !served.has(url))).toEqual([]);
          judge(page);
        }

        const { storageNamespace } = page;
        const next = await openPage(all, { host, strict, storageNamespace }).catch(refused);
        if (next) judge(next);
      });
      // The runs did reach loads that borrow.
      expect(overrides).toBeGreaterThan(10);
    },
    TIMEOUT
  );
});

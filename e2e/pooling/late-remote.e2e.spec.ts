import { test, expect, type InitOptions } from '../harness/federation';
import { dep, remote, HOST_NAME, SCOPE } from '../harness/portfolio';

/**
 * A browser drops a later map's `imports` row for a name any file already resolved, so a remote loaded at
 * runtime can't rely on `imports` for what it opens, or for what an earlier load opened.
 */
const x = (version: string, o = {}) => dep('x', version, o);
const late = remote('team/b', SCOPE.mfe2, [x('2.0.0')]);
const later = remote('team/c', SCOPE.mfe3, [x('2.0.0')]);

const MODES: Record<string, InitOptions> = {
  native: {},
  'shim mode': { shim: true, mapOverrides: false },
  'shim mode with mapOverrides': { shim: true, mapOverrides: true },
};

for (const [mode, o] of Object.entries(MODES))
  test.describe(`late remote, ${mode}`, () => {
    for (const [how, options] of Object.entries({
      'singleton: false': { singleton: false },
      'a named share scope': { shareScope: 'team' },
      'the strict share scope': { shareScope: 'strict' },
    }))
      test(`runs a package that ${how} already ran, and so does the next remote`, async ({
        nf,
      }) => {
        const a = remote('team/a', SCOPE.mfe1, [x('1.0.0', options)]);
        await nf.init([a], { ...o, unlisted: [late, later] });
        await nf.load(a.name);
        await nf.initRemoteEntry(late.url);
        await nf.initRemoteEntry(later.url);

        expect((await nf.load(late.name)).seen).toEqual({ x: 'mfe2|x@2.0.0' });
        expect((await nf.load(later.name)).seen).toEqual({ x: 'mfe2|x@2.0.0' });
        expect((await nf.load(a.name)).seen).toEqual({ x: 'mfe1|x@1.0.0' });
      });

    // `ui` runs from c's folder, so its own import of x resolves there.
    test('a file served by one late remote imports what another serves', async ({ nf }) => {
      const a = remote('team/a', SCOPE.mfe1, [x('1.0.0', { singleton: false })]);
      const ui = (name: string, folder: string) =>
        remote(name, folder, [x('2.0.0'), dep('ui', '1.0.0', { peers: ['x'] })]);
      const [c, d] = [ui('team/c', SCOPE.mfe3), ui('team/d', SCOPE.mfe4)];
      await nf.init([a], { ...o, unlisted: [late, c, d] });
      await nf.load(a.name);
      for (const { url } of [late, c, d]) await nf.initRemoteEntry(url);

      expect((await nf.load(d.name)).seen).toEqual({ x: 'mfe2|x@2.0.0', ui: 'mfe3|ui@1.0.0' });
      expect(await nf.bindings()).toEqual({ 'mfe3|ui@1.0.0': { x: 'mfe2|x@2.0.0' } });
    });

    // Only singletons: init pools mfe1 onto its own build, so no copy of router reaches `imports`.
    test('a package an islanded remote ran at init', async ({ nf }) => {
      const fw = (name: string, folder: string, v: string, req: string, packages: string[]) =>
        remote(
          name,
          folder,
          packages.map(p => dep(p, v, { req }))
        );
      const both = ['@fw/core', '@fw/router'];
      const old = fw('team/a', SCOPE.mfe1, '21.2.0', '~21.2.0', both);
      const core = [SCOPE.mfe4, SCOPE.mfe5].map((s, i) =>
        fw(`team/n${i}`, s, '22.1.0', '^22.0.0', ['@fw/core'])
      );
      const b = fw('team/b', SCOPE.mfe2, '22.1.0', '^22.0.0', both);
      const c = fw('team/c', SCOPE.mfe3, '22.1.0', '^22.0.0', both);
      await nf.init([old, ...core], { ...o, unlisted: [b, c] });
      await nf.loadAll();
      await nf.initRemoteEntry(b.url);
      await nf.initRemoteEntry(c.url);

      const { seen } = await nf.load(b.name);
      expect(seen['@fw/router']).toBe('mfe2|@fw/router@22.1.0');
      expect((await nf.load(c.name)).seen).toEqual(seen);
    });

    // The page's own map wins from ours, so a row naming the host's file would run a second copy.
    for (const [who, declared] of [
      ['the host', x('1.0.0')],
      ['no remote', dep('y', '1.0.0')],
    ] as const)
      test(`a package the page's own import map serves and ${who} declares stays one copy`, async ({
        nf,
        page,
      }) => {
        const c = remote('team/c', SCOPE.mfe3, [x('1.0.0')]);
        const own = remote('own', SCOPE.mfe4, [x('1.0.0')]);
        await page.addInitScript(
          type =>
            document.addEventListener('readystatechange', () => {
              if (document.readyState !== 'interactive') return;
              const text = JSON.stringify({ imports: { x: 'http://mfe4/x.js' } });
              document.body.append(Object.assign(document.createElement('script'), { type, text }));
            }),
          o.shim ? 'importmap-shim' : 'importmap'
        );
        const hostEntry = remote(HOST_NAME, SCOPE.host, [declared]);
        await nf.init([], { ...o, hostEntry, unlisted: [c, own] });
        await nf.initRemoteEntry(c.url);

        expect((await nf.load(c.name)).seen).toEqual({
          x: await nf.resolve('x', SCOPE.host),
        });
        expect(await nf.buildsOf('x')).toHaveLength(1);
      });
  });

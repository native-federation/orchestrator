import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '../harness/federation';
import type { BootApi } from '../harness/boot';
import { dep, remote, EXPOSED, SCOPE } from '../harness/portfolio';

type InPage = { __nfe2e: BootApi };

// The example itself, so the docs can't show code that doesn't work.
const docs = readFileSync(resolve(__dirname, '../../docs/version-resolver.md'), 'utf8');
const snippet = /```javascript\n([^`]*nf\.failedRemotes[^`]*)```/.exec(docs)![1]!;

const a = remote('team/a', SCOPE.mfe1, [dep('x', '1.0.0')]);
const b = remote('team/b', SCOPE.mfe2, [dep('x', '1.0.0')]);

for (const [mode, shim] of [
  ['native', false],
  ['shim mode', true],
] as const)
  test.describe(`the retry example of the docs, ${mode}`, () => {
    test('loads a remote once its server is back, with one request for two loads at once', async ({
      nf,
      page,
      harness,
    }) => {
      await nf.init([a], { snippet, shim, down: [b] });
      expect((await nf.load(a.name)).seen).toEqual({ x: 'mfe1|x@1.0.0' });
      await expect(nf.load(b.name)).rejects.toThrow(`Failed to load module ${b.name}/${EXPOSED}`);
      // One request at init, one for the retry.
      expect(nf.requests().filter(url => url === b.url)).toHaveLength(2);

      harness.add([b]);
      const both = await page.evaluate(
        ([name, module]) => {
          const { load } = (globalThis as unknown as InPage).__nfe2e;
          return Promise.all([load(name, module), load(name, module)]);
        },
        [b.name, EXPOSED] as const
      );

      expect(both.map(({ seen }) => seen)).toEqual([{ x: 'mfe1|x@1.0.0' }, { x: 'mfe1|x@1.0.0' }]);
      expect(nf.requests().filter(url => url === b.url)).toHaveLength(3);
    });

    test('does not retry a stored remote whose new url failed', async ({ nf }) => {
      const moved = { ...a, url: `${SCOPE.mfe1}v2/remoteEntry.json` };
      await nf.init([a], { shim });
      await nf.init([], { snippet, shim, down: [moved], unlisted: [a] });

      expect((await nf.load(a.name)).seen).toEqual({ x: 'mfe1|x@1.0.0' });
      // A retry would add "Already initialized".
      expect(await nf.warns()).toEqual([`Could not fetch remote '${a.name}'. skipping init.`]);
    });
  });

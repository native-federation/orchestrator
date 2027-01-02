import { test, expect } from '../harness/federation';
import { dep, remote, SCOPE } from '../harness/portfolio';
import type { BootApi } from '../harness/boot';

type Page = { __nfe2e: BootApi };

test('a refused load leaves a tab with its own remotes, whatever another tab saved', async ({
  nf,
  page,
}) => {
  const listed = remote('team/mfe1', SCOPE.mfe1, [dep('a', '1.0.0')]);
  const mine = remote('team/mfe2', SCOPE.mfe2, [dep('b', '1.0.0')]);
  const theirs = remote('team/mfe3', SCOPE.mfe3, [dep('c', '1.0.0')]);
  const refused = remote('team/mfe4', SCOPE.mfe4, [dep('a', '2.0.0')]);
  const options = { local: true, strict: { strictExternalCompatibility: true } };

  await nf.init([listed], { ...options, unlisted: [mine, theirs, refused] });
  const otherTab = await page.context().newPage();
  await otherTab.goto(page.url());
  await otherTab.evaluate(
    ([manifest, o]) => (globalThis as unknown as Page).__nfe2e.init(manifest, o).then(() => {}),
    [{ [listed.name]: listed.url }, options] as const
  );

  await nf.initRemoteEntry(mine.url);
  await otherTab.evaluate(
    url => (globalThis as unknown as Page).__nfe2e.initRemoteEntry(url).then(() => {}),
    theirs.url
  );
  await expect(nf.initRemoteEntry(refused.url)).rejects.toThrow();
  await expect(nf.load(refused.name)).rejects.toThrow();

  await expect(nf.load(mine.name)).resolves.toMatchObject({ remote: mine.name });
  await nf.initRemoteEntry(theirs.url);
  await expect(nf.load(theirs.name)).resolves.toMatchObject({ remote: theirs.name });
});

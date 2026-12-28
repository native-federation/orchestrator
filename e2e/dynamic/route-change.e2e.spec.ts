import { test, expect } from '../harness/federation';
import type { BootApi } from '../harness/boot';
import { dep, remote, SCOPE } from '../harness/portfolio';
import { compile } from '../harness/server';

type InPage = { __nfe2e: BootApi };

// Native only: es-module-shims keeps the base url the page started with.
test('a remote follows a relative one that opened the package before a route change', async ({
  nf,
  page,
  harness,
}) => {
  const SHELL = `${SCOPE.host}shell/`;
  const a = remote('team/a', SCOPE.mfe1, [dep('x', '1.0.0', { singleton: false })]);
  const b = remote('team/b', `${SHELL}b/`, [dep('x', '2.0.0')]);
  const c = remote('team/c', SCOPE.mfe3, [dep('x', '2.0.0')]);
  harness.serve(compile([a, b, c]));
  await page.goto(SHELL);
  await page.evaluate(
    url => (globalThis as unknown as InPage).__nfe2e.init({ 'team/a': url }).then(() => {}),
    a.url
  );
  await nf.load(a.name);
  await nf.initRemoteEntry('./b/remoteEntry.json');
  await page.evaluate(() => history.pushState({}, '', '/shell/orders/12'));
  await nf.initRemoteEntry(c.url);

  expect((await nf.load(c.name)).seen).toEqual({ x: 'host.service|x@2.0.0' });
});

import { test, expect } from '../harness/federation';
import { dep, remote, SCOPE } from '../harness/portfolio';

test('a remote that stalls its headers or its body is skipped, and a healthy one loads', async ({
  nf,
}) => {
  const healthy = remote('team/healthy', SCOPE.mfe1, [dep('x', '1.0.0')]);
  const [headers, body] = [
    ['headers', SCOPE.mfe2],
    ['body', SCOPE.mfe3],
  ].map(([stall, scope]) => ({
    ...remote(`team/${stall}`, scope!, [dep('x', '1.1.0')]),
    url: `${scope}remoteEntry.json?stall=${stall}`,
  }));

  await nf.init([headers!, body!, healthy], { fetchTimeoutMs: 500 });

  expect(nf.fetches()).toEqual(expect.arrayContaining([headers!.url, body!.url]));
  expect((await nf.warns()).sort()).toEqual([
    "Could not fetch remote 'team/body'. skipping init.",
    "Could not fetch remote 'team/headers'. skipping init.",
  ]);
  expect((await nf.load(healthy.name)).seen).toEqual({ x: 'mfe1|x@1.0.0' });
});

import { mockScopedVersion, mockVersionRemote } from 'lib/testing/domain/externals/version.mock';
import { GLOBAL_SCOPE, type SharedExternal, type SharedExternals } from './external.contract';
import { namesMappedInScopes } from './scoped-names';
import type { SharedVersionAction, SharedVersionMeta } from './version.contract';

const external = (
  name: string,
  action: SharedVersionAction,
  copy: Partial<SharedVersionMeta> = {}
): SharedExternal => ({
  dirty: false,
  versions: [
    {
      tag: '1.0.0',
      host: false,
      action,
      remotes: [{ ...mockVersionRemote('a'), entries: { [name]: `${name}.js` }, ...copy }],
    },
  ],
});
const shared = (scopes: Partial<SharedExternals>) =>
  ({ [GLOBAL_SCOPE]: {}, ...scopes }) as SharedExternals;

describe('namesMappedInScopes', () => {
  it('lists every entrypoint of a private copy', () => {
    const entries = { x: 'x.js', 'x/sub': 'x-sub.js' };
    const scoped = { a: { x: { ...mockScopedVersion('1.0.0'), entries } } };

    expect([...namesMappedInScopes(scoped, shared({}), 'late')]).toEqual(['x', 'x/sub']);
  });

  it('lists what a named share scope holds', () => {
    const names = namesMappedInScopes({}, shared({ team: { x: external('x', 'share') } }), 'late');

    expect([...names]).toEqual(['x']);
  });

  it('lists a global copy only when its remote runs it through its own scope', () => {
    const names = namesMappedInScopes(
      {},
      shared({
        [GLOBAL_SCOPE]: {
          shared: external('shared', 'share'),
          skipped: external('skipped', 'skip'),
          own: external('own', 'scope'),
          subpool: external('subpool', 'skip', { servedBy: 'b' }),
        },
      }),
      'late'
    );

    expect([...names]).toEqual(['own', 'subpool']);
  });

  // The loaded remote is in the record already, but none of its files ran.
  it('leaves out the copies of the loaded remote', () => {
    const scoped = { late: { x: mockScopedVersion('1.0.0', 'x') } };
    const own = external('y', 'scope', { name: 'late' });

    expect([
      ...namesMappedInScopes(scoped, shared({ [GLOBAL_SCOPE]: { y: own } }), 'late'),
    ]).toEqual([]);
  });
});

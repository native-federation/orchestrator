import { createInitFederation } from './core/init-federation';
import { initFederation } from './init-federation';
import type { NFOptions } from './core/2.app/config/config.contract';

type Init = typeof initFederation;

let n = 0;
const FUNCTIONS = ['get', 'loadImportGraph', 'importGraphState'];
const publishedBy = async (init: Init, devtools?: NFOptions['devtools']) => {
  const storageNamespace = `init-federation-${n++}`;
  await init(
    {},
    {
      storageNamespace,
      setImportMapFn: map => Promise.resolve(map),
      ...(devtools ? { devtools } : {}),
    }
  );
  return globalThis.__NF_ORCHESTRATOR__!.storage[storageNamespace]!;
};
const namesOf = (info: object) => FUNCTIONS.filter(name => name in info);

describe('initFederation', () => {
  it('publishes the import graph without any option', async () => {
    const info = await publishedBy(initFederation);

    expect(namesOf(info)).toEqual(FUNCTIONS);
    await expect(info.loadImportGraph!()).resolves.toEqual({ files: {}, remotes: {} });
  });

  it.each([
    ['another devtools option', { preferDevBuilds: true }],
    ['an undefined loader', { loadImportGraphFn: undefined }],
  ])('keeps it with %s', async (_, devtools) => {
    expect(namesOf(await publishedBy(initFederation, devtools))).toEqual(FUNCTIONS);
  });

  it('leaves only the import graph out with loadImportGraphFn: false', async () => {
    expect(namesOf(await publishedBy(initFederation, { loadImportGraphFn: false }))).toEqual([
      'get',
    ]);
  });

  it("uses the host's own loader", async () => {
    const own = { files: {}, remotes: { mine: { url: 'http://mine/remoteEntry.json' } } };
    const info = await publishedBy(initFederation, {
      loadImportGraphFn: () => Promise.resolve(own),
    });

    await expect(info.loadImportGraph!()).resolves.toEqual(own);
  });
});

describe('createInitFederation', () => {
  it('makes an initFederation without the import graph', async () => {
    expect(namesOf(await publishedBy(createInitFederation()))).toEqual(['get']);
  });

  it('still accepts a loader as an option', async () => {
    const info = await publishedBy(createInitFederation(), {
      loadImportGraphFn: () => Promise.resolve({ files: {}, remotes: {} }),
    });

    expect(namesOf(info)).toEqual(FUNCTIONS);
  });
});

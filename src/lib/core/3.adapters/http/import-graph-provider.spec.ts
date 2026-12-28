import { createImportGraphProvider } from './import-graph-provider';

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createImportGraphProvider', () => {
  it('asks the server for the newest graph, and says why one is missing', async () => {
    fetchMock.mockImplementation(url =>
      url === 'http://down/g.json'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(new Response('{}', { status: url === 'http://ok/g.json' ? 200 : 404 }))
    );

    await expect(
      createImportGraphProvider().provide([
        'http://ok/g.json',
        'http://gone/g.json',
        'http://down/g.json',
      ])
    ).resolves.toEqual({
      'http://ok/g.json': { text: '{}' },
      'http://gone/g.json': { missing: { reason: 'http', status: 404 } },
      'http://down/g.json': { missing: { reason: 'network' } },
    });
    expect(fetchMock.mock.calls[0]).toEqual([
      'http://ok/g.json',
      { cache: 'no-cache', signal: expect.any(AbortSignal) },
    ]);
  });

  it('gives the whole call one time limit, also for a body that stalls', async () => {
    const abort = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(abort.signal);
    const stall = () =>
      new Promise<never>((_, reject) =>
        abort.signal.addEventListener('abort', () => reject(abort.signal.reason))
      );
    fetchMock.mockImplementation(url =>
      url === 'body' ? Promise.resolve({ ok: true, text: stall } as unknown as Response) : stall()
    );
    const pending = createImportGraphProvider().provide(['body', 'slow']);
    setTimeout(() => abort.abort(new DOMException('late', 'TimeoutError')), 5);

    await expect(pending).resolves.toEqual({
      body: { missing: { reason: 'timeout' } },
      slow: { missing: { reason: 'timeout' } },
    });
    expect(timeout.mock.calls).toEqual([[10_000]]);
  });
});

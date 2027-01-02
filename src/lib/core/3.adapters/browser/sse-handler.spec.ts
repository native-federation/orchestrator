import type { Mock, Mocked } from 'vitest';
vi.mock('@softarc/native-federation/domain', () => ({
  BuildNotificationType: {
    COMPLETED: 'federation-rebuild-complete',
    ERROR: 'federation-rebuild-error',
    CANCELLED: 'federation-rebuild-cancelled',
  },
}));

import { createSSEHandler } from './sse-handler';
import { ForSSE } from 'lib/core/2.app/driving-ports/for-sse.port';
import { BuildNotificationType } from '@softarc/native-federation/domain';
import { mockConfig } from 'lib/testing/config.mock';
import { ConfigContract } from 'lib/core/2.app/config/config.contract';

describe('createSSEHandler', () => {
  let sseHandler: ForSSE;
  let mockEventSource: Mocked<EventSource>;
  let config: ConfigContract;
  let eventSourceConstructorSpy: Mock;

  beforeEach(() => {
    // Mock EventSource
    mockEventSource = {
      onmessage: null,
      onerror: null,
      close: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      CONNECTING: 0,
      OPEN: 1,
      CLOSED: 2,
      readyState: 0,
      url: '',
      withCredentials: false,
      onopen: null,
    } as any;

    // Mock EventSource constructor on window (not global for jsdom).
    // vitest 4: a mock called with `new` needs a `function` (not arrow) implementation.
    (window as any).EventSource = vi.fn(function () {
      return mockEventSource;
    });
    eventSourceConstructorSpy = (window as any).EventSource;

    // Mock console methods
    config = mockConfig();

    sseHandler = createSSEHandler(config);
  });

  afterEach(() => {
    // Unbinds the window listeners; handlers left bound would react to later tests' events.
    sseHandler.closeAll();
    vi.restoreAllMocks();
    sessionStorage.clear();
    delete (window as any).EventSource;
  });

  describe('watchRemoteBuilds', () => {
    it('should create an EventSource with the provided endpoint', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);

      expect(eventSourceConstructorSpy).toHaveBeenCalledWith(endpoint);
    });

    it('should reload the page when a COMPLETED build notification is received', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);

      // Simulate an SSE message
      const event = {
        data: JSON.stringify({ type: BuildNotificationType.COMPLETED }),
      } as MessageEvent;

      mockEventSource.onmessage!(event);

      expect(config.log.debug).toHaveBeenCalledWith(0, '[SSE] Rebuild completed, reloading...');
      expect(config.reloadBrowserFn).toHaveBeenCalled();
    });

    it('should not reload the page when a non-COMPLETED build notification is received', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);

      // Simulate an SSE message with a different type
      const event = {
        data: JSON.stringify({ type: 'STARTED' }),
      } as MessageEvent;

      mockEventSource.onmessage!(event);

      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
    });

    it('should log a warning when an SSE error occurs', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);

      // Simulate an error event
      const errorEvent = new Event('error');

      mockEventSource.onerror!(errorEvent);

      expect(config.log.error).toHaveBeenCalledWith(0, '[SSE] Connection error:', errorEvent);
    });

    it('should handle malformed JSON in SSE messages', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);

      // Simulate an SSE message with malformed JSON
      const event = {
        data: 'invalid-json',
      } as MessageEvent;

      expect(() => mockEventSource.onmessage!(event)).toThrow();
    });

    it('should handle SSE messages with missing type field', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);

      // Simulate an SSE message without a type field
      const event = {
        data: JSON.stringify({ someOtherField: 'value' }),
      } as MessageEvent;

      mockEventSource.onmessage!(event);

      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
    });

    it('should create multiple EventSource instances when called multiple times', () => {
      const endpoint1 = 'https://example.com/sse-endpoint-1';
      const endpoint2 = 'https://example.com/sse-endpoint-2';

      sseHandler.watchRemoteBuilds(endpoint1);
      sseHandler.watchRemoteBuilds(endpoint2);

      expect(eventSourceConstructorSpy).toHaveBeenCalledTimes(2);
      expect(eventSourceConstructorSpy).toHaveBeenNthCalledWith(1, endpoint1);
      expect(eventSourceConstructorSpy).toHaveBeenNthCalledWith(2, endpoint2);
    });

    it('should handle SSE messages with additional data fields', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);

      // Simulate an SSE message with additional fields
      const event = {
        data: JSON.stringify({
          type: BuildNotificationType.COMPLETED,
          timestamp: Date.now(),
          buildId: 'abc123',
        }),
      } as MessageEvent;

      mockEventSource.onmessage!(event);

      expect(config.log.debug).toHaveBeenCalledWith(0, '[SSE] Rebuild completed, reloading...');
      expect(config.reloadBrowserFn).toHaveBeenCalled();
    });

    it('should open only one EventSource per endpoint', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);
      sseHandler.watchRemoteBuilds(endpoint);
      sseHandler.watchRemoteBuilds(endpoint);

      expect(eventSourceConstructorSpy).toHaveBeenCalledTimes(1);
      expect(config.log.debug).toHaveBeenCalledWith(0, `[SSE] Already watching '${endpoint}'`);
    });
  });

  describe('closeAll', () => {
    it('should close every open EventSource', () => {
      sseHandler.watchRemoteBuilds('https://example.com/a');
      sseHandler.watchRemoteBuilds('https://example.com/b');

      sseHandler.closeAll();

      expect(mockEventSource.close).toHaveBeenCalledTimes(2);
    });

    it('should allow an endpoint to be watched again afterwards', () => {
      const endpoint = 'https://example.com/sse-endpoint';

      sseHandler.watchRemoteBuilds(endpoint);
      sseHandler.closeAll();
      sseHandler.watchRemoteBuilds(endpoint);

      expect(eventSourceConstructorSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('back/forward cache', () => {
    // The handler reads `persisted` to tell a frozen page from an unloading one.
    function firePageEvent(type: 'pagehide' | 'pageshow', persisted: boolean) {
      const event = new Event(type);
      Object.defineProperty(event, 'persisted', { value: persisted });
      window.dispatchEvent(event);
    }

    it('should close the stream when the page is frozen into the cache', () => {
      sseHandler.watchRemoteBuilds('https://example.com/sse-endpoint');

      firePageEvent('pagehide', true);

      expect(mockEventSource.close).toHaveBeenCalledTimes(1);
    });

    it('should leave an unloading page alone', () => {
      sseHandler.watchRemoteBuilds('https://example.com/sse-endpoint');

      firePageEvent('pagehide', false);

      expect(mockEventSource.close).not.toHaveBeenCalled();
    });

    it('should reopen the stream when a cached page is restored', () => {
      const endpoint = 'https://example.com/sse-endpoint';
      sseHandler.watchRemoteBuilds(endpoint);

      firePageEvent('pagehide', true);
      firePageEvent('pageshow', true);

      expect(eventSourceConstructorSpy).toHaveBeenCalledTimes(2);
      expect(eventSourceConstructorSpy).toHaveBeenNthCalledWith(2, endpoint);
    });

    it('should not reopen a stream that was never watched', () => {
      firePageEvent('pageshow', true);

      expect(eventSourceConstructorSpy).not.toHaveBeenCalled();
    });
  });

  describe('leader election', () => {
    // Mirrors the constant in sse-handler.ts.
    const RELAY_CHANNEL = 'native-federation-sse';
    const endpoint = 'https://example.com/sse-endpoint';

    let pendingLocks: { name: string; grant: () => unknown }[];
    let leaderHandler: ForSSE;
    let probe: BroadcastChannel | undefined;

    // Stands in for navigator.locks, which jsdom does not implement. A request stays
    // queued until the test calls grant(), the way a lock held by another tab would.
    beforeEach(() => {
      pendingLocks = [];
      const locks = {
        request: vi.fn(
          (name: string, options: { signal: AbortSignal }, callback: () => unknown) => {
            pendingLocks.push({ name, grant: callback });
            return new Promise((_resolve, reject) => {
              options.signal.addEventListener('abort', () => reject(new Error('AbortError')));
            });
          }
        ),
        query: vi.fn(),
      };

      Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
      leaderHandler = createSSEHandler(config);
    });

    afterEach(() => {
      leaderHandler.closeAll();
      probe?.close();
      probe = undefined;
      delete (navigator as any).locks;
    });

    const tick = () => new Promise(resolve => setTimeout(resolve, 0));

    const hear = (message: object) =>
      mockEventSource.onmessage!({ data: JSON.stringify(message) } as MessageEvent);

    const listen = () => {
      const received = vi.fn();
      probe = new BroadcastChannel(RELAY_CHANNEL);
      probe.onmessage = received;
      return received;
    };

    it('should request one lock per endpoint', () => {
      leaderHandler.watchRemoteBuilds(endpoint);
      leaderHandler.watchRemoteBuilds('https://example.com/other');

      expect(pendingLocks.map(lock => lock.name)).toEqual([
        `native-federation-sse:${endpoint}`,
        'native-federation-sse:https://example.com/other',
      ]);
    });

    it('should not open a stream while another tab holds the lock', () => {
      leaderHandler.watchRemoteBuilds(endpoint);

      expect(eventSourceConstructorSpy).not.toHaveBeenCalled();
    });

    it('should open the stream once the lock is granted', () => {
      leaderHandler.watchRemoteBuilds(endpoint);

      pendingLocks[0]!.grant();

      expect(eventSourceConstructorSpy).toHaveBeenCalledWith(endpoint);
      expect(config.log.debug).toHaveBeenCalledWith(
        0,
        `[SSE] Holding the connection for '${endpoint}'`
      );
    });

    it('should withdraw a queued lock request on closeAll', async () => {
      leaderHandler.watchRemoteBuilds(endpoint);

      leaderHandler.closeAll();
      await tick();

      expect(config.log.debug).toHaveBeenCalledWith(
        0,
        `[SSE] Released the connection for '${endpoint}'`
      );
    });

    // An EventSource that reaches CLOSED never reconnects. Whoever holds the lock would keep the
    // endpoint unwatched in every tab, including tabs opened later.
    it('should release the lock when the stream will not reopen', async () => {
      leaderHandler.watchRemoteBuilds(endpoint);
      pendingLocks[0]!.grant();

      (mockEventSource as { readyState: number }).readyState = mockEventSource.CLOSED;
      mockEventSource.onerror!(new Event('error'));
      await tick();

      expect(mockEventSource.close).toHaveBeenCalled();
      expect(config.log.debug).toHaveBeenCalledWith(
        0,
        `[SSE] Stream for '${endpoint}' will not reopen, releasing the lock`
      );
    });

    it('should keep the lock while the stream is still reconnecting', async () => {
      leaderHandler.watchRemoteBuilds(endpoint);
      pendingLocks[0]!.grant();

      (mockEventSource as { readyState: number }).readyState = mockEventSource.CONNECTING;
      mockEventSource.onerror!(new Event('error'));
      await tick();

      expect(mockEventSource.close).not.toHaveBeenCalled();
    });

    it('should not open a stream for a lock granted after closeAll', () => {
      leaderHandler.watchRemoteBuilds(endpoint);
      leaderHandler.closeAll();

      pendingLocks[0]!.grant();

      expect(eventSourceConstructorSpy).not.toHaveBeenCalled();
    });

    it('should tell the other tabs to reload when the build completes', async () => {
      const received = vi.fn();
      probe = new BroadcastChannel(RELAY_CHANNEL);
      probe.onmessage = received;

      leaderHandler.watchRemoteBuilds(endpoint);
      pendingLocks[0]!.grant();

      mockEventSource.onmessage!({
        data: JSON.stringify({ type: BuildNotificationType.COMPLETED }),
      } as MessageEvent);
      await tick();

      expect(received).toHaveBeenCalledTimes(1);
      expect(received.mock.calls[0]![0].data).toEqual({ endpoint });
    });

    it('should reload when another tab reports a completed build', async () => {
      leaderHandler.watchRemoteBuilds(endpoint);

      probe = new BroadcastChannel(RELAY_CHANNEL);
      probe.postMessage({ endpoint });
      await tick();

      expect(config.log.debug).toHaveBeenCalledWith(
        0,
        '[SSE] Rebuild completed in another tab, reloading...'
      );
      expect(config.reloadBrowserFn).toHaveBeenCalled();
    });

    // The channel is shared by every tab on the origin, so a tab hears about endpoints it never
    // asked for — a sibling tab on a route that lazily loaded a different remote.
    it('should ignore a completed build for an endpoint it does not watch', async () => {
      leaderHandler.watchRemoteBuilds(endpoint);

      probe = new BroadcastChannel(RELAY_CHANNEL);
      probe.postMessage({ endpoint: 'https://example.com/some-other-remote' });
      await tick();

      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
    });

    it('should pass on the build that completed', async () => {
      leaderHandler.watchRemoteBuilds(endpoint, 1);
      pendingLocks[0]!.grant();
      await tick();
      const received = listen();

      hear({ type: BuildNotificationType.COMPLETED, builtAt: 2 });
      await tick();

      expect(received.mock.calls.map(([event]) => event.data)).toEqual([{ endpoint, builtAt: 2 }]);
    });

    it('should not reload for a completed build it already loaded', async () => {
      leaderHandler.watchRemoteBuilds(endpoint, 2);

      listen();
      probe!.postMessage({ endpoint, builtAt: 2 });
      await tick();
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();

      probe!.postMessage({ endpoint, builtAt: 3 });
      await tick();
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    // An older orchestrator relays a completed build without its `builtAt`.
    it('should reload when a tab that runs an older version reports a completed build', async () => {
      leaderHandler.watchRemoteBuilds(endpoint, 1);

      listen();
      probe!.postMessage({ endpoint });
      await tick();

      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    // An older orchestrator reloads on every message that has a watched `endpoint`.
    it('should not reload a tab that runs an older version when no build completed', async () => {
      const received = listen();
      leaderHandler.watchRemoteBuilds(endpoint, 2);
      pendingLocks[0]!.grant();
      hear({ type: 'connected', builtAt: 2 });
      probe!.postMessage({ loaded: endpoint, builtAt: 1 });
      await tick();
      await tick();

      const messages = received.mock.calls.map(([event]) => event.data);
      expect(messages).toHaveLength(3);
      messages.forEach(message => expect(message).not.toHaveProperty('endpoint'));
    });

    it('should tell the holder which build it loaded', async () => {
      const received = listen();

      leaderHandler.watchRemoteBuilds(endpoint, 1);
      await tick();

      expect(received.mock.calls.map(([event]) => event.data)).toEqual([
        { loaded: endpoint, builtAt: 1 },
      ]);
    });

    it('should answer a waiting tab that loaded an older build', async () => {
      leaderHandler.watchRemoteBuilds(endpoint, 2);
      pendingLocks[0]!.grant();
      hear({ type: 'connected', builtAt: 2 });
      await tick();
      const received = listen();

      probe!.postMessage({ loaded: endpoint, builtAt: 2 });
      await tick();
      await tick();
      expect(received).not.toHaveBeenCalled();

      probe!.postMessage({ loaded: endpoint, builtAt: 1 });
      await tick();
      await tick();
      expect(received.mock.calls.map(([event]) => event.data)).toEqual([
        { connected: endpoint, builtAt: 2 },
      ]);
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
    });

    it('should reload a waiting tab that the holder tells about a missed build', async () => {
      leaderHandler.watchRemoteBuilds(endpoint, 1);

      listen();
      probe!.postMessage({ connected: endpoint, builtAt: 2 });
      await tick();
      probe!.postMessage({ connected: endpoint, builtAt: 2 });
      await tick();

      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    it('should notice a missed build when it takes over the lock', () => {
      leaderHandler.watchRemoteBuilds(endpoint, 1);
      pendingLocks[0]!.grant();
      hear({ type: 'connected', builtAt: 2 });

      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });
  });

  describe('a server that states its builds', () => {
    const endpoint = 'https://example.com/sse-endpoint';
    const other = 'https://example.org/sse-endpoint';
    const sources = new Map<string, EventSource>();

    beforeEach(() => {
      sources.clear();
      eventSourceConstructorSpy.mockImplementation(function (url: string) {
        const source = { close: vi.fn() } as unknown as EventSource;
        sources.set(url, source);
        return source;
      });
    });

    const send = (message: object, to = endpoint) =>
      sources.get(to)!.onmessage!({ data: JSON.stringify(message) } as MessageEvent);
    const connected = (builtAt?: number, to?: string) => send({ type: 'connected', builtAt }, to);
    const completed = (builtAt?: number, to?: string) =>
      send({ type: BuildNotificationType.COMPLETED, builtAt }, to);

    // What a reload does: the module state is gone, the tab's session storage stays.
    const load = (builtAt?: number, ...others: [endpoint: string, builtAt?: number][]) => {
      sseHandler.closeAll();
      sseHandler = createSSEHandler(config);
      sseHandler.watchRemoteBuilds(endpoint, builtAt);
      others.forEach(([url, build]) => sseHandler.watchRemoteBuilds(url, build));
    };

    const freezeAndRestore = () =>
      ['pagehide', 'pageshow'].forEach(type => {
        const event = new Event(type);
        Object.defineProperty(event, 'persisted', { value: true });
        window.dispatchEvent(event);
      });

    it('should reload a page that missed a build', () => {
      load(1);
      connected(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);

      load(2);
      connected(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
      expect(config.log.warn).not.toHaveBeenCalled();
    });

    it('should notice a missed build when the stream reconnects', () => {
      load(1);
      connected(1);
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();

      connected(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    it('should ignore a completed build that the page already loaded', () => {
      load(2);
      completed(2);
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
    });

    // `builtAt` comes from the server's clock, which a restarted VM or container can set back.
    it('should reload for a completed build that is older than the loaded one', () => {
      load(1000);
      connected(900);
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();

      completed(901);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    it('should ignore the build that a failed rebuild states', () => {
      load(1);
      send({ type: BuildNotificationType.ERROR, builtAt: 2 });
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
      expect(config.log.warn).not.toHaveBeenCalled();
    });

    it('should reload once per build and warn while remoteEntry.json stays old', () => {
      for (let i = 0; i < 10; i++) {
        load(1);
        connected(2);
      }
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
      expect(config.log.warn).toHaveBeenCalledTimes(9);
      expect(config.log.warn).toHaveBeenLastCalledWith(
        0,
        expect.stringMatching(/sse-endpoint.*remoteEntry\.json.*cache/)
      );

      completed(3);
      for (let i = 0; i < 10; i++) {
        load(1);
        connected(3);
      }
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(2);
    });

    // The newest build connects first: with one memory for both remotes, the older one would miss its
    // reload.
    it('should reload once for each of two remotes whose remoteEntry.json stays old', () => {
      for (let i = 0; i < 10; i++) {
        load(1, [other, 11]);
        connected(12, other);
        connected(2, endpoint);
      }
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(2);

      // The page unloads before the second remote connects, so each remote gets its own reload.
      sessionStorage.clear();
      vi.mocked(config.reloadBrowserFn).mockClear();
      for (let i = 0; i < 10; i++) {
        const before = vi.mocked(config.reloadBrowserFn).mock.calls.length;
        load(1, [other, 11]);
        connected(12, other);
        const unloaded = vi.mocked(config.reloadBrowserFn).mock.calls.length > before;
        if (!unloaded) connected(2, endpoint);
      }
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(2);
    });

    it('should not loop when remoteEntry.json stays old behind two alternating servers', () => {
      for (let i = 0; i < 10; i++) {
        load(1);
        connected(2 + (i % 2));
      }
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(2);
    });

    it('should not go back and forth between two servers on one address', () => {
      for (let i = 0; i < 10; i++) {
        load(1 + (i % 2));
        connected(2 - (i % 2));
      }
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    it('should reload once for a remote that is loaded lazily after every reload', () => {
      for (let i = 0; i < 10; i++) {
        load(1);
        connected(1);
        sseHandler.watchRemoteBuilds(other, 11);
        connected(12, other);
      }
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    // The tab moved on to a page that did reload for build 2, and then went back.
    it('should reload a page restored from the back/forward cache for a build the tab knows', () => {
      load(1);
      sessionStorage.setItem(`native-federation-sse-reloaded:${endpoint}`, '2');

      freezeAndRestore();
      connected(2);
      connected(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);

      load(1);
      connected(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    it('should reload a restored page once when the tab does not know the build', () => {
      load(1);
      freezeAndRestore();
      connected(2);
      connected(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    // A duplicated tab starts with a copy of the session storage.
    it('should reload a duplicated tab for the next build', () => {
      sessionStorage.setItem(`native-federation-sse-reloaded:${endpoint}`, '2');

      load(2);
      connected(2);
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
      expect(config.log.warn).not.toHaveBeenCalled();

      connected(3);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    // Two frames of one tab share its session storage.
    it('should reload every frame for a completed build', () => {
      load(1);
      completed(2);
      load(1);
      completed(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(2);
    });

    it('should reload for a completed build only, when the storage is blocked', () => {
      vi.spyOn(globalThis, 'sessionStorage', 'get').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      load(1);
      connected(2);
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();
      expect(config.log.warn).toHaveBeenCalledTimes(1);

      completed(3);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    it('should reload a restored page once when the storage is blocked', () => {
      vi.spyOn(globalThis, 'sessionStorage', 'get').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      load(1);
      freezeAndRestore();
      connected(2);
      load(1);
      connected(2);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an older adapter', undefined, undefined],
      ['a remoteEntry.json without its build', undefined, 2],
      ['a stream without its build', 1, undefined],
    ])('should reload on a completed build only, for %s', (_, loaded, builtAt) => {
      load(loaded);
      connected(builtAt);
      expect(config.reloadBrowserFn).not.toHaveBeenCalled();

      completed(builtAt);
      expect(config.reloadBrowserFn).toHaveBeenCalledTimes(1);
    });
  });
});

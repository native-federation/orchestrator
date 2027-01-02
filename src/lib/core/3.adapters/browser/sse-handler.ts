import { BuildNotificationType } from '@softarc/native-federation/domain';
import type { ImportMapConfig } from 'lib/core/2.app/config/import-map.contract';
import type { ForSSE } from 'lib/core/2.app/driving-ports/for-sse.port';
import type { LoggingConfig } from 'lib/core/2.app/config/log.contract';

const RELAY_CHANNEL = 'native-federation-sse';
const LOCK_PREFIX = 'native-federation-sse:';
const RELOADED_PREFIX = 'native-federation-sse-reloaded:';

type Subscription = {
  loadedBuild?: number;
  serverBuild?: number;
  restored?: boolean;
  source?: EventSource;
  abort?: AbortController;
  releaseLock?: () => void;
};

// Only a completed build may use `endpoint`: a tab with an older version of this library reloads on
// every message that has it.
type RelayMessage = {
  endpoint?: string;
  connected?: string;
  loaded?: string;
  builtAt?: number;
};

const createSSEHandler = (config: ImportMapConfig & LoggingConfig): ForSSE => {
  const subscriptions = new Map<string, Subscription>();

  // The per-origin connection cap is browser-global rather than per-tab, so one stream
  // per tab starves the origin of every other request. A Web Lock elects a single tab to
  // hold the stream; the others are told to reload over the relay.
  const locks: LockManager | undefined =
    typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const canRelay = !!locks && typeof BroadcastChannel !== 'undefined';

  let relay: BroadcastChannel | undefined;
  let bound = false;

  function onRelay({ data }: MessageEvent<RelayMessage | null>): void {
    const endpoint = data?.endpoint ?? data?.connected ?? data?.loaded;
    // The channel is per origin, not per endpoint: tabs that lazily loaded a different set of
    // remotes hear about rebuilds they have no stake in.
    const subscription = endpoint && subscriptions.get(endpoint);
    if (!data || !subscription) return;

    const { builtAt } = data;
    const { serverBuild } = subscription;
    if (data.endpoint) {
      onCompleted(endpoint, subscription, builtAt, 'Rebuild completed in another tab');
    } else if (data.connected) {
      onConnected(endpoint, subscription, builtAt);
    } else if (serverBuild && builtAt && builtAt < serverBuild) {
      relay?.postMessage({ connected: endpoint, builtAt: serverBuild });
    }
  }

  function reload(reason: string): void {
    config.log.debug(0, `[SSE] ${reason}, reloading...`);
    config.reloadBrowserFn();
  }

  // Once per build: a cache that keeps serving an old remoteEntry.json would reload the page forever.
  function claimReload(endpoint: string, builtAt: number): boolean {
    try {
      const key = RELOADED_PREFIX + endpoint;
      if (Number(sessionStorage.getItem(key)) >= builtAt) return false;
      sessionStorage.setItem(key, String(builtAt));
      return true;
    } catch {
      return false;
    }
  }

  function onCompleted(
    endpoint: string,
    { loadedBuild }: Subscription,
    builtAt: number | undefined,
    reason: string
  ): void {
    if (loadedBuild !== undefined && builtAt !== undefined) {
      // Not `<=`: the clock of a restarted server can be behind the loaded build.
      if (builtAt === loadedBuild) return;
      // Reloads either way: another frame of this tab shares the storage and may have claimed it.
      claimReload(endpoint, builtAt);
    }
    reload(reason);
  }

  function onConnected(
    endpoint: string,
    subscription: Subscription,
    builtAt: number | undefined
  ): void {
    const { loadedBuild, restored } = subscription;
    if (loadedBuild === undefined || builtAt === undefined || builtAt <= loadedBuild) return;
    subscription.restored = false;
    if (claimReload(endpoint, builtAt) || restored) return reload('Missed a rebuild');
    config.log.warn(
      0,
      `[SSE] This page runs an old build of '${endpoint}'. If a reload doesn't help, its remoteEntry.json comes from a cache.`
    );
  }

  function openEventSource(endpoint: string, subscription: Subscription): EventSource {
    const eventSource = new EventSource(endpoint);

    eventSource.onmessage = function (event) {
      const { type, builtAt } = JSON.parse(event.data) as { type?: string; builtAt?: number };
      if (builtAt !== undefined) subscription.serverBuild = builtAt;

      if (type === BuildNotificationType.COMPLETED) {
        relay?.postMessage({ endpoint, builtAt });
        onCompleted(endpoint, subscription, builtAt, 'Rebuild completed');
      } else if (type === 'connected') {
        relay?.postMessage({ connected: endpoint, builtAt });
        onConnected(endpoint, subscription, builtAt);
      }
    };

    eventSource.onerror = function (event) {
      config.log.error(0, '[SSE] Connection error:', event);

      // A CLOSED stream will not reconnect on its own. Holding the lock on it would leave the
      // endpoint unwatched in every tab, so hand it back and let another tab try.
      if (eventSource.readyState !== eventSource.CLOSED) return;
      config.log.debug(0, `[SSE] Stream for '${endpoint}' will not reopen, releasing the lock`);
      disconnect(subscription);
    };

    return eventSource;
  }

  function connect(endpoint: string, subscription: Subscription): void {
    // A tab that waits for the lock hears nothing from the server; the holder answers this.
    if (subscription.loadedBuild !== undefined)
      relay?.postMessage({ loaded: endpoint, builtAt: subscription.loadedBuild });

    if (!locks) {
      subscription.source = openEventSource(endpoint, subscription);
      return;
    }

    const abort = new AbortController();
    const held = new Promise<void>(resolve => {
      subscription.releaseLock = resolve;
    });
    subscription.abort = abort;

    locks
      .request(`${LOCK_PREFIX}${endpoint}`, { signal: abort.signal }, () => {
        if (abort.signal.aborted) return;

        config.log.debug(0, `[SSE] Holding the connection for '${endpoint}'`);
        subscription.source = openEventSource(endpoint, subscription);
        return held;
      })
      .catch(() => {
        config.log.debug(0, `[SSE] Released the connection for '${endpoint}'`);
      });
  }

  // `abort` only withdraws a request still queued; `releaseLock` is what hands back one
  // already granted. Which of the two applies is not observable from here.
  function disconnect(subscription: Subscription): void {
    subscription.source?.close();
    subscription.abort?.abort();
    subscription.releaseLock?.();
    subscription.source = undefined;
    subscription.abort = undefined;
    subscription.releaseLock = undefined;
  }

  function onPageHide(event: PageTransitionEvent): void {
    // Only a persisted page keeps its stream open; an unloading one is torn down for us.
    if (event.persisted) subscriptions.forEach(disconnect);
  }

  function onPageShow(event: PageTransitionEvent): void {
    if (!event.persisted) return;
    subscriptions.forEach((subscription, endpoint) => {
      // A later page of this tab may have claimed the reload for the build that this one missed.
      subscription.restored = true;
      connect(endpoint, subscription);
    });
  }

  // Bound on first use rather than at construction: this adapter is built for every app,
  // including the ones that never enable SSE.
  function bind(): void {
    if (bound) return;
    bound = true;

    if (canRelay) {
      relay = new BroadcastChannel(RELAY_CHANNEL);
      relay.onmessage = onRelay;
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('pageshow', onPageShow);
    }
  }

  function unbind(): void {
    if (!bound) return;
    bound = false;

    relay?.close();
    relay = undefined;

    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    }
  }

  return {
    watchRemoteBuilds: function (endpoint: string, loadedBuild?: number) {
      if (subscriptions.has(endpoint)) {
        config.log.debug(0, `[SSE] Already watching '${endpoint}'`);
        return;
      }

      bind();

      const subscription: Subscription = { loadedBuild };
      subscriptions.set(endpoint, subscription);
      connect(endpoint, subscription);
    },

    closeAll: function () {
      subscriptions.forEach(disconnect);
      subscriptions.clear();
      unbind();
    },
  };
};

export { createSSEHandler };

import type { NativeFederationResult } from 'lib/core/init-federation.contract';

type BusLike = { emit(channel: string, value: unknown): void };

// duck-typed: no dependency on the communication package
export function announceInitReady(loaders: NativeFederationResult): void {
  const bus = (globalThis as { __NF_BUS__?: Partial<BusLike> }).__NF_BUS__;

  if (typeof bus?.emit === 'function') {
    bus.emit('orch.init-ready', { ...loaders });
  }
}

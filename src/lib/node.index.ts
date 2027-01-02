export { initNodeFederation } from './node/init-federation.node';
export type { InitNodeFederationOptions, HostInstancesOption } from './node/init-federation.node';
export { NFError } from './core/native-federation.error';
export type {
  FailedRemote,
  LoadRemoteModule,
  LoadRemoteModuleOf,
  NativeFederationResult,
  PreloadRemoteModule,
} from './core/init-federation.contract';
export type { FederationManifest } from './core/1.domain/remote-entry/manifest.contract';

import type { ChunkMap } from '../remote-entry/remote-entry.contract';

export type RemoteModule = {
  moduleName: string;
  file: string;
  chunks?: ChunkMap;
};

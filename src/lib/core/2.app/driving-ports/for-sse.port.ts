export type ForSSE = {
  watchRemoteBuilds: (endpoint: string, loadedBuild?: number) => void;
  closeAll: () => void;
};

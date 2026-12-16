export type RemoteModule = {
  moduleName: string;
  file: string;
  eagerChunks?: readonly string[];
};

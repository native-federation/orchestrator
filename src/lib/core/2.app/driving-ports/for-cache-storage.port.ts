// `rollback` reloads what is stored, or only drops the uncommitted remotes when the storage lost this page's.
// `startCold` empties the cache, in memory until the next commit, if it held stored remotes, and returns those.
export type ForCacheStorage = {
  commit: () => void;
  rollback: () => void;
  startCold: () => string[];
};

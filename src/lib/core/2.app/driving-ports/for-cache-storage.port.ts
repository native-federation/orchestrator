// `rollback` reloads what is stored, or only drops the uncommitted remotes when the storage lost this page's.
export type ForCacheStorage = {
  commit: () => void;
  rollback: () => void;
};

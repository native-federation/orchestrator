// `rollback` returns to this page's last commit, or to what it opened with.
export type ForCacheStorage = {
  commit: () => void;
  rollback: () => void;
};

// `rollback` reloads what is stored rather than undoing this page's edits.
export type ForCacheStorage = {
  commit: () => void;
  rollback: () => void;
};

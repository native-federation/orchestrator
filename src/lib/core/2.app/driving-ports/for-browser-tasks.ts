import type { ImportMap } from 'lib/core/1.domain/import-map/import-map.contract';

export type ForBrowserTasks = {
  setImportMapFn: (importMap: ImportMap, opt?: { override?: boolean }) => Promise<ImportMap>;
  // Whether any init set a map on this page. Replace it together with `setImportMapFn`, or call the original there.
  hasImportMap: () => boolean;
  importModule: (url: string) => Promise<unknown>;
  // Repeated on every load, so it must be idempotent. Optional: without it nothing is preloaded.
  preloadModules?: (urls: string[]) => void;
  // What a relative url means at this moment. Optional: Node.js has no document.
  baseUrl?: () => string | undefined;
};

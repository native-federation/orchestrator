import type { ForBrowserTasks } from 'lib/core/2.app/driving-ports/for-browser-tasks';
import type { ImportMapConfig } from 'lib/core/2.app/config/import-map.contract';

// On `globalThis`, since a page can hold more than one copy of this library.
export const IMPORT_MAP_MARK = Symbol.for('nf-orchestrator.import-map');

const createBrowser = (config: ImportMapConfig): ForBrowserTasks => {
  return {
    setImportMapFn: (...args) => {
      Object.assign(globalThis, { [IMPORT_MAP_MARK]: true });
      return config.setImportMapFn(...args);
    },
    hasImportMap: () => IMPORT_MAP_MARK in globalThis,
    importModule: config.loadModuleFn,
    preloadModules: config.preloadModulesFn,
    baseUrl: () => globalThis.document?.baseURI,
  };
};

export { createBrowser };

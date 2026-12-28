import { createInitFederation } from './core/init-federation';
import { loadImportGraph } from './import-graph/load-import-graph';

// Pure, so a bundler drops the loader for a host that only imports createInitFederation.
export const initFederation = /* @__PURE__ */ createInitFederation({
  loadImportGraphFn: loadImportGraph,
});

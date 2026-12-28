import 'es-module-shims';
import { loadImportGraph } from 'lib/import-graph/load-import-graph';
import { runQuickstart } from './run-quickstart';

void runQuickstart({ devtools: { loadImportGraphFn: loadImportGraph } });

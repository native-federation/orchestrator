import type { ImportMap } from 'lib/core/1.domain/import-map/import-map.contract';
import { addChunkImports } from 'lib/core/1.domain/import-map/chunk-imports';
import { addIntegrity } from 'lib/core/1.domain/import-map/integrity';
import { type DenseSharedInfo, type RemoteEntry, type SharedInfoActions } from 'lib/core/1.domain';
import type { LoggingConfig } from '../config/log.contract';
import type { ModeConfig } from '../config/mode.contract';
import * as _path from 'lib/utils/path';
import type { ForConvertingToImportMap } from 'lib/core/2.app/driver-ports/init/for-converting-to-import-map';
import { NFError } from 'lib/core/native-federation.error';

export function createConvertToImportMap(
  config: LoggingConfig & ModeConfig
): ForConvertingToImportMap {
  const { log } = config;
  // The names runtime loads opened on this page. A browser drops an `imports` row of a name it already resolved, so
  // these need rows in each remote's scope. The names of init's map don't: a page's own map may serve them instead.
  const opened = new Map<string, string>();

  return async ({ entry, actions }) => {
    const importMap: ImportMap = { imports: {} };

    addExternals(entry, actions, importMap);
    addRemoteInfos(entry, importMap);
    const remote = { ...entry, scopeUrl: _path.getScope(entry.url) };
    addChunkImports(importMap, remote);
    // All of them: leaving some out saves nothing here.
    addIntegrity(importMap, {
      ...remote,
      integrity: [{ hashes: Object.entries(entry.integrity ?? {}).flat() }],
    });
    log.debug(9, `[${entry.name}] Processed actions:`, actions);
    return importMap;
  };

  function addExternals(
    remoteEntry: RemoteEntry,
    actions: SharedInfoActions,
    importMap: ImportMap
  ): void {
    const remoteEntryScope = _path.getScope(remoteEntry.url);

    const serveFromOwnScope = (external: DenseSharedInfo): void => {
      Object.entries(external.entries).forEach(([packageName, fileName]) => {
        const url = _path.join(remoteEntryScope, fileName);
        addToScopes(remoteEntryScope, packageName, url, importMap);
      });
    };

    remoteEntry.shared.forEach(external => {
      // Scoped externals
      if (!external.singleton) {
        serveFromOwnScope(external);
        return;
      }

      if (!actions[external.packageName]) {
        log.warn(
          9,
          `[${remoteEntry.name}] No action defined for shared external '${external.packageName}', skipping.`
        );
        return;
      }

      // Skipped externals are provided by another remote. An override — from a shareScope skip, or from
      // pooling having placed this remote in a committed build's subpool — names whose files, per
      // consumer. A global skip without one inherits the committed global mapping, except for opened names.
      if (actions[external.packageName]!.action === 'skip') {
        const { override } = actions[external.packageName]!;
        if (override) {
          Object.entries(override).forEach(([packageName, url]) => {
            addToScopes(remoteEntryScope, packageName, url, importMap);
          });
          return;
        }
        if (!external.shareScope) {
          Object.keys(external.entries).forEach(packageName => {
            const url = opened.get(packageName);
            if (url) addToScopes(remoteEntryScope, packageName, url, importMap);
          });
          return;
        }
        // Reaching here means the resolver failed to produce the expected override.
        log.error(
          9,
          `[${remoteEntry.name}][${external.packageName}] shareScope skip has no override.`
        );
        if (config.strict.strictImportMap) throw new NFError('Could not create ImportMap.');
        // Non-strict fallback: serve from the remote's own scope (matches init).
        serveFromOwnScope(external);
        return;
      }

      //  Scoped shared externals
      if (actions[external.packageName]!.action === 'scope') {
        serveFromOwnScope(external);
        return;
      }

      // Shared externals with shareScope
      if (external.shareScope) {
        serveFromOwnScope(external);
        return;
      }

      // Default case: shared globally
      Object.entries(external.entries).forEach(([packageName, fileName]) => {
        const url = _path.join(remoteEntryScope, fileName);
        importMap.imports[packageName] = url;
        addToScopes(remoteEntryScope, packageName, url, importMap);
        opened.set(packageName, url);
      });
    });
  }

  function addToScopes(
    scope: string,
    packageName: string,
    url: string,
    importMap: ImportMap
  ): void {
    if (!importMap.scopes) importMap.scopes = {};
    if (!importMap.scopes[scope]) importMap.scopes[scope] = {};
    importMap.scopes[scope][packageName] = url;
  }

  function addRemoteInfos(remoteEntry: RemoteEntry, importMap: ImportMap): void {
    const scope = _path.getScope(remoteEntry.url);

    remoteEntry.exposes.forEach(exposed => {
      const moduleName = _path.join(remoteEntry.name, exposed.key);
      importMap.imports[moduleName] = _path.join(scope, exposed.outFileName);
    });
  }
}

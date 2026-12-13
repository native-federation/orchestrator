import type { ImportMap } from 'lib/core/1.domain/import-map/import-map.contract';
import { addChunks } from 'lib/core/1.domain/import-map/chunks';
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
  return async ({ entry, actions }) => {
    const importMap: ImportMap = { imports: {} };

    addExternals(entry, actions, importMap);
    addRemoteInfos(entry, importMap);
    log.debug(9, `[${entry.name}] Processed actions:`, actions);
    return importMap;
  };

  function addExternals(
    remoteEntry: RemoteEntry,
    actions: SharedInfoActions,
    importMap: ImportMap
  ): void {
    const remoteEntryScope = _path.getScope(remoteEntry.url);
    const integrityMap = remoteEntry.integrity;
    const owner = { scopeUrl: remoteEntryScope, integrity: integrityMap };

    const serveFromOwnScope = (external: DenseSharedInfo): void => {
      Object.entries(external.entries).forEach(([packageName, fileName]) => {
        const url = _path.join(remoteEntryScope, fileName);
        addToScopes(remoteEntryScope, packageName, url, importMap);
        addIntegrity(importMap, url, integrityMap, fileName);
      });
      addChunks(importMap, owner, external.chunks);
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
      // consumer. A global skip without one inherits the committed global mapping and needs no entry of
      // its own.
      if (actions[external.packageName]!.action === 'skip') {
        const { override } = actions[external.packageName]!;
        if (override) {
          Object.entries(override).forEach(([packageName, url]) => {
            addToScopes(remoteEntryScope, packageName, url, importMap);
          });
          return;
        }
        if (!external.shareScope) return;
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

        addIntegrity(importMap, url, integrityMap, fileName);
      });
      addChunks(importMap, owner, external.chunks);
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
      const moduleUrl = _path.join(scope, exposed.outFileName);
      importMap.imports[moduleName] = moduleUrl;
      addIntegrity(importMap, moduleUrl, remoteEntry.integrity, exposed.outFileName);
      addChunks(importMap, { scopeUrl: scope, integrity: remoteEntry.integrity }, exposed.chunks);
    });
  }

  function addIntegrity(
    importMap: ImportMap,
    url: string,
    integrityMap: Record<string, string> | undefined,
    file: string
  ): void {
    const hash = integrityMap?.[file];
    if (!hash) return;
    if (!importMap.integrity) importMap.integrity = {};
    importMap.integrity[url] = hash;
  }
}

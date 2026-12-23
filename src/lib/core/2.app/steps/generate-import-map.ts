import type { ForGeneratingImportMap } from '../driver-ports/init/for-generating-import-map';
import type { DrivingContract } from '../driving-ports/driving.contract';
import type { ImportMap, Imports } from 'lib/core/1.domain/import-map/import-map.contract';
import {
  GLOBAL_SCOPE,
  type RemoteName,
  type ScopedExternal,
  type RemoteInfo,
  type SharedExternal,
  type SharedVersion,
  type SharedVersionMeta,
} from 'lib/core/1.domain';
import { forEachVersionEntry } from 'lib/core/1.domain/externals/basis';
import { addChunkImports } from 'lib/core/1.domain/import-map/chunk-imports';
import { addIntegrity } from 'lib/core/1.domain/import-map/integrity';
import { unservedEntries } from 'lib/core/1.domain/import-map/unserved-entries';
import { claimTable, versionClaims, type Claim } from 'lib/core/1.domain/externals/claims';
import { servedScopes } from 'lib/core/1.domain/externals/serving';
import type { Specifier } from 'lib/core/1.domain/externals/specifier';
import type { LoggingConfig } from '../config/log.contract';
import type { ModeConfig } from '../config/mode.contract';
import * as _path from 'lib/utils/path';
import { NFError } from 'lib/core/native-federation.error';

export function createGenerateImportMap(
  config: LoggingConfig & ModeConfig,
  ports: Pick<DrivingContract, 'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo'>
): ForGeneratingImportMap {
  let servedFiles = new Map<RemoteName, Set<string>>();

  /**
   * Step 4: Generate an importMap from the cached remoteEntries
   *
   * The processed externals in the storage/cache (step 2 & 3) are used
   * to generate an importMap. The step returns the generated importMap object.
   */
  return () => {
    const importMap: ImportMap = { imports: {} };
    servedFiles = new Map();
    try {
      addScopedExternals(importMap);
      addNamedShareScopes(importMap);
      addGlobalShareScope(importMap);
      addRemoteInfos(importMap);

      return Promise.resolve(importMap);
    } catch (e) {
      return Promise.reject(e);
    }
  };

  /**
   * Step 4.1: Begin with appending smallest scope of shared dependencies
   * @param importMap
   * @returns
   */
  function addScopedExternals(importMap: ImportMap): ImportMap {
    const scopedExternals = ports.scopedExternalsRepo.getAll();

    for (const [remoteName, externals] of Object.entries(scopedExternals)) {
      const remote = ports.remoteInfoRepo.tryGet(remoteName).orThrow(() => {
        config.log.error(4, `[scoped][${remoteName}] Remote name not found in cache.`);
        return new NFError('Could not create ImportMap.');
      });
      const modules = createScopeModules(externals, remoteName, remote.scopeUrl);
      addToScope(importMap, remote.scopeUrl, modules);
    }

    return importMap;
  }

  function createScopeModules(
    externals: ScopedExternal,
    remoteName: RemoteName,
    scope: string
  ): Imports {
    const modules: Imports = {};

    for (const version of Object.values(externals)) {
      for (const [packageName, file] of Object.entries(version.entries)) {
        modules[packageName] = serve(remoteName, scope, file);
      }
    }

    return modules;
  }

  // Runs after the scoped externals, so a remote's shared mappings overwrite its scoped ones in its scope.
  function addNamedShareScopes(importMap: ImportMap): ImportMap {
    const shareScopes = ports.sharedExternalsRepo.getScopes({ includeGlobal: false });

    for (const shareScope of shareScopes) {
      const sharedExternals = ports.sharedExternalsRepo.getFromScope(shareScope);
      const cachedBefore = new Map<string, string>();
      for (const [externalName, external] of Object.entries(sharedExternals))
        cachedBefore.set(externalName, cachedFingerprint(external));

      const strict = ports.sharedExternalsRepo.scopeType(shareScope) === 'strict';
      for (const served of servedScopes(sharedExternals, strict))
        addShareScope(importMap, shareScope, served);

      for (const [externalName, external] of Object.entries(sharedExternals)) {
        if (cachedFingerprint(external) !== cachedBefore.get(externalName)) {
          ports.sharedExternalsRepo.addOrUpdate(externalName, external, shareScope);
        }
      }
    }

    return importMap;
  }

  function addShareScope(
    importMap: ImportMap,
    shareScope: string,
    sharedExternals: Record<string, SharedExternal>
  ): void {
    const index = buildServedIndex(sharedExternals);

    const claims = shareRowMappings(sharedExternals, shareScope);
    const claimedElsewhere = (externalName: string, specifier: string): Mapping | undefined => {
      const claim = claims.get(specifier);
      return claim?.external === externalName ? undefined : claim;
    };

    for (const [externalName, external] of Object.entries(sharedExternals)) {
      let override: SharedVersion | undefined | 'NOT_AVAILABLE' = undefined;

      for (const version of external.versions) {
        if (version.action === 'scope') {
          addScopeRow(importMap, shareScope, externalName, version);
          continue;
        }

        // Serve every entrypoint from one version: this one, or the override version when a
        // 'skip' is redirected elsewhere.
        let serving = version;

        if (version.action === 'skip') {
          if (!override) {
            override =
              findOverride(external, shareScope, externalName, s =>
                Boolean(claimedElsewhere(externalName, s))
              ) ?? 'NOT_AVAILABLE';
          }
          if (override !== 'NOT_AVAILABLE') {
            serving = override;
            version.remotes[0]!.cached = false;
          }
        }

        const provided = versionClaims(serving, external.servingBuild);
        const mappings: (Mapping & { packageName: string })[] = [];

        for (const [packageName, provider] of provided) {
          // The claiming external maps and marks that copy; this one only points at it.
          const claim = claimedElsewhere(externalName, packageName);
          if (claim) {
            mappings.push({ packageName, ...claim });
            continue;
          }
          const file = provider.entries[packageName]!;
          mappings.push({
            packageName,
            url: serve(provider.name, getScope(shareScope, provider.name, externalName), file),
          });
          provider.cached = true;
        }

        version.remotes.forEach(consumer => {
          const consumerScope = getScope(shareScope, consumer.name, externalName);
          // Pooling placed this remote in a subpool, so its scope names that subpool's build's files for
          // everything it imports rather than the shared source's.
          if (index && consumer.servedBy) {
            const files = index.get(consumer.servedBy);
            const servedScope = getScope(shareScope, consumer.servedBy, externalName);
            for (const specifier of Object.keys(consumer.entries)) {
              const source = files?.get(specifier);
              if (!source) continue;
              addToScope(importMap, consumerScope, {
                [specifier]: serve(consumer.servedBy, servedScope, source.file),
              });
              source.meta.cached = true;
            }
            return;
          }
          for (const m of mappings) {
            addToScope(importMap, consumerScope, { [m.packageName]: m.url });
          }
          for (const packageName of Object.keys(consumer.entries)) {
            if (provided.has(packageName)) continue;
            const claim = claimedElsewhere(externalName, packageName);
            if (claim) addToScope(importMap, consumerScope, { [packageName]: claim.url });
          }
        });
      }
    }
  }

  function addScopeRow(
    importMap: ImportMap,
    shareScope: string,
    externalName: string,
    version: SharedVersion
  ): void {
    for (const remote of version.remotes) {
      const remoteScope = getScope(shareScope, remote.name, externalName);
      for (const [packageName, file] of Object.entries(remote.entries)) {
        addToScope(importMap, remoteScope, {
          [packageName]: serve(remote.name, remoteScope, file),
        });
      }
      remote.cached = true;
    }
  }

  function cachedFingerprint(external: SharedExternal): string {
    return external.versions.map(v => v.remotes.map(r => (r.cached ? 1 : 0)).join('')).join('|');
  }

  // A skip-only external whose specifiers another external's shared version maps is served all the same.
  function findOverride(
    external: SharedExternal,
    shareScope: string,
    externalName: string,
    servedElsewhere: (specifier: string) => boolean
  ): SharedVersion | undefined {
    const sharedVersions = external.versions.filter(v => v.action === 'share');
    const scopedExternalName = `${shareScope}.${externalName}`;

    if (sharedVersions.length > 1) {
      handleMultipleSharedVersions(scopedExternalName);
    }

    const servedByClaims = () =>
      external.versions.filter(v => v.action === 'skip').every(v => shipsOnly(v, servedElsewhere));

    if (sharedVersions.length < 1 && !servedByClaims()) {
      if (config.strict.strictImportMap) {
        config.log.error(4, `[${shareScope}][${externalName}] shareScope has no override version.`);
        throw new NFError('Could not create ImportMap.');
      }
      config.log.debug(
        4,
        `[${shareScope}][${externalName}] shareScope has no override version, scoping override versions.`
      );
    }

    return sharedVersions[0];
  }

  function handleMultipleSharedVersions(scopedExternalName: string): void {
    if (config.strict.strictImportMap) {
      config.log.error(
        4,
        `[${scopedExternalName}] ShareScope external has multiple shared versions.`
      );
      throw new NFError('Could not create ImportMap.');
    }

    config.log.warn(4, `ShareScope external ${scopedExternalName} has multiple shared versions.`);
  }

  /**
   * Where a build serves a specifier from, per remote — built only when some copy carries a `servedBy`,
   * so an unpooled portfolio allocates nothing. Pool-wide rather than per-external on purpose: the
   * specifier a subpool member runs may be an *entry* of a different external of the serving build,
   * which is the whole reason coverage is keyed by specifier (see docs/version-resolver.md §"How pooling
   * resolves", "Coverage is keyed by specifier").
   */
  type ServedSource = { file: string; meta: SharedVersionMeta };

  function buildServedIndex(
    externals: Record<string, SharedExternal>
  ): Map<RemoteName, Map<string, ServedSource>> | undefined {
    let anyServed = false;
    for (const external of Object.values(externals)) {
      for (const version of external.versions) {
        if (version.remotes.some(r => r.servedBy)) anyServed = true;
      }
    }
    if (!anyServed) return undefined;

    const index = new Map<RemoteName, Map<string, ServedSource>>();
    for (const external of Object.values(externals)) {
      for (const version of external.versions) {
        for (const remote of version.remotes) {
          let own = index.get(remote.name);
          if (!own) index.set(remote.name, (own = new Map()));
          for (const [specifier, file] of Object.entries(remote.entries)) {
            if (!own.has(specifier)) own.set(specifier, { file, meta: remote });
          }
        }
      }
    }
    return index;
  }

  type Mapping = { url: string };

  // A specifier can be an entry of one external and a package of its own in another, and the first shared
  // version listing it serves every remote of the scope.
  function shareRowMappings(
    externals: Record<string, SharedExternal>,
    shareScope: string
  ): Map<Specifier, Mapping & { external: string }> {
    const mappings = new Map<Specifier, Mapping & { external: string }>();
    for (const [specifier, { external, copy }] of claimTable(Object.entries(externals))
      .shareClaims) {
      const file = copy.entries[specifier]!;
      mappings.set(specifier, {
        url: serve(copy.name, getScope(shareScope, copy.name, external), file),
        external,
      });
    }
    return mappings;
  }

  // A cross-build scope entry, held back until every global mapping is in place so that a scope which
  // would merely repeat `imports` can be dropped.
  type ServedScope = { scope: string; specifier: string; source: ServedSource; from: RemoteName };

  function collectServed(
    into: ServedScope[],
    index: Map<RemoteName, Map<string, ServedSource>>,
    shareScope: string,
    externalName: string,
    version: SharedVersion
  ): void {
    for (const consumer of version.remotes) {
      if (!consumer.servedBy) continue;
      const files = index.get(consumer.servedBy);
      const scope = getScope(shareScope, consumer.name, externalName);
      for (const specifier of Object.keys(consumer.entries)) {
        const source = files?.get(specifier);
        if (!source) {
          config.log.warn(
            4,
            `[${shareScope}][${externalName}][${consumer.name}] '${consumer.servedBy}' does not serve '${specifier}'.`
          );
          continue;
        }
        into.push({ scope, specifier, source, from: consumer.servedBy });
      }
    }
  }

  function flushServed(importMap: ImportMap, served: ServedScope[]): void {
    for (const { scope, specifier, source, from } of served) {
      const url = serve(from, getScope(GLOBAL_SCOPE, from), source.file);
      if (importMap.imports[specifier] === url) continue;
      addToScope(importMap, scope, { [specifier]: url });
      source.meta.cached = true;
    }
  }

  function addGlobalShareScope(importMap: ImportMap): ImportMap {
    const sharedExternals = ports.sharedExternalsRepo.getFromScope();
    const index = buildServedIndex(sharedExternals);
    const { claims, duplicates } = claimTable(Object.entries(sharedExternals));
    const claimed = claimsByCopy(claims);
    const served: ServedScope[] = [];
    const cachedBefore = new Map<string, string>();

    for (const [externalName, external] of Object.entries(sharedExternals)) {
      cachedBefore.set(externalName, cachedFingerprint(external));

      for (const version of external.versions) {
        if (index && version.action !== 'scope') {
          collectServed(served, index, GLOBAL_SCOPE, externalName, version);
        }
        if (version.action === 'skip') continue;
        if (version.action === 'scope') {
          addScopeRow(importMap, GLOBAL_SCOPE, externalName, version);
          continue;
        }

        if (duplicates.has(version)) {
          notifyDuplicateGlobalExternal(externalName);
          continue;
        }

        publishClaims(importMap, externalName, version, claimed);
      }
    }

    flushServed(importMap, served);

    for (const [externalName, external] of Object.entries(sharedExternals)) {
      if (cachedFingerprint(external) !== cachedBefore.get(externalName)) {
        ports.sharedExternalsRepo.addOrUpdate(externalName, external);
      }
    }

    return importMap;
  }

  function claimsByCopy(claims: Map<Specifier, Claim>): Map<SharedVersionMeta, Specifier[]> {
    const claimed = new Map<SharedVersionMeta, Specifier[]>();
    for (const [specifier, { copy }] of claims) {
      const specifiers = claimed.get(copy);
      if (specifiers) specifiers.push(specifier);
      else claimed.set(copy, [specifier]);
    }
    return claimed;
  }

  // Marks each copy that claims a specifier, so `cached` names the copies this map really
  // publishes, which the dynamic path reads as what it may call covered.
  function publishClaims(
    importMap: ImportMap,
    externalName: string,
    version: SharedVersion,
    claimed: Map<SharedVersionMeta, Specifier[]>
  ): void {
    for (const copy of version.remotes) {
      const specifiers = claimed.get(copy);
      if (!specifiers) continue;
      const scope = getScope(GLOBAL_SCOPE, copy.name, externalName);
      copy.cached = true;
      for (const specifier of specifiers) {
        const file = copy.entries[specifier]!;
        addToGlobal(importMap, { [specifier]: serve(copy.name, scope, file) });
      }
    }
  }

  function notifyDuplicateGlobalExternal(externalName: string): void {
    if (config.strict.strictImportMap) {
      config.log.error(4, `[${externalName}] Shared external has multiple shared versions.`);
      throw new NFError('Could not create ImportMap.');
    }

    config.log.warn(4, `Singleton external ${externalName} has multiple shared versions.`);
  }

  function addToScope(importMap: ImportMap, scope: string, imports: Imports): void {
    if (!importMap.scopes) importMap.scopes = {};
    if (!importMap.scopes[scope]) importMap.scopes[scope] = {};
    importMap.scopes[scope] = Object.assign(importMap.scopes[scope], imports);
  }
  function addToGlobal(importMap: ImportMap, imports: Imports): void {
    importMap.imports = Object.assign(importMap.imports, imports);
  }

  /**
   * Step 4.4: Added the remote-modules (into the global scope).
   * @param importMap
   * @returns
   */
  function addRemoteInfos(importMap: ImportMap): void {
    const remotes = ports.remoteInfoRepo.getAll();
    let copies: Map<RemoteName, SharedVersionMeta[]> | undefined;

    for (const [remoteName, remote] of Object.entries(remotes)) {
      addRemoteExposedModules(importMap, remoteName, remote);
      addChunkImports(importMap, remote);
      if (!remote.integrity) continue;
      copies ??= sharedCopies();
      const served = servedFiles.get(remoteName);
      const isServed = (file: string) => served?.has(file) ?? false;
      addIntegrity(importMap, remote, unservedEntries(copies.get(remoteName) ?? [], isServed));
    }
  }

  function sharedCopies(): Map<RemoteName, SharedVersionMeta[]> {
    const copies = new Map<RemoteName, SharedVersionMeta[]>();
    for (const shareScope of ports.sharedExternalsRepo.getScopes())
      for (const external of Object.values(ports.sharedExternalsRepo.getFromScope(shareScope)))
        for (const version of external.versions)
          for (const copy of version.remotes) {
            const own = copies.get(copy.name);
            if (own) own.push(copy);
            else copies.set(copy.name, [copy]);
          }
    return copies;
  }

  // The only way a remote's file gets its URL here: a shared entry that is mapped without being recorded would lose
  // its integrity row.
  function serve(remoteName: RemoteName, scope: string, file: string): string {
    let files = servedFiles.get(remoteName);
    if (!files) servedFiles.set(remoteName, (files = new Set()));
    files.add(file);
    return _path.join(scope, file);
  }

  function addRemoteExposedModules(
    importMap: ImportMap,
    remoteName: string,
    remote: RemoteInfo
  ): void {
    for (const exposed of remote.exposes) {
      const moduleName = _path.join(remoteName, exposed.moduleName);
      const moduleUrl = serve(remoteName, remote.scopeUrl, exposed.file);
      importMap.imports[moduleName] = moduleUrl;
    }
  }

  function getScope(ctx: string, remoteName: RemoteName, externalName?: string) {
    return ports.remoteInfoRepo
      .tryGet(remoteName)
      .map(remote => remote.scopeUrl)
      .orThrow(() => {
        if (externalName) {
          config.log.error(
            4,
            `[${ctx}][${externalName}][${remoteName}] Remote name not found in cache.`
          );
        } else {
          config.log.error(4, `[${ctx}][${remoteName}] Remote name not found in cache.`);
        }

        return new NFError('Could not create ImportMap.');
      });
  }
}

function shipsOnly(version: SharedVersion, served: (specifier: Specifier) => boolean): boolean {
  let only = true;
  forEachVersionEntry(version, undefined, specifier => {
    only &&= served(specifier);
  });
  return only;
}

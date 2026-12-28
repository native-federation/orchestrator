import {
  type RemoteEntry,
  type RemoteName,
  type SharedExternal,
  type DenseSharedInfo,
  type SharedVersion,
  type SharedVersionMeta,
} from 'lib/core/1.domain';
import { toHashRows } from 'lib/core/1.domain/remote/hash-rows';
import type { DrivingContract } from '../driving-ports/driving.contract';
import type { LoggingConfig } from '../config/log.contract';
import type { ModeConfig } from 'lib/core/2.app/config/mode.contract';
import { NFError } from 'lib/core/native-federation.error';
import * as _path from 'lib/utils/path';

function eagerChunksOf(
  { chunks }: RemoteEntry,
  { packageName, preload }: DenseSharedInfo
): string[] | undefined {
  if (!preload) return undefined;
  // Every row: a 4.x build can split one package over two bundles.
  // A transform may have set `chunks` or a row to null.
  const eager = Object.values(chunks ?? {}).flatMap(row =>
    row?.packages?.includes(packageName) ? (row.eager ?? []) : []
  );
  return eager.length > 0 ? eager : undefined;
}

export type StoreRemoteEntry = (
  remoteEntry: RemoteEntry,
  onSharedExternal: SharedExternalHandler
) => void;

export type RemoveCachedRemoteEntries = (remoteNames: ReadonlySet<RemoteName>) => void;

// Kept out of `storeRemoteEntry`: `removeFromAllScopes` traverses the whole shared-externals graph, so each
// caller evicts its whole set at once.
export function createRemoveCachedRemoteEntries(
  ports: Pick<DrivingContract, 'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo'>
): RemoveCachedRemoteEntries {
  return remoteNames => {
    if (remoteNames.size === 0) return;

    for (const remoteName of remoteNames) {
      ports.remoteInfoRepo.remove(remoteName);
      ports.scopedExternalsRepo.remove(remoteName);
    }
    ports.sharedExternalsRepo.removeFromAllScopes(remoteNames);
  };
}

export type SharedExternalHandler = (
  remoteEntry: RemoteEntry,
  external: DenseSharedInfo,
  ctx: SharedExternalContext
) => void;

export type SharedExternalContext = {
  tag: string;
  remote: SharedVersionMeta;
  readRecord: () => SharedExternal;
  scopeType: 'global' | 'strict' | 'shareScope';
  assertSameVersionCompatibility: (matchingVersion: SharedVersion) => void;
  write: () => void;
};

// Shared by the init and dynamic storage steps, which must stay separate (docs/version-resolver.md "Dynamic
// Init"): if a change needs a flag here to serve only one caller, inline this back into the steps instead.
// Every entry is merged additively; evicting an overridden remote is the caller's job.
export function createStoreRemoteEntry(
  config: LoggingConfig & ModeConfig,
  ports: Pick<
    DrivingContract,
    'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo' | 'versionCheck'
  >,
  logStep: number
): StoreRemoteEntry {
  return (remoteEntry, onSharedExternal) => {
    addRemoteInfoToStorage(remoteEntry);
    addExternalsToStorage(remoteEntry, onSharedExternal);
  };

  function addRemoteInfoToStorage(remoteEntry: RemoteEntry): void {
    const {
      name,
      url,
      remoteEntryUrl,
      version,
      exposes,
      integrity,
      chunkImports,
      chunks,
      importGraph,
    } = remoteEntry;
    ports.remoteInfoRepo.addOrUpdate(name, {
      remoteEntryUrl,
      scopeUrl: _path.getScope(url),
      ...(version ? { version } : {}),
      exposes: exposes.map(({ key, outFileName }) => ({
        moduleName: key,
        file: outFileName,
        eagerChunks: chunks?.['exposed']?.exposes?.[key],
      })),
      ...(integrity ? { integrity: toHashRows(remoteEntry) } : {}),
      ...(chunkImports ? { chunkImports } : {}),
      ...(importGraph ? { importGraph } : {}),
    });
  }

  function addExternalsToStorage(
    remoteEntry: RemoteEntry,
    onSharedExternal: SharedExternalHandler
  ): void {
    remoteEntry.shared.forEach(external => {
      const tag = resolveVersion(remoteEntry, external);
      if (tag === null) return;

      if (external.singleton) {
        if (
          external.requiredVersion &&
          !ports.versionCheck.isCompatible(tag, external.requiredVersion)
        )
          config.log.warn(
            logStep,
            `[${remoteEntry.name}][${external.packageName}] requiredVersion '${external.requiredVersion}' excludes its own version '${tag}'; '${tag}' is still accepted for it.`
          );
        onSharedExternal(remoteEntry, external, sharedExternalContext(remoteEntry, external, tag));
      } else {
        addScopedExternal(remoteEntry, external, tag);
      }
    });
  }

  function addScopedExternal(
    remoteEntry: RemoteEntry,
    sharedInfo: DenseSharedInfo,
    tag: string
  ): void {
    const { packageName, entries } = sharedInfo;
    ports.scopedExternalsRepo.addExternal(remoteEntry.name, packageName, {
      tag,
      eagerChunks: eagerChunksOf(remoteEntry, sharedInfo),
      entries,
      ...(sharedInfo.preload ? { preload: true as const } : {}),
    });
  }

  function resolveVersion(remoteEntry: RemoteEntry, external: DenseSharedInfo): string | null {
    if (external.version && ports.versionCheck.isValidSemver(external.version)) {
      return external.version;
    }

    const errorMsg = `[${remoteEntry.name}][${external.packageName}] Version '${external.version}' is not a valid version.`;
    if (config.strict.strictExternalVersion) {
      config.log.error(logStep, errorMsg);
      throw new NFError(`Could not process remote '${remoteEntry.name}'`);
    }
    if (config.profile.skipInvalidExternalVersions) {
      config.log.warn(logStep, `${errorMsg} Skipping external.`);
      return null;
    }
    config.log.warn(logStep, errorMsg);
    return ports.versionCheck.smallestVersion(external.requiredVersion);
  }

  function sharedExternalContext(
    remoteEntry: RemoteEntry,
    sharedInfo: DenseSharedInfo,
    tag: string
  ): SharedExternalContext {
    const scopeType = ports.sharedExternalsRepo.scopeType(sharedInfo.shareScope);

    const remote: SharedVersionMeta = {
      name: remoteEntry.name,
      eagerChunks: eagerChunksOf(remoteEntry, sharedInfo),
      strictVersion: sharedInfo.strictVersion,
      cached: false,
      requiredVersion: scopeType === 'strict' ? tag : sharedInfo.requiredVersion || tag,
      ...(sharedInfo.pool?.trim() ? { pool: sharedInfo.pool } : {}),
      entries: sharedInfo.entries,
      ...(sharedInfo.preload ? { preload: true as const } : {}),
      ...(sharedInfo.dev ? { dev: true as const } : {}),
    };

    // Read on first use: a runtime load stores its copies only after deciding them all, and a broken entry may
    // list one package twice.
    let stored: SharedExternal | undefined;
    const readRecord = (): SharedExternal =>
      (stored ??= ports.sharedExternalsRepo
        .tryGet(sharedInfo.packageName, sharedInfo.shareScope)
        .get() ?? { dirty: false, versions: [] });

    return {
      tag,
      remote,
      readRecord,
      scopeType,
      assertSameVersionCompatibility(matchingVersion: SharedVersion): void {
        if (!remote.strictVersion) return;
        if (matchingVersion.remotes[0]!.requiredVersion === remote.requiredVersion) return;

        const errorMsg = `[${remoteEntry.name}][${sharedInfo.packageName}@${
          sharedInfo.version
        }] Required version-range '${
          remote.requiredVersion
        }' does not match cached version-range '${matchingVersion.remotes[0]!.requiredVersion}'`;

        if (config.strict.strictExternalSameVersionCompatibility) {
          config.log.error(logStep, errorMsg);
          throw new NFError(`Could not process remote '${remoteEntry.name}'`);
        }
        config.log.warn(logStep, errorMsg);
      },
      write(): void {
        ports.sharedExternalsRepo.addOrUpdate(
          sharedInfo.packageName,
          {
            ...readRecord(),
            versions: readRecord().versions.sort((a, b) =>
              ports.versionCheck.compare(b.tag, a.tag)
            ),
          },
          sharedInfo.shareScope
        );
      },
    };
  }
}

import type { DeepReadonly } from 'lib/utils/deep-readonly';
import type {
  ExternalName,
  RemoteName,
  SharedVersion,
  SharedVersionMeta,
  VersionName,
} from 'lib/core/1.domain';
import {
  type PackageOf,
  type Specifier,
  SpecifierTags,
} from 'lib/core/1.domain/externals/specifier';
import type { PoolMember } from './membership';

// Keyed by specifier so builds that split one package into different records compare.

export type Copy = {
  member: ExternalName;
  tag: VersionName;
  requiredVersion: string;
  strict: boolean;
  // Basis precedence puts the host's own copy first on a `host: true` version.
  host: boolean;
  specifiers: Specifier[];
};

export type Build = {
  owner: RemoteName;
  tags: SpecifierTags;
  tagByMember: Map<ExternalName, VersionName>;
  host: boolean;
};

export function copiesByRemote(members: readonly PoolMember[]): Map<RemoteName, Copy[]> {
  const shipped = new Map<RemoteName, Copy[]>();
  for (const member of members)
    for (const [remote, { version, meta }] of recordsByRemote(member)) {
      let copies = shipped.get(remote);
      if (!copies) shipped.set(remote, (copies = []));
      copies.push({
        member: member.name,
        tag: version.tag,
        requiredVersion: meta.requiredVersion,
        strict: meta.strictVersion,
        host: version.host && meta === version.remotes[0],
        specifiers: Object.keys(meta.entries),
      });
    }
  return shipped;
}

// One record the remote ships for the member, with the row it sits in.
export type RemoteRecord = DeepReadonly<{ version: SharedVersion; meta: SharedVersionMeta }>;

// A build ships a member in one record, so a second one is a record it cannot produce: the first wins whole.
export function recordsByRemote(member: PoolMember): Map<RemoteName, RemoteRecord> {
  const records = new Map<RemoteName, RemoteRecord>();
  for (const version of member.external.versions)
    for (const meta of version.remotes)
      if (!records.has(meta.name)) records.set(meta.name, { version, meta });
  return records;
}

export const specifierCount = (copies: readonly Copy[]): number =>
  copies.reduce((n, copy) => n + copy.specifiers.length, 0);

export function buildOf(owner: RemoteName, copies: readonly Copy[], packageOf: PackageOf): Build {
  const tags = new SpecifierTags(packageOf);
  const tagByMember = new Map<ExternalName, VersionName>();
  for (const copy of copies) {
    for (const specifier of copy.specifiers)
      if (!tags.has(specifier)) tags.set(specifier, copy.tag);
    tagByMember.set(copy.member, copy.tag);
  }
  return { owner, tags, tagByMember, host: copies.some(c => c.host) };
}

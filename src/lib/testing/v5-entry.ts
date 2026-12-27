import type {
  BundleChunks,
  DenseSharedInfo,
  ExposesInfo,
  FederationInfo,
} from '@softarc/native-federation/domain';

// JSON imports hide wire drift from `tsc`: each key list below must name exactly the keys of core's type, or
// this file stops compiling, so a changed core wire is noticed here.
export function checkV5Entry(entry: object): string[] {
  const problems: string[] = [];
  const raw = entry as Record<string, unknown>;
  const unknownKeys = (where: string, value: object, known: Record<string, true>) => {
    for (const key of Object.keys(value))
      if (!(key in known)) problems.push(`${where}: unknown key '${key}'`);
  };
  const chunkImports = raw.chunkImports as Record<string, unknown> | undefined;
  const bareFiles = new Set(Object.values(chunkImports ?? {}));
  const checkFiles = (where: string, list: string, files: unknown) => {
    if (files === undefined) return;
    if (!Array.isArray(files) || files.some(file => typeof file !== 'string'))
      return void problems.push(`${where}: ${list} is not a list of files`);
    if (files.length === 0) problems.push(`${where}: empty ${list}`);
    files.forEach((file: string, i) => {
      if (i > 0 && file <= files[i - 1])
        problems.push(`${where}: ${list} is not sorted at ${file}`);
      // A build imports its chunks either all by bare names or all as `./<file>`, from one folder.
      if (chunkImports && list !== 'other' && !bareFiles.has(file))
        problems.push(`${where}: ${file} is not in chunkImports`);
      if (!chunkImports && file.includes('/')) problems.push(`${where}: ${file} is in a folder`);
    });
  };

  if (chunkImports && Object.keys(chunkImports).length === 0) problems.push('empty chunkImports');
  for (const [specifier, file] of Object.entries(chunkImports ?? {})) {
    if (/^\.{0,2}\//.test(specifier)) problems.push(`chunkImports['${specifier}'] is not bare`);
    if (typeof file !== 'string')
      problems.push(`chunkImports['${specifier}'] is ${JSON.stringify(file)}`);
  }
  if (raw.$version !== 'v5') problems.push(`$version is ${String(raw.$version)}`);
  unknownKeys('entry', raw, ENTRY_KEYS);

  const packages = new Set<string>();
  ((raw.shared ?? []) as Record<string, unknown>[]).forEach((record, i) => {
    const where = `shared[${i}] ${String(record.packageName)}`;
    unknownKeys(where, record, SHARED_KEYS);
    if (!record.entries) problems.push(`${where}: no entries`);
    const pkg = `${String(record.packageName)}|${String(record.shareScope)}`;
    if (packages.has(pkg)) problems.push(`${where}: a second record of the package`);
    packages.add(pkg);
  });

  ((raw.exposes ?? []) as Record<string, unknown>[]).forEach((exposed, i) => {
    const where = `exposes[${i}] ${String(exposed.key)}`;
    unknownKeys(where, exposed, EXPOSES_KEYS);
  });

  const shipped = new Set(((raw.shared ?? []) as DenseSharedInfo[]).map(s => s.packageName));
  const modules = new Set(((raw.exposes ?? []) as ExposesInfo[]).map(e => e.key));
  for (const [name, row] of Object.entries((raw.chunks ?? {}) as Record<string, object>)) {
    const where = `chunks['${name}']`;
    const { packages, eager, other, exposes } = row as Record<string, unknown>;
    unknownKeys(where, row, CHUNKS_KEYS);
    if (name === 'exposed' && packages) problems.push(`${where}: has packages`);
    if (name !== 'exposed' && !packages) problems.push(`${where}: no packages`);
    for (const pkg of (packages ?? []) as string[])
      if (!shipped.has(pkg)) problems.push(`${where}: '${pkg}' is not in shared`);
    for (const key of Object.keys(exposes ?? {}))
      if (!modules.has(key)) problems.push(`${where}: '${key}' is not in exposes`);
    checkFiles(where, 'eager', eager);
    checkFiles(where, 'other', other);
    for (const [key, files] of Object.entries(exposes ?? {}))
      checkFiles(`${where} ${key}`, 'exposes', files);
  }

  return problems;
}

const ENTRY_KEYS = {
  $version: true,
  name: true,
  version: true,
  exposes: true,
  shared: true,
  chunks: true,
  integrity: true,
  chunkImports: true,
  buildNotificationsEndpoint: true,
  importGraph: true,
} satisfies Record<keyof FederationInfo, true>;

const SHARED_KEYS = {
  singleton: true,
  strictVersion: true,
  requiredVersion: true,
  version: true,
  packageName: true,
  shareScope: true,
  pool: true,
  preload: true,
  dev: true,
  entries: true,
} satisfies Record<keyof DenseSharedInfo, true>;

const EXPOSES_KEYS = {
  key: true,
  outFileName: true,
  element: true,
  dev: true,
} satisfies Record<keyof ExposesInfo, true>;

const CHUNKS_KEYS = {
  packages: true,
  eager: true,
  other: true,
  exposes: true,
} satisfies Record<keyof BundleChunks, true>;

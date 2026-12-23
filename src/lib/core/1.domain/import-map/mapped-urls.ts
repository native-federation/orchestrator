import type { ImportMap } from './import-map.contract';

export const mappedUrls = (importMap: ImportMap): Set<string> =>
  new Set([
    ...Object.values(importMap.imports),
    ...Object.values(importMap.scopes ?? {}).flatMap(scope => Object.values(scope)),
  ]);

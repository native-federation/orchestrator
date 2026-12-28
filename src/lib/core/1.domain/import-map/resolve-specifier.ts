import type { ImportMap, Imports } from './import-map.contract';

export type GivenMap = { importMap: ImportMap; base: string };

type Rule = { scope: string; names: Imports; base: string };

const covers = (scope: string, fromUrl: string): boolean =>
  scope === '' || scope === fromUrl || (scope.endsWith('/') && fromUrl.startsWith(scope));

const absolute = (specifier: string, base?: string): string => {
  try {
    return new URL(specifier, base).href;
  } catch {
    return specifier;
  }
};

// As a browser resolves: the longest scope that knows the name, then `imports`; the first map given wins.
export function createSpecifierResolver(
  maps: GivenMap[]
): (specifier: string, fromUrl: string) => string {
  const rules = maps
    .flatMap(({ importMap, base }): Rule[] => [
      { scope: '', names: importMap.imports, base },
      ...Object.entries(importMap.scopes ?? {}).map(([scope, names]) => ({
        scope: new URL(scope, base).href,
        names,
        base,
      })),
    ])
    .sort((a, b) => b.scope.length - a.scope.length);

  return (specifier, fromUrl) => {
    if (/^\.{0,2}\//.test(specifier)) return absolute(specifier, fromUrl);
    const rule = rules.find(
      ({ scope, names }) => covers(scope, fromUrl) && Object.hasOwn(names, specifier)
    );
    return absolute(rule?.names[specifier] ?? specifier, rule?.base);
  };
}

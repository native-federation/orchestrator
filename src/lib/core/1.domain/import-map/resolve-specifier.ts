import type { ImportMap, Imports } from './import-map.contract';

export type GivenMap = { importMap: ImportMap; base?: string };

type Rule = { scope: string; names: Imports; base?: string };

const covers = (scope: string, fromUrl: string): boolean =>
  scope === '' || scope === fromUrl || (scope.endsWith('/') && fromUrl.startsWith(scope));

const isRelative = (specifier: string): boolean => /^\.{0,2}\//.test(specifier);

export const parseUrl = (url: string, base?: string): string | undefined => {
  try {
    return new URL(url, base).href;
  } catch {
    return undefined;
  }
};

// As a browser resolves: the longest scope that knows the name, then `imports`; the first map given wins.
export function createSpecifierResolver(
  maps: GivenMap[]
): (specifier: string, fromUrl: string) => string {
  const rules = maps
    .flatMap(({ importMap, base }): Rule[] => [
      { scope: '', names: importMap.imports, base },
      ...Object.entries(importMap.scopes ?? {}).flatMap(([key, names]) => {
        const scope = parseUrl(key, base);
        return scope ? [{ scope, names, base }] : [];
      }),
    ])
    .sort((a, b) => b.scope.length - a.scope.length);

  return (specifier, fromUrl) => {
    if (isRelative(specifier)) return parseUrl(specifier, fromUrl) ?? specifier;
    const rule = rules.find(
      ({ scope, names }) => covers(scope, fromUrl) && Object.hasOwn(names, specifier)
    );
    if (!rule) return parseUrl(specifier) ?? specifier;
    // A browser blocks a name whose address is bare, such as `mfe/core.js`.
    const address: unknown = rule.names[specifier];
    if (typeof address !== 'string') return specifier;
    return parseUrl(address, isRelative(address) ? rule.base : undefined) ?? specifier;
  };
}

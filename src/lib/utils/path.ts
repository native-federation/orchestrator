function join(pathA: string, pathB: string): string {
  const base = pathA.endsWith('/') ? pathA : pathA + '/';
  return base + (pathB.startsWith('/') ? pathB.slice(1) : pathB);
}

function getScope(path: string) {
  if (!path) return '';

  const parts = path.split('/');

  if (parts[parts.length - 1] === '' || parts[parts.length - 1]!.includes('.')) {
    parts.pop();
  }
  if (parts.length < 1) return '';

  // One join: V8 serializes the whole cache slower when it holds a concatenated string.
  return [...parts, ''].join('/');
}

export { join, getScope };

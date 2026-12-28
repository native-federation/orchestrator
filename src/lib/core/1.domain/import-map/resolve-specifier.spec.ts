import { createSpecifierResolver } from './resolve-specifier';
import type { ImportMap } from './import-map.contract';

const BASE = 'http://page/shell/index.html';
const resolver = (...maps: Partial<ImportMap>[]) =>
  createSpecifierResolver(maps.map(map => ({ importMap: { imports: {}, ...map }, base: BASE })));

describe('createSpecifierResolver', () => {
  it('prefers the longest scope that knows the name', () => {
    const resolve = resolver({
      imports: { x: 'http://g/x.js', y: 'http://g/y.js', z: 'http://g/z.js' },
      scopes: {
        'http://a/': { x: 'http://a/x.js', y: 'http://a/y.js' },
        'http://a/deep/': { x: 'http://a/deep/x.js' },
      },
    });

    expect(resolve('x', 'http://a/deep/f.js')).toBe('http://a/deep/x.js');
    expect(resolve('y', 'http://a/deep/f.js')).toBe('http://a/y.js');
    expect(resolve('z', 'http://a/deep/f.js')).toBe('http://g/z.js');
    expect(resolve('x', 'http://b/f.js')).toBe('http://g/x.js');
  });

  it('returns a name nothing maps as it is', () => {
    const resolve = resolver({ imports: { x: 'http://g/x.js' }, scopes: { 'http://a/': {} } });

    for (const name of ['unknown', 'constructor', '__proto__', 'node:fs', 'x/sub'])
      expect(resolve(name, 'http://a/f.js')).toBe(name);
  });

  it('resolves relative and url specifiers against the importing file', () => {
    const resolve = resolver({ imports: { './c.js': 'http://wrong/c.js' } });

    expect(resolve('./c.js', 'http://a/deep/f.js')).toBe('http://a/deep/c.js');
    expect(resolve('../c.js', 'http://a/deep/f.js')).toBe('http://a/c.js');
    expect(resolve('/c.js', 'http://a/deep/f.js')).toBe('http://a/c.js');
    expect(resolve('//b/c.js', 'http://a/deep/f.js')).toBe('http://b/c.js');
    expect(resolve('http://b/x/../c.js', 'http://a/deep/f.js')).toBe('http://b/c.js');
  });

  it('lets the first map win, per scope and in `imports`', () => {
    const resolve = resolver(
      { imports: { x: 'http://one/x.js' }, scopes: { 'http://a/': { y: 'http://one/y.js' } } },
      {
        imports: { x: 'http://two/x.js', z: 'http://two/z.js' },
        scopes: { 'http://a/': { y: 'http://two/y.js', w: 'http://two/w.js' } },
      }
    );

    expect(resolve('x', 'http://a/f.js')).toBe('http://one/x.js');
    expect(resolve('y', 'http://a/f.js')).toBe('http://one/y.js');
    expect(resolve('z', 'http://a/f.js')).toBe('http://two/z.js');
    expect(resolve('w', 'http://a/f.js')).toBe('http://two/w.js');
  });

  it('reads relative scopes and targets against the base of their own map', () => {
    const map = { imports: { x: './x.js' }, scopes: { './a/': { y: './a/y.js' } } };
    const resolve = createSpecifierResolver([
      { importMap: map, base: BASE },
      {
        importMap: { imports: { z: './z.js' }, scopes: { './a/': { w: './a/w.js' } } },
        base: 'http://page/shell/orders/12',
      },
    ]);

    expect(resolve('x', 'http://page/shell/a/f.js')).toBe('http://page/shell/x.js');
    expect(resolve('y', 'http://page/shell/a/f.js')).toBe('http://page/shell/a/y.js');
    expect(resolve('w', 'http://page/shell/a/f.js')).toBe('w');
    expect(resolve('w', 'http://page/shell/orders/a/f.js')).toBe('http://page/shell/orders/a/w.js');
    expect(resolve('z', 'http://page/shell/a/f.js')).toBe('http://page/shell/orders/z.js');
  });

  // Only a scope that ends in a slash is a prefix, as in a browser.
  it('matches a scope without a trailing slash exactly', () => {
    const resolve = resolver({ scopes: { 'http://a/f.js': { x: 'http://a/x.js' } } });

    expect(resolve('x', 'http://a/f.js')).toBe('http://a/x.js');
    expect(resolve('x', 'http://a/f.js2')).toBe('x');
  });

  // The browser stores null for these, which blocks the name.
  it.each(['mfe/core.js', '', null, 7])('leaves a name mapped to %j as it is', address => {
    const names = { x: address } as unknown as Record<string, string>;
    const resolve = resolver({ imports: { x: 'http://g/x.js' }, scopes: { 'http://a/': names } });

    expect(resolve('x', 'http://a/f.js')).toBe('x');
  });

  it('ignores a scope that is no url', () => {
    const resolve = resolver({
      scopes: { 'http://': { x: '/bad.js' }, 'http://a/': { x: '/x.js' } },
    });

    expect(resolve('x', 'http://a/f.js')).toBe('http://page/x.js');
  });

  it('sees a scope of its own for the folder itself', () => {
    const resolve = resolver({ scopes: { 'http://a/': { x: 'http://a/x.js' } } });

    expect(resolve('x', 'http://a/')).toBe('http://a/x.js');
  });
});

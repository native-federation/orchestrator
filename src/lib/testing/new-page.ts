import { IMPORT_MAP_MARK } from 'lib/core/3.adapters/browser/browser';

// A spec file keeps one global object, so an init that stands for another page has to forget the map of the last.
export const newPage = (): void => void Reflect.deleteProperty(globalThis, IMPORT_MAP_MARK);

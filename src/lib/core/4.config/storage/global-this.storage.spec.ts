import { RemoteInfo } from 'lib/core/1.domain/remote/remote-info.contract';
import { globalThisStorageEntry } from './global-this.storage';
import { StorageEntry, StorageEntryHandler } from 'lib/core/2.app/config/storage.contract';
import { mockRemoteInfo_MFE1 } from 'lib/testing/domain/remote-info/remote-info.mock';

describe('globalThisStorageEntry', () => {
  let storageEntryHandler: StorageEntryHandler;

  beforeEach(() => {
    delete (globalThis as any)['namespace'];
    storageEntryHandler = globalThisStorageEntry('namespace');
  });

  it('creates an empty namespace if it does not exist', () => {
    const entry = storageEntryHandler('remotes', { 'team/mfe1': mockRemoteInfo_MFE1() });

    expect((globalThis as any)['namespace']).toEqual({});
    expect(entry.get()).toEqual({ 'team/mfe1': mockRemoteInfo_MFE1() });
  });

  it('only writes the key once a value is set', () => {
    const entry = storageEntryHandler('remotes', { 'team/mfe1': mockRemoteInfo_MFE1() });

    entry.set({ 'team/mfe1': mockRemoteInfo_MFE1() });

    expect((globalThis as any)['namespace']).toEqual({
      remotes: JSON.stringify({ 'team/mfe1': mockRemoteInfo_MFE1() }),
    });
  });

  // Orchestrator 4 and earlier 5.0 prereleases keep objects under the same keys.
  it('returns an object another orchestrator build left under the key as it is', () => {
    const left = { 'team/mfe1': { ...mockRemoteInfo_MFE1(), extra: undefined } };
    (globalThis as any)['namespace'] = { remotes: left };

    const result = storageEntryHandler<typeof left>('remotes', {} as typeof left).get();

    expect(result).toStrictEqual(left);
    expect(result).not.toBe(left);
    expect(result!['team/mfe1']).not.toBe(left['team/mfe1']);
  });

  describe('get', () => {
    let entry: StorageEntry<{ 'team/mfe1': RemoteInfo }>;

    beforeEach(() => {
      entry = storageEntryHandler('remotes', { 'team/mfe1': mockRemoteInfo_MFE1() });
    });

    it('get should return the fallback value', () => {
      const expected = { 'team/mfe1': mockRemoteInfo_MFE1() };
      expect(entry.get()).toEqual(expected);
    });
  });

  describe('set', () => {
    it('set stores value in globalThis namespace', () => {
      const entry = storageEntryHandler<Record<string, RemoteInfo>>('remotes', {
        'team/mfe1': mockRemoteInfo_MFE1(),
      });
      const expected = { 'team/mfe2': mockRemoteInfo_MFE1() };

      entry.set({ 'team/mfe2': mockRemoteInfo_MFE1() });

      expect(entry.get()).toEqual(expected);
    });

    it('not allow any mutations', () => {
      const entry = storageEntryHandler('remotes', { 'team/mfe1': mockRemoteInfo_MFE1() });
      const newEntry = { 'team/mfe2': mockRemoteInfo_MFE1() } as any;
      entry.set(newEntry);

      newEntry['MALICOUS_INJECT'] = 'BAD_SCRIPT.js';

      expect(entry.get()).toEqual({ 'team/mfe2': mockRemoteInfo_MFE1() });
    });
  });

  describe('clear', () => {
    it('clears the entry back to the initialValue', () => {
      (globalThis as any)['namespace'] = {};
      (globalThis as any)['namespace']['remotes'] = { 'team/mfe1': mockRemoteInfo_MFE1() };

      const entry = storageEntryHandler<Record<string, RemoteInfo>>('remotes', {});

      expect(entry.get()).toEqual({ 'team/mfe1': mockRemoteInfo_MFE1() });

      entry.clear();

      expect(entry.get()).toEqual({});
    });
  });
});

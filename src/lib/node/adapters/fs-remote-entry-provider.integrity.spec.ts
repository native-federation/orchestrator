/**
 * @vitest-environment node
 */
import type { Mock } from 'vitest';
import { createFsRemoteEntryProvider } from './fs-remote-entry-provider';
import { NFError } from 'lib/core/native-federation.error';
import { readSourceBytes } from 'lib/node/utils/read-source';
import { verifyIntegrity } from 'lib/utils/integrity';
import { mockConfig } from 'lib/testing/config.mock';

vi.mock('lib/node/utils/read-source', () => ({
  readSourceBytes: vi.fn(),
}));

vi.mock('lib/utils/integrity', () => ({
  verifyIntegrity: vi.fn(),
}));

describe('createFsRemoteEntryProvider (integrity)', () => {
  const readBytes = readSourceBytes as Mock;
  const verify = verifyIntegrity as Mock;

  beforeEach(() => {
    readBytes.mockReset();
    verify.mockReset();
  });

  it('verifies integrity when supplied', async () => {
    const bytes = new TextEncoder().encode('{"$version":"v5","name":"r"}').buffer;
    readBytes.mockResolvedValue(bytes);
    verify.mockResolvedValue(undefined);

    await createFsRemoteEntryProvider(mockConfig()).provide('/r.json', { integrity: 'sha512-abc' });

    expect(verify).toHaveBeenCalledWith(bytes, 'sha512-abc');
  });

  it('skips integrity when not supplied', async () => {
    readBytes.mockResolvedValue(new TextEncoder().encode('{"$version":"v5","name":"r"}').buffer);

    await createFsRemoteEntryProvider(mockConfig()).provide('/r.json');

    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects with NFError when integrity fails', async () => {
    readBytes.mockResolvedValue(new TextEncoder().encode('{"$version":"v5","name":"r"}').buffer);
    verify.mockRejectedValue(new Error('Integrity mismatch'));

    await expect(
      createFsRemoteEntryProvider(mockConfig()).provide('/r.json', { integrity: 'sha256-x' })
    ).rejects.toEqual(new NFError("Read of '/r.json' returned Integrity mismatch"));
  });

  // The gate runs after verifyIntegrity, so an old entry with bad bytes fails on its bytes, with the prefix.
  it('checks integrity before the $version gate', async () => {
    readBytes.mockResolvedValue(new TextEncoder().encode('{"name":"r"}').buffer);
    verify.mockRejectedValue(new Error('Integrity mismatch'));

    await expect(
      createFsRemoteEntryProvider(mockConfig()).provide('/r.json', { integrity: 'sha256-x' })
    ).rejects.toEqual(new NFError("Read of '/r.json' returned Integrity mismatch"));
  });
});

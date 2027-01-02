/**
 * @vitest-environment node
 */
import type { Mock } from 'vitest';
import { createFsManifestProvider } from './fs-manifest-provider';
import { NFError } from 'lib/core/native-federation.error';
import { mockConfig } from 'lib/testing/config.mock';
import { readSourceBytes } from 'lib/node/utils/read-source';
import { verifyIntegrity } from 'lib/utils/integrity';

vi.mock('lib/node/utils/read-source', () => ({
  readSourceBytes: vi.fn(),
}));

vi.mock('lib/utils/integrity', () => ({
  verifyIntegrity: vi.fn(),
}));

describe('createFsManifestProvider (integrity)', () => {
  const readBytes = readSourceBytes as Mock;
  const verify = verifyIntegrity as Mock;

  beforeEach(() => {
    readBytes.mockReset();
    verify.mockReset();
  });

  it('verifies integrity before parsing when an integrity hash is supplied', async () => {
    const bytes = new TextEncoder().encode('{"a":"http://x"}').buffer;
    readBytes.mockResolvedValue(bytes);
    verify.mockResolvedValue(undefined);

    const result = await createFsManifestProvider(mockConfig()).provide('/tmp/manifest.json', {
      integrity: 'sha256-deadbeef',
    });

    expect(verify).toHaveBeenCalledWith(bytes, 'sha256-deadbeef');
    expect(result).toEqual({ a: 'http://x' });
  });

  it('skips integrity verification when no hash is supplied', async () => {
    readBytes.mockResolvedValue(new TextEncoder().encode('{}').buffer);

    await createFsManifestProvider(mockConfig()).provide('/tmp/manifest.json');

    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects when integrity verification fails', async () => {
    readBytes.mockResolvedValue(new TextEncoder().encode('{}').buffer);
    verify.mockRejectedValue(new Error('Integrity mismatch: expected X, got Y'));

    await expect(
      createFsManifestProvider(mockConfig()).provide('/tmp/m.json', { integrity: 'sha256-x' })
    ).rejects.toEqual(
      new NFError("Read of '/tmp/m.json' returned Integrity mismatch: expected X, got Y")
    );
  });
});

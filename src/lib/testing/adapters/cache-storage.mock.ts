import type { Mocked } from 'vitest';
import type { ForCacheStorage } from 'lib/core/2.app/driving-ports/for-cache-storage.port';

export const mockCacheStorage = (): Mocked<ForCacheStorage> => ({
  commit: vi.fn(),
  rollback: vi.fn(),
  startCold: vi.fn(() => []),
});

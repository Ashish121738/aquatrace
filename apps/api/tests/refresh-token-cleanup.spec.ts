import { describe, expect, it, vi } from 'vitest';
import { RefreshTokenCleanupService } from '../src/auth/refresh-token-cleanup.service';
import type { StructuredLoggerService } from '../src/common/observability/structured-logger.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const BASE_ENV = {
  NODE_ENV: 'production' as const,
  REFRESH_TOKEN_CLEANUP_RETENTION_DAYS: 7,
  REFRESH_TOKEN_CLEANUP_INTERVAL_MS: 3600000,
  REFRESH_TOKEN_CLEANUP_BATCH_SIZE: 2,
};

describe('RefreshTokenCleanupService', () => {
  it('deletes expired and revoked tokens older than retention in bounded batches', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'tok-1' }, { id: 'tok-2' }])
      .mockResolvedValueOnce([{ id: 'tok-3' }]);
    const deleteMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 2 })
      .mockResolvedValueOnce({ count: 1 });

    const mockPrisma = { refreshToken: { findMany, deleteMany } } as unknown as PrismaService;
    const mockLogger = { log: vi.fn(), warn: vi.fn() } as unknown as StructuredLoggerService;
    const service = new RefreshTokenCleanupService(mockPrisma, BASE_ENV, mockLogger);

    const now = new Date('2027-01-10T00:00:00Z');
    const expectedCutoff = new Date('2027-01-03T00:00:00Z');

    const result = await service.cleanupExpiredTokens(now);
    expect(result).toEqual({ deletedCount: 3, skipped: false, failed: false });
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        AND: [
          { expiresAt: { lt: expectedCutoff } },
          { OR: [{ revokedAt: null }, { revokedAt: { lt: expectedCutoff } }] },
        ],
      },
      take: 2,
    });
    expect(deleteMany).toHaveBeenNthCalledWith(1, {
      where: { id: { in: ['tok-1', 'tok-2'] } },
    });
    expect(deleteMany).toHaveBeenNthCalledWith(2, {
      where: { id: { in: ['tok-3'] } },
    });
  });

  it('prevents overlapping concurrent cleanup executions', async () => {
    let releaseQuery: (() => void) | undefined;
    const findMany = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseQuery = () => resolve([]);
        }),
    );
    const mockPrisma = {
      refreshToken: { findMany, deleteMany: vi.fn() },
    } as unknown as PrismaService;
    const service = new RefreshTokenCleanupService(mockPrisma, BASE_ENV);

    const firstPromise = service.cleanupExpiredTokens();
    const secondResult = await service.cleanupExpiredTokens();
    expect(secondResult).toEqual({ deletedCount: 0, skipped: true, failed: false });

    releaseQuery?.();
    const firstResult = await firstPromise;
    expect(firstResult).toEqual({ deletedCount: 0, skipped: false, failed: false });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('handles database failures gracefully without crashing and awaits shutdown', async () => {
    const findMany = vi.fn().mockRejectedValueOnce(new Error('DB connection lost'));
    const mockPrisma = {
      refreshToken: { findMany, deleteMany: vi.fn() },
    } as unknown as PrismaService;
    const mockLogger = { log: vi.fn(), warn: vi.fn() } as unknown as StructuredLoggerService;
    const service = new RefreshTokenCleanupService(mockPrisma, BASE_ENV, mockLogger);

    const result = await service.cleanupExpiredTokens();
    expect(result).toEqual({ deletedCount: 0, skipped: false, failed: true });
    expect(mockLogger.warn).toHaveBeenCalledTimes(1);

    await service.onModuleDestroy();
    const postShutdown = await service.cleanupExpiredTokens();
    expect(postShutdown).toEqual({ deletedCount: 0, skipped: true, failed: false });
  });
});

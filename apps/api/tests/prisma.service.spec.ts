import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service';

describe('PrismaService reliability & shutdown', () => {
  it('executes readiness check with PostgreSQL statement_timeout and recovers after failure', async () => {
    const prisma = new PrismaService({ DB_READINESS_TIMEOUT_MS: 200 });
    const executeSpy = vi.fn().mockResolvedValue(0);
    const querySpy = vi.fn().mockResolvedValue([{ '?column?': 1 }]);

    const txSpy = vi
      .spyOn(prisma, '$transaction')
      .mockRejectedValueOnce(new Error('DB temporarily down'))
      .mockImplementationOnce(async (fn: unknown) => {
        const callback = fn as (tx: {
          $executeRawUnsafe: typeof executeSpy;
          $queryRaw: typeof querySpy;
        }) => Promise<unknown>;
        return callback({ $executeRawUnsafe: executeSpy, $queryRaw: querySpy });
      });

    expect(await prisma.isHealthy()).toBe(false);
    expect(await prisma.isHealthy()).toBe(true);
    expect(txSpy).toHaveBeenCalledTimes(2);
    expect(executeSpy).toHaveBeenCalledWith('SET LOCAL statement_timeout = 200');
    expect(querySpy).toHaveBeenCalledTimes(1);
  });

  it('coalesces concurrent readiness probes and returns false on timeout', async () => {
    const prisma = new PrismaService({ DB_READINESS_TIMEOUT_MS: 100 });
    const txSpy = vi
      .spyOn(prisma, '$transaction')
      .mockImplementationOnce(() => new Promise(() => undefined) as never);

    const start = Date.now();
    const [first, second] = await Promise.all([prisma.isHealthy(), prisma.isHealthy()]);
    const elapsed = Date.now() - start;

    expect(first).toBe(false);
    expect(second).toBe(false);
    expect(txSpy).toHaveBeenCalledTimes(1);
    expect(elapsed).toBeLessThan(1000);
  });

  it('handles repeated shutdown calls and already-disconnected DB safely', async () => {
    const prisma = new PrismaService({ DB_READINESS_TIMEOUT_MS: 200 });
    const disconnectSpy = vi
      .spyOn(prisma, '$disconnect')
      .mockRejectedValueOnce(new Error('Already disconnected'));

    await expect(
      Promise.all([prisma.onModuleDestroy(), prisma.onModuleDestroy()]),
    ).resolves.toEqual([undefined, undefined]);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });
});

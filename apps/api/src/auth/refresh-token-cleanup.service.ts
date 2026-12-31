import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { StructuredLoggerService } from '../common/observability/structured-logger.service';
import { APP_ENV } from '../config/env.module';
import type { AppEnv } from '../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';

export interface RefreshTokenCleanupResult {
  deletedCount: number;
  skipped: boolean;
  failed: boolean;
}

@Injectable()
export class RefreshTokenCleanupService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private inFlightCleanup?: Promise<RefreshTokenCleanupResult>;
  private isShuttingDown = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_ENV)
    private readonly env: Pick<
      AppEnv,
      | 'NODE_ENV'
      | 'REFRESH_TOKEN_CLEANUP_RETENTION_DAYS'
      | 'REFRESH_TOKEN_CLEANUP_INTERVAL_MS'
      | 'REFRESH_TOKEN_CLEANUP_BATCH_SIZE'
    >,
    @Optional() private readonly logger?: StructuredLoggerService,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') {
      return;
    }

    this.timer = setInterval(() => {
      void this.cleanupExpiredTokens();
    }, this.env.REFRESH_TOKEN_CLEANUP_INTERVAL_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.inFlightCleanup) {
      await this.inFlightCleanup;
    }
  }

  async cleanupExpiredTokens(now: Date = new Date()): Promise<RefreshTokenCleanupResult> {
    if (this.isShuttingDown) {
      return { deletedCount: 0, skipped: true, failed: false };
    }
    if (this.inFlightCleanup) {
      return { deletedCount: 0, skipped: true, failed: false };
    }

    this.inFlightCleanup = this.executeCleanup(now);
    try {
      return await this.inFlightCleanup;
    } finally {
      this.inFlightCleanup = undefined;
    }
  }

  private async executeCleanup(now: Date): Promise<RefreshTokenCleanupResult> {
    const retentionMs = this.env.REFRESH_TOKEN_CLEANUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const cutoff = new Date(now.getTime() - retentionMs);
    const batchSize = this.env.REFRESH_TOKEN_CLEANUP_BATCH_SIZE;
    const maxBatchesPerRun = 20;

    let totalDeleted = 0;

    try {
      for (let batch = 0; batch < maxBatchesPerRun; batch++) {
        if (this.isShuttingDown) {
          break;
        }

        const candidates = await this.prisma.refreshToken.findMany({
          where: {
            AND: [
              { expiresAt: { lt: cutoff } },
              { OR: [{ revokedAt: null }, { revokedAt: { lt: cutoff } }] },
            ],
          },
          select: { id: true },
          orderBy: { expiresAt: 'asc' },
          take: batchSize,
        });

        if (candidates.length === 0) {
          break;
        }

        const result = await this.prisma.refreshToken.deleteMany({
          where: {
            id: { in: candidates.map((row) => row.id) },
          },
        });
        totalDeleted += result.count;

        if (candidates.length < batchSize) {
          break;
        }
      }

      if (totalDeleted > 0) {
        this.logger?.log(
          `Cleaned up ${totalDeleted} expired/revoked refresh token(s) older than ${this.env.REFRESH_TOKEN_CLEANUP_RETENTION_DAYS} day(s)`,
          RefreshTokenCleanupService.name,
        );
      }

      return { deletedCount: totalDeleted, skipped: false, failed: false };
    } catch (error) {
      this.logger?.warn(
        `Refresh token cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        RefreshTokenCleanupService.name,
      );
      return { deletedCount: totalDeleted, skipped: false, failed: true };
    }
  }
}

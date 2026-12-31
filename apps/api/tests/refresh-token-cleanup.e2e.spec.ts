import * as crypto from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { RefreshTokenCleanupService } from '../src/auth/refresh-token-cleanup.service';
import { APP_ENV } from '../src/config/env.module';
import type { AppEnv } from '../src/config/env.schema';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
if (!hasDatabaseUrl && process.env.REQUIRE_DB_TESTS === 'true') {
  throw new Error('REQUIRE_DB_TESTS=true but DATABASE_URL is not set.');
}

describe.skipIf(!hasDatabaseUrl)('Refresh Token Cleanup & Reuse Compatibility E2E', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let cleanupService: RefreshTokenCleanupService;
  const createdUserEmails: string[] = [];

  const testEnv: AppEnv = {
    NODE_ENV: 'test',
    PORT: 4000,
    CORS_ORIGIN: 'http://localhost:3000',
    TRUST_PROXY: false,
    DATABASE_URL: process.env.DATABASE_URL ?? '',
    JWT_ACCESS_SECRET: 'e2e-test-jwt-secret-minimum-32-characters-long',
    JWT_ISSUER: 'aquatrace-api',
    JWT_AUDIENCE: 'aquatrace-client',
    JWT_ACCESS_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_DAYS: 7,
    AUTH_RATE_LIMIT_TTL_MS: 60000,
    AUTH_RATE_LIMIT_MAX: 100,
    API_RATE_LIMIT_TTL_MS: 60000,
    API_RATE_LIMIT_MAX: 200,
    JSON_BODY_LIMIT: '100kb',
    REQUEST_TIMEOUT_MS: 30000,
    DB_READINESS_TIMEOUT_MS: 2000,
    LOG_LEVEL: 'log',
    SWAGGER_ENABLED: false,
    ERROR_MONITORING_ENABLED: false,
    REFRESH_TOKEN_CLEANUP_RETENTION_DAYS: 7,
    REFRESH_TOKEN_CLEANUP_INTERVAL_MS: 3600000,
    REFRESH_TOKEN_CLEANUP_BATCH_SIZE: 500,
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_ENV)
      .useValue(testEnv)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, testEnv);
    await app.init();

    prisma = app.get(PrismaService);
    cleanupService = app.get(RefreshTokenCleanupService);
  });

  afterAll(async () => {
    if (prisma && createdUserEmails.length > 0) {
      const users = await prisma.user.findMany({
        where: { email: { in: createdUserEmails } },
        select: { id: true },
      });
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces retention across all 7 token states and preserves reuse detection', async () => {
    const email = `cleanup-${Date.now()}@aquatrace.io`;
    createdUserEmails.push(email);

    const regRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPassword!123', fullName: 'Cleanup Tester' })
      .expect(201);

    const userId = regRes.body.data.user.id as string;
    const initialRefreshToken = regRes.body.data.tokens.refreshToken as string;

    // Rotate once -> initialRefreshToken is future-expiring & recently revoked; rotatedToken is active
    const rotateRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: initialRefreshToken })
      .expect(200);
    const activeRefreshToken = rotateRes.body.data.tokens.refreshToken as string;

    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const twentyDaysAgo = new Date(nowMs - 20 * dayMs);
    const tenDaysAgo = new Date(nowMs - 10 * dayMs);
    const twoDaysAgo = new Date(nowMs - 2 * dayMs);
    const oneDayAgo = new Date(nowMs - 1 * dayMs);

    const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

    // 1. Expired long ago (20d), revoked recently (2d) -> MUST BE PRESERVED
    const expiredOldRevokedRecent = await prisma.refreshToken.create({
      data: {
        userId,
        familyId: crypto.randomUUID(),
        tokenHash: hash(`exp-old-rev-recent-${nowMs}`),
        expiresAt: twentyDaysAgo,
        revokedAt: twoDaysAgo,
        revokedReason: 'REUSE_DETECTED',
      },
    });

    // 2. Expired long ago (20d), never revoked -> ELIGIBLE FOR DELETION
    const expiredOldUnrevoked = await prisma.refreshToken.create({
      data: {
        userId,
        familyId: crypto.randomUUID(),
        tokenHash: hash(`exp-old-unrevoked-${nowMs}`),
        expiresAt: twentyDaysAgo,
      },
    });

    // 3. Expired long ago (20d), revoked long ago (10d) -> ELIGIBLE FOR DELETION
    const expiredOldRevokedOld = await prisma.refreshToken.create({
      data: {
        userId,
        familyId: crypto.randomUUID(),
        tokenHash: hash(`exp-old-rev-old-${nowMs}`),
        expiresAt: twentyDaysAgo,
        revokedAt: tenDaysAgo,
        revokedReason: 'ROTATED',
      },
    });

    // 4. Expired recently (2d), never revoked -> PRESERVED
    const expiredRecentUnrevoked = await prisma.refreshToken.create({
      data: {
        userId,
        familyId: crypto.randomUUID(),
        tokenHash: hash(`exp-recent-unrevoked-${nowMs}`),
        expiresAt: twoDaysAgo,
      },
    });

    // 5. Expired recently (2d), revoked recently (1d) -> PRESERVED
    const expiredRecentRevokedRecent = await prisma.refreshToken.create({
      data: {
        userId,
        familyId: crypto.randomUUID(),
        tokenHash: hash(`exp-recent-rev-recent-${nowMs}`),
        expiresAt: twoDaysAgo,
        revokedAt: oneDayAgo,
        revokedReason: 'EXPIRED',
      },
    });

    const cleanupRes = await cleanupService.cleanupExpiredTokens(new Date(nowMs));
    expect(cleanupRes.failed).toBe(false);
    expect(cleanupRes.deletedCount).toBeGreaterThanOrEqual(2);

    // Deleted cases
    expect(
      await prisma.refreshToken.findUnique({ where: { id: expiredOldUnrevoked.id } }),
    ).toBeNull();
    expect(
      await prisma.refreshToken.findUnique({ where: { id: expiredOldRevokedOld.id } }),
    ).toBeNull();

    // Preserved cases
    expect(
      await prisma.refreshToken.findUnique({ where: { id: expiredOldRevokedRecent.id } }),
    ).not.toBeNull();
    expect(
      await prisma.refreshToken.findUnique({ where: { id: expiredRecentUnrevoked.id } }),
    ).not.toBeNull();
    expect(
      await prisma.refreshToken.findUnique({ where: { id: expiredRecentRevokedRecent.id } }),
    ).not.toBeNull();

    // 6. Active unrevoked token still works
    const activeRotateRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: activeRefreshToken })
      .expect(200);
    const latestActiveToken = activeRotateRes.body.data.tokens.refreshToken as string;

    // 7. Future-expiring, recently revoked token is preserved and triggers reuse detection
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: initialRefreshToken })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: latestActiveToken })
      .expect(401);
  });
});

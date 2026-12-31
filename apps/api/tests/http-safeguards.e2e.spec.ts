import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { MlAnomalyRequestSchema } from '@aquatrace/types';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { APP_ENV } from '../src/config/env.module';
import type { AppEnv } from '../src/config/env.schema';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
if (!hasDatabaseUrl && process.env.REQUIRE_DB_TESTS === 'true') {
  throw new Error('REQUIRE_DB_TESTS=true but DATABASE_URL is not set.');
}

function buildTestEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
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
    AUTH_RATE_LIMIT_MAX: 2,
    API_RATE_LIMIT_TTL_MS: 60000,
    API_RATE_LIMIT_MAX: 4,
    JSON_BODY_LIMIT: '2kb',
    REQUEST_TIMEOUT_MS: 30000,
    DB_READINESS_TIMEOUT_MS: 2000,
    LOG_LEVEL: 'log',
    SWAGGER_ENABLED: false,
    ERROR_MONITORING_ENABLED: false,
    REFRESH_TOKEN_CLEANUP_RETENTION_DAYS: 7,
    REFRESH_TOKEN_CLEANUP_INTERVAL_MS: 3600000,
    REFRESH_TOKEN_CLEANUP_BATCH_SIZE: 500,
    ...overrides,
  };
}

describe.skipIf(!hasDatabaseUrl)('HTTP Safeguards, Proxy & Rate Limits E2E', () => {
  it('rejects oversized JSON bodies with 413 and bounds oversized nested collections', async () => {
    const env = buildTestEnv();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_ENV)
      .useValue(env)
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, env);
    await app.init();

    try {
      const oversizedPayload = {
        email: 'user@aquatrace.io',
        password: 'StrongPassword!123',
        fullName: 'A'.repeat(4096),
      };
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send(oversizedPayload);
      expect(res.status).toBe(413);
      expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');

      // Malformed JSON returns 400 BAD_REQUEST instead of 500
      const malformedRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email": "broken"');
      expect(malformedRes.status).toBe(400);
      expect(malformedRes.body.code).toBe('BAD_REQUEST');

      // Verify Zod collection bound protection (GHSA-mrhx-c7xc-m3w5 mitigation)
      const readings = Array.from({ length: 1001 }, (_, idx) => ({
        readingId: `00000000-0000-4000-8000-${String(idx).padStart(12, '0')}`,
        parameter: 'PH',
        value: 7.0,
        unit: 'pH',
        recordedAt: '2026-12-31T12:00:00Z',
      }));
      const parsed = MlAnomalyRequestSchema.safeParse({
        organizationId: '00000000-0000-4000-8000-000000000001',
        siteId: '00000000-0000-4000-8000-000000000002',
        readings,
      });
      expect(parsed.success).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('ignores spoofed X-Forwarded-For when TRUST_PROXY=false and separates auth vs general API limits', async () => {
    const env = buildTestEnv({ TRUST_PROXY: false, AUTH_RATE_LIMIT_MAX: 2, API_RATE_LIMIT_MAX: 3 });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_ENV)
      .useValue(env)
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, env);
    await app.init();

    try {
      // Spoofed X-Forwarded-For headers must NOT bypass auth rate limit
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '198.51.100.1')
        .send({ email: 'a@aquatrace.io', password: 'wrong-password' })
        .expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '198.51.100.2')
        .send({ email: 'a@aquatrace.io', password: 'wrong-password' })
        .expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '198.51.100.3')
        .send({ email: 'a@aquatrace.io', password: 'wrong-password' })
        .expect(429);

      // General API routes still have their own independent bucket (3 allowed before 429)
      for (let i = 0; i < 3; i++) {
        await request(app.getHttpServer()).get('/api/v1/organizations').expect(401);
      }
      await request(app.getHttpServer()).get('/api/v1/organizations').expect(429);

      // Health and readiness probes are never throttled
      await request(app.getHttpServer()).get('/health').expect(200);
      await request(app.getHttpServer()).get('/ready').expect(200);
    } finally {
      await app.close();
    }
  });

  it('tracks per-client IP behind trusted proxy when TRUST_PROXY=1 and shuts down cleanly', async () => {
    const env = buildTestEnv({ TRUST_PROXY: 1, AUTH_RATE_LIMIT_MAX: 2 });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_ENV)
      .useValue(env)
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, env);
    await app.init();

    const prisma = app.get(PrismaService);
    let closedCleanly = false;

    try {
      for (let i = 0; i < 2; i++) {
        await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', '203.0.113.10')
          .send({ email: 'a@aquatrace.io', password: 'wrong-password' })
          .expect(401);
      }

      // First client is throttled
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({ email: 'a@aquatrace.io', password: 'wrong-password' })
        .expect(429);

      // Second client behind the same trusted proxy (even with multi-hop spoofed prefix) is NOT throttled
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '198.51.100.99, 203.0.113.11')
        .send({ email: 'a@aquatrace.io', password: 'wrong-password' })
        .expect(401);
    } finally {
      await app.close();
      closedCleanly = true;
    }

    expect(closedCleanly).toBe(true);
    expect(prisma).toBeDefined();
  });
});

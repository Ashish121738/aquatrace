import { INestApplication, RequestMethod } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { APP_ENV } from '../src/config/env.module';
import type { AppEnv } from '../src/config/env.schema';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabaseUrl)('Auth Rate Limiting E2E', () => {
  let app: INestApplication;

  const rateLimitedEnv: AppEnv = {
    NODE_ENV: 'test',
    PORT: 4000,
    CORS_ORIGIN: 'http://localhost:3000',
    DATABASE_URL: process.env.DATABASE_URL ?? '',
    JWT_ACCESS_SECRET: 'e2e-test-jwt-secret-minimum-32-characters-long',
    JWT_ISSUER: 'aquatrace-api',
    JWT_AUDIENCE: 'aquatrace-client',
    JWT_ACCESS_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_DAYS: 7,
    AUTH_RATE_LIMIT_TTL_MS: 60000,
    AUTH_RATE_LIMIT_MAX: 3,
    TRUST_PROXY: false,
    API_RATE_LIMIT_TTL_MS: 60000,
    API_RATE_LIMIT_MAX: 120,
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
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(APP_ENV)
      .useValue(rateLimitedEnv)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', {
      exclude: [
        { path: '', method: RequestMethod.GET },
        { path: 'health', method: RequestMethod.GET },
        { path: 'ready', method: RequestMethod.GET },
      ],
    });
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('returns 429 TOO_MANY_REQUESTS when login exceeds rate limit', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
        email: 'nonexistent@aquatrace.io',
        password: 'wrong-password',
      });
      expect(res.status).toBe(401);
    }

    const throttled = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email: 'nonexistent@aquatrace.io',
      password: 'wrong-password',
    });
    expect(throttled.status).toBe(429);
  });
});

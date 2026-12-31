import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import type { AppEnv } from '../src/config/env.schema';
import type { PrismaService } from '../src/prisma/prisma.service';

const mockEnv: AppEnv = {
  NODE_ENV: 'test',
  PORT: 4000,
  CORS_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
  JWT_ACCESS_SECRET: 'test-secret-with-at-least-32-characters-long',
  JWT_ISSUER: 'aquatrace-api',
  JWT_AUDIENCE: 'aquatrace-client',
  JWT_ACCESS_TTL_SECONDS: 900,
  REFRESH_TOKEN_TTL_DAYS: 7,
  AUTH_RATE_LIMIT_TTL_MS: 60000,
  AUTH_RATE_LIMIT_MAX: 10,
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

describe('AppController', () => {
  it('returns info and health responses', () => {
    const mockPrisma = { isHealthy: async () => true } as unknown as PrismaService;
    const controller = new AppController(new AppService(mockEnv, mockPrisma));

    expect(controller.getInfo().name).toBe('AquaTrace API');
    expect(controller.getHealth().status).toBe('ok');
  });

  it('returns 200 readiness when database is healthy', async () => {
    const mockPrisma = { isHealthy: async () => true } as unknown as PrismaService;
    const controller = new AppController(new AppService(mockEnv, mockPrisma));

    const ready = await controller.getReadiness();
    expect(ready.status).toBe('ok');
    expect(ready.database).toBe('up');
  });

  it('throws ServiceUnavailableException when database is unreachable', async () => {
    const mockPrisma = { isHealthy: async () => false } as unknown as PrismaService;
    const controller = new AppController(new AppService(mockEnv, mockPrisma));

    await expect(controller.getReadiness()).rejects.toThrow(ServiceUnavailableException);
  });
});

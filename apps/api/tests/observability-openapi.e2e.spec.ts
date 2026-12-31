import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  AlertSchema,
  AuthSessionResponseSchema,
  OrganizationSchema,
  PaginationMetaSchema,
  UserSchema,
  WaterReadingSchema,
} from '@aquatrace/types';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { StructuredLoggerService } from '../src/common/observability/structured-logger.service';
import { APP_ENV } from '../src/config/env.module';
import type { AppEnv } from '../src/config/env.schema';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
if (!hasDatabaseUrl && process.env.REQUIRE_DB_TESTS === 'true') {
  throw new Error('REQUIRE_DB_TESTS=true but DATABASE_URL is not set.');
}

function buildObsEnv(overrides: Partial<AppEnv> = {}): AppEnv {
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
    ...overrides,
  };
}

describe.skipIf(!hasDatabaseUrl)('Observability & OpenAPI E2E', () => {
  const createdUserEmails: string[] = [];
  const createdOrgSlugs: string[] = [];

  afterAll(async () => {
    if (createdOrgSlugs.length === 0 && createdUserEmails.length === 0) {
      return;
    }
    const prisma = new PrismaService();
    await prisma.$connect();
    try {
      if (createdOrgSlugs.length > 0) {
        const orgs = await prisma.organization.findMany({
          where: { slug: { in: createdOrgSlugs } },
          select: { id: true },
        });
        const orgIds = orgs.map((o) => o.id);
        if (orgIds.length > 0) {
          await prisma.alert.deleteMany({ where: { organizationId: { in: orgIds } } });
          await prisma.traceEvent.deleteMany({ where: { organizationId: { in: orgIds } } });
          await prisma.waterReading.deleteMany({ where: { organizationId: { in: orgIds } } });
          await prisma.sensor.deleteMany({ where: { organizationId: { in: orgIds } } });
          await prisma.monitoringSite.deleteMany({ where: { organizationId: { in: orgIds } } });
          await prisma.organizationMember.deleteMany({
            where: { organizationId: { in: orgIds } },
          });
          await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
        }
      }
      if (createdUserEmails.length > 0) {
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
    } finally {
      await prisma.$disconnect();
    }
  });
  it('propagates valid X-Request-Id, generates distinct concurrent IDs, logs safely, and disables Swagger when off', async () => {
    const env = buildObsEnv({ SWAGGER_ENABLED: false });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_ENV)
      .useValue(env)
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    const logger = app.get(StructuredLoggerService);
    const writeSpy = vi.spyOn(logger, 'writeEntry');
    configureApp(app, env);
    await app.init();

    try {
      // Preserves valid incoming X-Request-Id
      const customId = 'trace-custom-123456';
      const errRes = await request(app.getHttpServer())
        .get('/api/v1/organizations')
        .set('X-Request-Id', customId)
        .set('Authorization', 'Bearer should-never-be-logged')
        .expect(401);

      expect(errRes.headers['x-request-id']).toBe(customId);
      expect(errRes.body.requestId).toBe(customId);

      // Replaces invalid X-Request-Id with UUID and isolates concurrent requests
      const concurrent = await Promise.all([
        request(app.getHttpServer()).get('/health').set('X-Request-Id', 'bad'),
        request(app.getHttpServer()).get('/health'),
        request(app.getHttpServer()).get('/health'),
      ]);
      const ids = concurrent.map((r) => r.headers['x-request-id'] as string);
      expect(new Set(ids).size).toBe(3);

      // Health 200s should NOT emit noisy access logs, whereas /api/v1/organizations 401 should
      const httpEntries = writeSpy.mock.calls.filter(
        (call) => (call[1] as Record<string, unknown>)?.context === 'HTTP',
      );
      expect(httpEntries.some((c) => (c[1] as Record<string, unknown>).path === '/health')).toBe(
        false,
      );
      const orgLog = httpEntries.find(
        (c) => (c[1] as Record<string, unknown>).path === '/api/v1/organizations',
      )?.[1] as Record<string, unknown>;
      expect(orgLog).toBeDefined();
      expect(orgLog.requestId).toBe(customId);
      expect(JSON.stringify(orgLog)).not.toContain('should-never-be-logged');

      // Swagger disabled by default
      await request(app.getHttpServer()).get('/docs-json').expect(404);
      await request(app.getHttpServer()).get('/docs').expect(404);
    } finally {
      writeSpy.mockRestore();
      await app.close();
    }
  });

  it('exposes OpenAPI 3.x spec with JWT Bearer auth and shared Zod schemas when SWAGGER_ENABLED=true', async () => {
    const env = buildObsEnv({ SWAGGER_ENABLED: true });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_ENV)
      .useValue(env)
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, env);
    await app.init();

    try {
      const jsonRes = await request(app.getHttpServer()).get('/docs-json').expect(200);
      expect(jsonRes.body.openapi).toMatch(/^3\./);
      expect(jsonRes.body.info.title).toBe('AquaTrace API');
      expect(jsonRes.body.components.securitySchemes.bearer).toMatchObject({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      });
      expect(jsonRes.body.components.schemas.RegisterInput).toBeDefined();
      expect(jsonRes.body.components.schemas.IngestWaterReadingInput).toBeDefined();
      expect(
        jsonRes.body.components.schemas.IngestWaterReadingInput.properties.parameter.enum,
      ).toContain('TURBIDITY');
      expect(jsonRes.body.components.schemas.ApiErrorResponse).toBeDefined();
      expect(
        jsonRes.body.paths['/api/v1/auth/login'].post.requestBody.content['application/json'].schema
          .$ref,
      ).toBe('#/components/schemas/LoginInput');
      expect(
        jsonRes.body.paths['/api/v1/organizations/{organizationId}/readings'].post.requestBody
          .content['application/json'].schema.$ref,
      ).toBe('#/components/schemas/IngestWaterReadingInput');
      expect(
        jsonRes.body.paths['/api/v1/organizations/{organizationId}/readings'].post.responses['201']
          .content['application/json'].schema.properties.success.enum,
      ).toEqual([true]);
      for (const status of ['400', '401', '403', '404', '409', '413', '429', '500']) {
        expect(
          jsonRes.body.paths['/api/v1/organizations/{organizationId}/readings'].post.responses[
            status
          ].content['application/json'].schema.$ref,
        ).toBe('#/components/schemas/ApiErrorResponse');
      }

      // Probe routes only document applicable error statuses (no 401/413 on /health)
      expect(
        jsonRes.body.paths['/health'].get.responses['200'].content['application/json'].schema.$ref,
      ).toBe('#/components/schemas/ServiceHealth');
      expect(jsonRes.body.paths['/health'].get.responses['401']).toBeUndefined();
      expect(jsonRes.body.paths['/health'].get.responses['413']).toBeUndefined();
      expect(jsonRes.body.paths['/ready'].get.responses['503']).toBeDefined();

      // Ensure zero generic additionalProperties: true data schemas remain in OpenAPI paths
      const specText = JSON.stringify(jsonRes.body.paths);
      expect(specText).not.toContain('"additionalProperties":true');

      // Verify exact entity response $refs for Auth, Organizations, Readings & Alerts
      expect(
        jsonRes.body.paths['/api/v1/auth/register'].post.responses['201'].content[
          'application/json'
        ].schema.properties.data.$ref,
      ).toBe('#/components/schemas/AuthSessionResponse');
      expect(
        jsonRes.body.paths['/api/v1/organizations'].get.responses['200'].content['application/json']
          .schema.properties.data.items.$ref,
      ).toBe('#/components/schemas/Organization');
      expect(
        jsonRes.body.paths['/api/v1/organizations/{organizationId}/readings'].post.responses['201']
          .content['application/json'].schema.properties.data.$ref,
      ).toBe('#/components/schemas/WaterReading');
      expect(
        jsonRes.body.paths['/api/v1/organizations/{organizationId}/alerts'].post.responses['201']
          .content['application/json'].schema.properties.data.$ref,
      ).toBe('#/components/schemas/Alert');

      // Verify all $refs in paths resolve to existing components.schemas entries
      const definedSchemas = new Set(Object.keys(jsonRes.body.components.schemas));
      for (const match of specText.matchAll(/#\/components\/schemas\/([A-Za-z0-9_]+)/g)) {
        expect(definedSchemas.has(match[1])).toBe(true);
      }

      const uiRes = await request(app.getHttpServer()).get('/docs').expect(200);
      expect(uiRes.text).toContain('Swagger');

      // Validate live runtime responses against the documented Zod schemas
      const suffix = `${Date.now()}-oas`;
      const email = `oas-${suffix}@aquatrace.io`;
      createdUserEmails.push(email);

      const regRes = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password: 'StrongPassword!123', fullName: 'OpenAPI Tester' })
        .expect(201);
      expect(AuthSessionResponseSchema.safeParse(regRes.body.data).success).toBe(true);
      const token = regRes.body.data.tokens.accessToken as string;

      const meRes = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(UserSchema.safeParse(meRes.body.data).success).toBe(true);

      const orgSlug = `oas-org-${suffix}`;
      createdOrgSlugs.push(orgSlug);
      const orgRes = await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${token}`)
        .send({ slug: orgSlug, name: 'OpenAPI Org' })
        .expect(201);
      expect(OrganizationSchema.safeParse(orgRes.body.data).success).toBe(true);
      const orgId = orgRes.body.data.id as string;

      const orgListRes = await request(app.getHttpServer())
        .get('/api/v1/organizations')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(z.array(OrganizationSchema).safeParse(orgListRes.body.data).success).toBe(true);
      expect(PaginationMetaSchema.safeParse(orgListRes.body.meta).success).toBe(true);

      const siteRes = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/sites`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          code: 'OAS-1',
          name: 'OAS Site',
          siteType: 'WELL',
          region: 'North',
          latitude: 28.5,
          longitude: 77.2,
        })
        .expect(201);
      const siteId = siteRes.body.data.id as string;

      const readingRes = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/readings`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          siteId,
          parameter: 'PH',
          value: 7.2,
          unit: 'pH',
          source: 'MANUAL_LAB',
          idempotencyKey: `oas-idem-${suffix}`,
          recordedAt: '2026-12-31T10:00:00Z',
        })
        .expect(201);
      expect(WaterReadingSchema.safeParse(readingRes.body.data).success).toBe(true);

      const readingsListRes = await request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/readings`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(z.array(WaterReadingSchema).safeParse(readingsListRes.body.data).success).toBe(true);
      expect(PaginationMetaSchema.safeParse(readingsListRes.body.meta).success).toBe(true);

      const alertRes = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/alerts`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          siteId,
          readingId: readingRes.body.data.id,
          severity: 'MEDIUM',
          source: 'THRESHOLD_RULE',
          title: 'OAS Alert',
          description: 'Validation check',
          detectedAt: '2026-12-31T10:01:00Z',
        })
        .expect(201);
      expect(AlertSchema.safeParse(alertRes.body.data).success).toBe(true);

      const alertsListRes = await request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/alerts`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(z.array(AlertSchema).safeParse(alertsListRes.body.data).success).toBe(true);
      expect(PaginationMetaSchema.safeParse(alertsListRes.body.meta).success).toBe(true);
    } finally {
      await app.close();
    }
  });
});

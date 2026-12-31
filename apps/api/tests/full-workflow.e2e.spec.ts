import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { APP_ENV } from '../src/config/env.module';
import type { AppEnv } from '../src/config/env.schema';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
if (!hasDatabaseUrl && process.env.REQUIRE_DB_TESTS === 'true') {
  throw new Error('REQUIRE_DB_TESTS=true but DATABASE_URL is not set.');
}

describe.skipIf(!hasDatabaseUrl)('Full Backend Workflow & Probes E2E', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const createdUserEmails: string[] = [];
  const createdOrgSlugs: string[] = [];

  const testEnv: AppEnv = {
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
    AUTH_RATE_LIMIT_MAX: 300,
    TRUST_PROXY: false,
    API_RATE_LIMIT_TTL_MS: 60000,
    API_RATE_LIMIT_MAX: 500,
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
      .useValue(testEnv)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, testEnv);
    await app.init();

    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (prisma) {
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
    }
    if (app) {
      await app.close();
    }
  });

  async function register(email: string) {
    createdUserEmails.push(email.trim().toLowerCase());
    const res = await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      email,
      password: 'StrongPassword!123',
      fullName: 'Workflow User',
    });
    expect(res.status).toBe(201);
    return res.body.data.tokens.accessToken as string;
  }

  it('serves /, /health, /ready with helmet headers and standardized error responses', async () => {
    const rootRes = await request(app.getHttpServer()).get('/');
    expect(rootRes.status).toBe(200);
    expect(rootRes.body.name).toBe('AquaTrace API');
    expect(rootRes.headers['x-content-type-options']).toBe('nosniff');

    const healthRes = await request(app.getHttpServer()).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');

    const readyRes = await request(app.getHttpServer()).get('/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.status).toBe('ok');
    expect(readyRes.body.database).toBe('up');

    const notFoundRes = await request(app.getHttpServer()).get('/api/v1/nonexistent');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.success).toBe(false);
    expect(notFoundRes.body.code).toBe('NOT_FOUND');
  });

  it('executes complete multi-tenant workflow across all 7 modules and preserves audit history after archival', async () => {
    const suffix = `${Date.now()}-wf`;
    const ownerEmail = `wf-owner-${suffix}@aquatrace.io`;
    const opEmail = `wf-op-${suffix}@aquatrace.io`;
    const viewerEmail = `wf-viewer-${suffix}@aquatrace.io`;
    const outsiderEmail = `wf-outsider-${suffix}@aquatrace.io`;

    const [ownerToken, opToken, viewerToken, outsiderToken] = await Promise.all([
      register(ownerEmail),
      register(opEmail),
      register(viewerEmail),
      register(outsiderEmail),
    ]);

    // 1. Create Organization
    const orgSlug = `wf-org-${suffix}`;
    createdOrgSlugs.push(orgSlug);
    const orgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ slug: orgSlug, name: 'Workflow Water Authority' });
    expect(orgRes.status).toBe(201);
    const orgId = orgRes.body.data.id as string;

    // 2. Add OPERATOR & VIEWER
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: opEmail, role: 'OPERATOR' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'VIEWER' })
      .expect(201);

    // 3. Create Site (OWNER) & Register Sensor (OPERATOR)
    const siteRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'WF-RES-1',
        name: 'Workflow Reservoir',
        siteType: 'RESERVOIR',
        region: 'North',
        latitude: 28.5,
        longitude: 77.1,
      });
    expect(siteRes.status).toBe(201);
    const siteId = siteRes.body.data.id as string;

    const sensorRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites/${siteId}/sensors`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        serialNumber: `WF-SN-${suffix}`,
        parameter: 'TURBIDITY',
        unit: 'NTU',
        installedAt: '2026-12-31T08:00:00Z',
      });
    expect(sensorRes.status).toBe(201);
    const sensorId = sensorRes.body.data.id as string;

    // 4. Ingest SENSOR reading + verify Sensor.lastSeenAt
    const recordedAt = '2026-12-31T12:00:00Z';
    const readingRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        siteId,
        sensorId,
        parameter: 'TURBIDITY',
        value: 6.4,
        unit: 'NTU',
        source: 'SENSOR',
        idempotencyKey: `wf-idem-${suffix}`,
        recordedAt,
      });
    expect(readingRes.status).toBe(201);
    const readingId = readingRes.body.data.id as string;

    const sensorCheck = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(sensorCheck.status).toBe(200);
    expect(new Date(sensorCheck.body.data.lastSeenAt as string).getTime()).toBe(
      new Date(recordedAt).getTime(),
    );

    // 5. Create Alert from reading -> Acknowledge -> Resolve
    const alertRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/alerts`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        siteId,
        readingId,
        severity: 'HIGH',
        source: 'THRESHOLD_RULE',
        title: 'Turbidity spike',
        description: 'Spike detected during workflow test.',
        detectedAt: '2026-12-31T12:01:00Z',
      });
    expect(alertRes.status).toBe(201);
    const alertId = alertRes.body.data.id as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/alerts/${alertId}/status`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ status: 'ACKNOWLEDGED' })
      .expect(200);

    const resolveRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/alerts/${alertId}/status`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ status: 'RESOLVED' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.status).toBe('RESOLVED');

    // 6. Record Trace Event
    const traceRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/trace-events`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        batchCode: `WF-BATCH-${suffix}`,
        siteId,
        eventType: 'TREATMENT',
        volumeLiters: 10000,
        occurredAt: '2026-12-31T12:05:00Z',
      });
    expect(traceRes.status).toBe(201);
    const traceId = traceRes.body.data.id as string;

    // 7. Tenant Isolation & VIEWER RBAC checks
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/readings/${readingId}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        code: 'WF-NOPE',
        name: 'Nope',
        siteType: 'WELL',
        region: 'North',
        latitude: 10,
        longitude: 10,
      })
      .expect(403);

    // 8. Archive Site -> preserves audit GET access across all entities
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites/${siteId}/archive`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const auditResponses = await Promise.all([
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/sites/${siteId}`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/sensors/${sensorId}`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/readings/${readingId}`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/alerts/${alertId}`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/trace-events/${traceId}`)
        .set('Authorization', `Bearer ${viewerToken}`),
    ]);

    for (const res of auditResponses) {
      expect(res.status).toBe(200);
    }
  });
});

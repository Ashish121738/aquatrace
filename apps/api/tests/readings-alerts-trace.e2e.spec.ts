import { INestApplication, RequestMethod } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { APP_ENV } from '../src/config/env.module';
import type { AppEnv } from '../src/config/env.schema';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabaseUrl)('Readings, Alerts & Trace Events E2E', () => {
  let app: INestApplication;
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

  async function registerUser(email: string) {
    createdUserEmails.push(email.trim().toLowerCase());
    const res = await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      email,
      password: 'StrongPassword!123',
      fullName: 'Test User',
    });
    expect(res.status).toBe(201);
    return res.body.data.tokens.accessToken as string;
  }

  async function createOrg(token: string, slug: string) {
    createdOrgSlugs.push(slug);
    const res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ slug, name: `Org ${slug}` });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  it('handles idempotent reading ingestion, monotonic lastSeenAt, source rules, and queries', async () => {
    const suffix = `${Date.now()}-m5r`;
    const ownerToken = await registerUser(`owner-${suffix}@aquatrace.io`);
    const viewerEmail = `viewer-${suffix}@aquatrace.io`;
    const viewerToken = await registerUser(viewerEmail);
    const orgId = await createOrg(ownerToken, `org-r-${suffix}`);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'VIEWER' });

    const siteRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'RES-R1',
        name: 'Reading Site',
        siteType: 'RESERVOIR',
        region: 'North',
        latitude: 28.6,
        longitude: 77.2,
      });
    const siteId = siteRes.body.data.id as string;

    const sensorRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites/${siteId}/sensors`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        serialNumber: `SN-R-${suffix}`,
        parameter: 'PH',
        unit: 'pH',
        installedAt: '2026-12-31T08:00:00Z',
      });
    const sensorId = sensorRes.body.data.id as string;

    // VIEWER cannot ingest readings
    const viewerIngest = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        siteId,
        sensorId,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        source: 'SENSOR',
        recordedAt: '2026-12-31T10:00:00Z',
      });
    expect(viewerIngest.status).toBe(403);

    // Invalid source/sensorId combinations rejected (400)
    const sensorNoId = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        sensorId: null,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        source: 'SENSOR',
        recordedAt: '2026-12-31T10:00:00Z',
      });
    expect(sensorNoId.status).toBe(400);

    const manualWithId = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        sensorId,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        source: 'MANUAL_LAB',
        recordedAt: '2026-12-31T10:00:00Z',
      });
    expect(manualWithId.status).toBe(400);

    // Ingest SENSOR reading at T2 = 12:00:00Z -> lastSeenAt becomes T2
    const t2 = '2026-12-31T12:00:00Z';
    const rT2 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        sensorId,
        parameter: 'PH',
        value: 7.35,
        unit: 'pH',
        source: 'SENSOR',
        recordedAt: t2,
      });
    expect(rT2.status).toBe(201);

    // Out-of-order backfill SENSOR reading at T1 = 11:00:00Z -> lastSeenAt MUST stay T2
    const t1 = '2026-12-31T11:00:00Z';
    const rT1 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        sensorId,
        parameter: 'PH',
        value: 7.15,
        unit: 'pH',
        source: 'SENSOR',
        recordedAt: t1,
      });
    expect(rT1.status).toBe(201);

    // MANUAL_LAB reading at T3 = 13:00:00Z -> lastSeenAt MUST stay T2
    const rLab = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        sensorId: null,
        parameter: 'PH',
        value: 7.45,
        unit: 'pH',
        source: 'MANUAL_LAB',
        recordedAt: '2026-12-31T13:00:00Z',
      });
    expect(rLab.status).toBe(201);

    // IMPORT reading with non-null sensorId at T4 = 14:00:00Z -> lastSeenAt MUST stay T2
    const rImport = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        sensorId,
        parameter: 'PH',
        value: 7.55,
        unit: 'pH',
        source: 'IMPORT',
        recordedAt: '2026-12-31T14:00:00Z',
      });
    expect(rImport.status).toBe(201);

    const sensorAfter = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(new Date(sensorAfter.body.data.lastSeenAt as string).getTime()).toBe(
      new Date(t2).getTime(),
    );

    // Concurrent idempotent ingestion with identical payload -> [200, 201] and single row
    const idemKey = `idem-${suffix}`;
    const idemPayload = {
      siteId,
      sensorId,
      parameter: 'PH',
      value: 7.5,
      unit: 'pH',
      source: 'SENSOR',
      idempotencyKey: idemKey,
      recordedAt: '2026-12-31T12:30:00Z',
    };

    const [idemA, idemB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/readings`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(idemPayload),
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/readings`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(idemPayload),
    ]);
    expect([idemA.status, idemB.status].sort((a, b) => a - b)).toEqual([200, 201]);
    expect(idemA.body.data.id).toBe(idemB.body.data.id);

    // Same idempotencyKey with different value -> 409 IDEMPOTENCY_KEY_CONFLICT
    const idemConflict = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ...idemPayload, value: 8.1 });
    expect(idemConflict.status).toBe(409);
    expect(idemConflict.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');

    // Date filter validation (from > to -> 400) & inclusive range query
    const badRange = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/readings`)
      .query({ from: '2026-12-31T13:00:00Z', to: '2026-12-31T11:00:00Z' })
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(badRange.status).toBe(400);

    const rangeQuery = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/readings`)
      .query({ from: t1, to: t2 })
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(rangeQuery.status).toBe(200);
    expect(rangeQuery.body.data).toHaveLength(2);
  });

  it('enforces alert lifecycle, cross-tenant/cross-site readingId, trace events, and archived sites', async () => {
    const suffix = `${Date.now()}-m5at`;
    const ownerA = await registerUser(`owner-a-${suffix}@aquatrace.io`);
    const ownerB = await registerUser(`owner-b-${suffix}@aquatrace.io`);

    const orgA = await createOrg(ownerA, `org-at-a-${suffix}`);
    const orgB = await createOrg(ownerB, `org-at-b-${suffix}`);

    const [siteA1Res, siteA2Res, siteB1Res] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgA}/sites`)
        .set('Authorization', `Bearer ${ownerA}`)
        .send({
          code: 'S-A1',
          name: 'Site A1',
          siteType: 'RESERVOIR',
          region: 'North',
          latitude: 10,
          longitude: 20,
        }),
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgA}/sites`)
        .set('Authorization', `Bearer ${ownerA}`)
        .send({
          code: 'S-A2',
          name: 'Site A2',
          siteType: 'WELL',
          region: 'North',
          latitude: 11,
          longitude: 21,
        }),
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgB}/sites`)
        .set('Authorization', `Bearer ${ownerB}`)
        .send({
          code: 'S-B1',
          name: 'Site B1',
          siteType: 'WELL',
          region: 'South',
          latitude: 12,
          longitude: 22,
        }),
    ]);

    const siteA1 = siteA1Res.body.data.id as string;
    const siteA2 = siteA2Res.body.data.id as string;
    const siteB1 = siteB1Res.body.data.id as string;

    const readingA1Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/readings`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({
        siteId: siteA1,
        sensorId: null,
        parameter: 'TURBIDITY',
        value: 9.5,
        unit: 'NTU',
        source: 'MANUAL_LAB',
        recordedAt: '2026-12-31T10:00:00Z',
      });
    const readingA1 = readingA1Res.body.data.id as string;

    const readingB1Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgB}/readings`)
      .set('Authorization', `Bearer ${ownerB}`)
      .send({
        siteId: siteB1,
        sensorId: null,
        parameter: 'TURBIDITY',
        value: 8.5,
        unit: 'NTU',
        source: 'MANUAL_LAB',
        recordedAt: '2026-12-31T10:00:00Z',
      });
    const readingB1 = readingB1Res.body.data.id as string;

    // Cross-tenant readingId rejected (404)
    const crossTenantAlert = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/alerts`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({
        siteId: siteA1,
        readingId: readingB1,
        severity: 'HIGH',
        source: 'THRESHOLD_RULE',
        title: 'Cross tenant',
        description: 'Should fail',
        detectedAt: '2026-12-31T10:05:00Z',
      });
    expect(crossTenantAlert.status).toBe(404);

    // Cross-site readingId within same org rejected (400)
    const crossSiteAlert = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/alerts`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({
        siteId: siteA2,
        readingId: readingA1,
        severity: 'HIGH',
        source: 'THRESHOLD_RULE',
        title: 'Cross site',
        description: 'Should fail',
        detectedAt: '2026-12-31T10:05:00Z',
      });
    expect(crossSiteAlert.status).toBe(400);

    // Valid alert -> OPEN -> ACKNOWLEDGED -> RESOLVED
    const alertRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/alerts`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({
        siteId: siteA1,
        readingId: readingA1,
        severity: 'CRITICAL',
        source: 'THRESHOLD_RULE',
        title: 'High turbidity',
        description: 'Turbidity exceeded limit',
        detectedAt: '2026-12-31T10:05:00Z',
      });
    expect(alertRes.status).toBe(201);
    const alertId = alertRes.body.data.id as string;

    const ackRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/alerts/${alertId}/status`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.data.acknowledgedAt).not.toBeNull();

    // Repeated ACKNOWLEDGED -> 409
    const repeatAck = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/alerts/${alertId}/status`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(repeatAck.status).toBe(409);

    const resolveRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/alerts/${alertId}/status`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({ status: 'RESOLVED' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.resolvedAt).not.toBeNull();
    expect(resolveRes.body.data.acknowledgedAt).toBe(ackRes.body.data.acknowledgedAt);

    // Terminal RESOLVED -> ACKNOWLEDGED -> 409
    const afterResolved = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/alerts/${alertId}/status`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(afterResolved.status).toBe(409);

    // Trace events creation & batchCode filter
    const traceRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/trace-events`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({
        batchCode: `BATCH-${suffix}`,
        siteId: siteA1,
        eventType: 'TREATMENT',
        volumeLiters: 5000,
        occurredAt: '2026-12-31T10:15:00Z',
      });
    expect(traceRes.status).toBe(201);

    const listTrace = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgA}/trace-events`)
      .query({ batchCode: `BATCH-${suffix}` })
      .set('Authorization', `Bearer ${ownerA}`);
    expect(listTrace.status).toBe(200);
    expect(listTrace.body.data).toHaveLength(1);

    // Cross-tenant GET on Org A trace event rejected (403)
    const crossTrace = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgA}/trace-events/${traceRes.body.data.id as string}`)
      .set('Authorization', `Bearer ${ownerB}`);
    expect(crossTrace.status).toBe(403);

    // Archive siteA1 -> new readings, alerts, and trace events rejected (409)
    const archiveSite = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/sites/${siteA1}/archive`)
      .set('Authorization', `Bearer ${ownerA}`);
    expect(archiveSite.status).toBe(200);

    const archivedReading = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/readings`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({
        siteId: siteA1,
        sensorId: null,
        parameter: 'PH',
        value: 7.0,
        unit: 'pH',
        source: 'MANUAL_LAB',
        recordedAt: '2026-12-31T11:00:00Z',
      });
    expect(archivedReading.status).toBe(409);

    const archivedTrace = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/trace-events`)
      .set('Authorization', `Bearer ${ownerA}`)
      .send({
        batchCode: `BATCH-ARCH-${suffix}`,
        siteId: siteA1,
        eventType: 'STORAGE',
        volumeLiters: 100,
        occurredAt: '2026-12-31T11:00:00Z',
      });
    expect(archivedTrace.status).toBe(409);
  });

  it('covers archived reading replay, alert against archived reading, concurrent ack, site-archive race, includeArchived, direct resolve, and VIEWER RBAC', async () => {
    const suffix = `${Date.now()}-m5edge`;
    const ownerToken = await registerUser(`owner-${suffix}@aquatrace.io`);
    const viewerEmail = `viewer-${suffix}@aquatrace.io`;
    const viewerToken = await registerUser(viewerEmail);
    const orgId = await createOrg(ownerToken, `org-edge-${suffix}`);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'VIEWER' });

    const siteRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'EDGE-1',
        name: 'Edge Site',
        siteType: 'WELL',
        region: 'West',
        latitude: 15,
        longitude: 25,
      });
    const siteId = siteRes.body.data.id as string;

    // 1. Archived reading idempotency replay + 409 on archived reading alert + includeArchived=true
    const archKey = `arch-idem-${suffix}`;
    const archPayload = {
      siteId,
      sensorId: null,
      parameter: 'PH',
      value: 7.1,
      unit: 'pH',
      source: 'MANUAL_LAB',
      idempotencyKey: archKey,
      recordedAt: '2026-12-31T09:00:00Z',
    };
    const rArchCreated = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(archPayload);
    expect(rArchCreated.status).toBe(201);
    const archivedReadingId = rArchCreated.body.data.id as string;

    await prisma.waterReading.update({
      where: { id: archivedReadingId },
      data: { archivedAt: new Date('2026-12-31T09:30:00Z') },
    });

    const rArchReplay = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(archPayload);
    expect(rArchReplay.status).toBe(200);
    expect(rArchReplay.body.data.id).toBe(archivedReadingId);
    expect(rArchReplay.body.data.archivedAt).not.toBeNull();

    const rArchMismatch = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/readings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ...archPayload, value: 8.8 });
    expect(rArchMismatch.status).toBe(409);
    expect(rArchMismatch.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');

    // Alert against archived reading -> 409 READING_ARCHIVED
    const alertOnArchivedReading = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/alerts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        readingId: archivedReadingId,
        severity: 'HIGH',
        source: 'THRESHOLD_RULE',
        title: 'Archived reading',
        description: 'Should be rejected',
        detectedAt: '2026-12-31T09:35:00Z',
      });
    expect(alertOnArchivedReading.status).toBe(409);
    expect(alertOnArchivedReading.body.code).toBe('READING_ARCHIVED');

    // 2. Concurrent duplicate ACKNOWLEDGED requests -> [200, 409]
    const alert1Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/alerts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        severity: 'MEDIUM',
        source: 'THRESHOLD_RULE',
        title: 'Concurrent ack alert',
        description: 'Testing FOR UPDATE lock',
        detectedAt: '2026-12-31T10:00:00Z',
      });
    const alert1Id = alert1Res.body.data.id as string;

    const [ackA, ackB] = await Promise.all([
      request(app.getHttpServer())
        .patch(`/api/v1/organizations/${orgId}/alerts/${alert1Id}/status`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ status: 'ACKNOWLEDGED' }),
      request(app.getHttpServer())
        .patch(`/api/v1/organizations/${orgId}/alerts/${alert1Id}/status`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ status: 'ACKNOWLEDGED' }),
    ]);
    expect([ackA.status, ackB.status].sort((a, b) => a - b)).toEqual([200, 409]);

    // 3. Direct OPEN -> RESOLVED keeps acknowledgedAt === null
    const alert2Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/alerts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        severity: 'LOW',
        source: 'THRESHOLD_RULE',
        title: 'Direct resolve alert',
        description: 'Direct resolve test',
        detectedAt: '2026-12-31T10:00:00Z',
      });
    const alert2Id = alert2Res.body.data.id as string;

    const directResolve = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/alerts/${alert2Id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'RESOLVED' });
    expect(directResolve.status).toBe(200);
    expect(directResolve.body.data.acknowledgedAt).toBeNull();
    expect(directResolve.body.data.resolvedAt).not.toBeNull();

    // 4. VIEWER receives 403 for POST/PATCH on alerts and POST on trace-events
    const viewerCreateAlert = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/alerts`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        siteId,
        severity: 'LOW',
        source: 'THRESHOLD_RULE',
        title: 'Viewer alert',
        description: 'Forbidden',
        detectedAt: '2026-12-31T10:00:00Z',
      });
    expect(viewerCreateAlert.status).toBe(403);

    const viewerPatchAlert = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/alerts/${alert2Id}/status`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ status: 'RESOLVED' });
    expect(viewerPatchAlert.status).toBe(403);

    const viewerCreateTrace = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/trace-events`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        batchCode: `BATCH-VIEW-${suffix}`,
        siteId,
        eventType: 'INTAKE',
        volumeLiters: 10,
        occurredAt: '2026-12-31T10:00:00Z',
      });
    expect(viewerCreateTrace.status).toBe(403);

    // 5. includeArchived=true for readings, alerts, and trace-events
    const traceRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/trace-events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        batchCode: `BATCH-INC-${suffix}`,
        siteId,
        eventType: 'INTAKE',
        volumeLiters: 250,
        occurredAt: '2026-12-31T10:00:00Z',
      });
    const traceId = traceRes.body.data.id as string;

    await Promise.all([
      prisma.alert.update({
        where: { id: alert2Id },
        data: { archivedAt: new Date('2026-12-31T10:05:00Z') },
      }),
      prisma.traceEvent.update({
        where: { id: traceId },
        data: { archivedAt: new Date('2026-12-31T10:05:00Z') },
      }),
    ]);

    const [rDefault, rInc, aDefault, aInc, tDefault, tInc] = await Promise.all([
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/readings`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/readings`)
        .query({ includeArchived: 'true' })
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/alerts`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/alerts`)
        .query({ includeArchived: 'true' })
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/trace-events`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/trace-events`)
        .query({ includeArchived: 'true' })
        .set('Authorization', `Bearer ${viewerToken}`),
    ]);
    expect(rDefault.body.data).toHaveLength(0);
    expect(rInc.body.data).toHaveLength(1);
    expect(aDefault.body.data).toHaveLength(1);
    expect(aInc.body.data).toHaveLength(2);
    expect(tDefault.body.data).toHaveLength(0);
    expect(tInc.body.data).toHaveLength(1);

    // 6. Concurrent reading ingestion (FOR SHARE) vs site archival (FOR UPDATE) -> no deadlock
    const [archSiteRes, concIngestRes] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/sites/${siteId}/archive`)
        .set('Authorization', `Bearer ${ownerToken}`),
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/readings`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          siteId,
          sensorId: null,
          parameter: 'PH',
          value: 7.3,
          unit: 'pH',
          source: 'MANUAL_LAB',
          recordedAt: '2026-12-31T10:10:00Z',
        }),
    ]);
    expect(archSiteRes.status).toBe(200);
    expect([201, 409]).toContain(concIngestRes.status);
  });
});

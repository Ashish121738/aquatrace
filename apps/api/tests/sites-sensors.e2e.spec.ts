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

describe.skipIf(!hasDatabaseUrl)('Sites & Sensors E2E', () => {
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
    AUTH_RATE_LIMIT_MAX: 200,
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

  it('enforces tenant isolation, RBAC, duplicate serials, and parameter/unit rules', async () => {
    const suffix = `${Date.now()}-ss1`;
    const ownerEmail = `owner-${suffix}@aquatrace.io`;
    const adminEmail = `admin-${suffix}@aquatrace.io`;
    const opEmail = `op-${suffix}@aquatrace.io`;
    const viewerEmail = `viewer-${suffix}@aquatrace.io`;
    const otherOwnerEmail = `other-${suffix}@aquatrace.io`;

    const [ownerToken, adminToken, opToken, viewerToken, otherToken] = await Promise.all([
      registerUser(ownerEmail),
      registerUser(adminEmail),
      registerUser(opEmail),
      registerUser(viewerEmail),
      registerUser(otherOwnerEmail),
    ]);

    const orgA = await createOrg(ownerToken, `org-a-${suffix}`);
    const orgB = await createOrg(otherToken, `org-b-${suffix}`);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: adminEmail, role: 'ADMIN' });
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: opEmail, role: 'OPERATOR' });
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'VIEWER' });

    // VIEWER and OPERATOR cannot create sites
    const viewerCreateSite = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/sites`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        code: 'RES-01',
        name: 'Viewer Site',
        siteType: 'RESERVOIR',
        region: 'North',
        latitude: 10,
        longitude: 20,
      });
    expect(viewerCreateSite.status).toBe(403);

    const opCreateSite = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/sites`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        code: 'RES-01',
        name: 'Operator Site',
        siteType: 'RESERVOIR',
        region: 'North',
        latitude: 10,
        longitude: 20,
      });
    expect(opCreateSite.status).toBe(403);

    // ADMIN creates site in Org A; Org B owner can reuse same code 'RES-01'
    const siteARes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/sites`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'RES-01',
        name: 'North Basin',
        siteType: 'RESERVOIR',
        region: 'North',
        latitude: 28.6,
        longitude: 77.2,
      });
    expect(siteARes.status).toBe(201);
    const siteAId = siteARes.body.data.id as string;

    const siteBRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgB}/sites`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({
        code: 'RES-01',
        name: 'Other Basin',
        siteType: 'RESERVOIR',
        region: 'South',
        latitude: 19.0,
        longitude: 72.8,
      });
    expect(siteBRes.status).toBe(201);

    // Cross-tenant access to Org A site rejected (403)
    const crossSiteGet = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgA}/sites/${siteAId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(crossSiteGet.status).toBe(403);

    // Invalid parameter/unit rejected (400)
    const badUnitRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/sites/${siteAId}/sensors`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        serialNumber: `SN-BAD-${suffix}`,
        parameter: 'PH',
        unit: 'NTU',
        installedAt: '2026-12-31T10:00:00Z',
      });
    expect(badUnitRes.status).toBe(400);

    // OPERATOR registers valid sensor
    const sensorRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/sites/${siteAId}/sensors`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        serialNumber: `SN-PH-${suffix}`,
        parameter: 'PH',
        unit: 'pH',
        installedAt: '2026-12-31T10:00:00Z',
      });
    expect(sensorRes.status).toBe(201);
    const sensorId = sensorRes.body.data.id as string;

    // Duplicate serial number in same org rejected (409)
    const dupSerialRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/sites/${siteAId}/sensors`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        serialNumber: `SN-PH-${suffix}`,
        parameter: 'PH',
        unit: 'pH',
        installedAt: '2026-12-31T10:00:00Z',
      });
    expect(dupSerialRes.status).toBe(409);

    // OPERATOR can update operational status, cannot update parameter/unit (403)
    const opStatusUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ status: 'CALIBRATING' });
    expect(opStatusUpdate.status).toBe(200);
    expect(opStatusUpdate.body.data.status).toBe('CALIBRATING');

    const opConfigUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ parameter: 'TURBIDITY', unit: 'NTU' });
    expect(opConfigUpdate.status).toBe(403);

    // ADMIN can update parameter/unit while no readings exist
    const adminConfigUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ parameter: 'TURBIDITY', unit: 'NTU' });
    expect(adminConfigUpdate.status).toBe(200);
    expect(adminConfigUpdate.body.data.parameter).toBe('TURBIDITY');

    // Once a WaterReading exists, parameter/unit change is blocked (409 SENSOR_HAS_READINGS)
    await prisma.waterReading.create({
      data: {
        organizationId: orgA,
        siteId: siteAId,
        sensorId,
        parameter: 'TURBIDITY',
        value: 1.5,
        unit: 'NTU',
        recordedAt: new Date('2026-12-31T12:00:00Z'),
      },
    });

    const blockedConfigUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ parameter: 'PH', unit: 'pH' });
    expect(blockedConfigUpdate.status).toBe(409);
    expect(blockedConfigUpdate.body.code).toBe('SENSOR_HAS_READINGS');

    // Partial unit-only update (compatible with TURBIDITY) is also blocked when readings exist
    const blockedPartialUnitUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ unit: 'FNU' });
    expect(blockedPartialUnitUpdate.status).toBe(409);
    expect(blockedPartialUnitUpdate.body.code).toBe('SENSOR_HAS_READINGS');

    // Partial incompatible unit-only update is rejected with 400 VALIDATION_ERROR
    const badPartialUnitUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ unit: 'pH' });
    expect(badPartialUnitUpdate.status).toBe(400);
    expect(badPartialUnitUpdate.body.code).toBe('VALIDATION_ERROR');

    // Operational status update still allowed while site is active
    const statusAfterReading = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ status: 'ONLINE' });
    expect(statusAfterReading.status).toBe(200);

    // VIEWER can read sites & sensors
    const viewerListSensors = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgA}/sensors`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerListSensors.status).toBe(200);
    expect(viewerListSensors.body.data).toHaveLength(1);
  });

  it('preserves sensors on archived sites, blocks mutations, and handles concurrency safely', async () => {
    const suffix = `${Date.now()}-conc`;
    const ownerToken = await registerUser(`owner-${suffix}@aquatrace.io`);
    const orgId = await createOrg(ownerToken, `org-conc-${suffix}`);

    const siteRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'SITE-CONC',
        name: 'Concurrency Site',
        siteType: 'TREATMENT_PLANT',
        region: 'Central',
        latitude: 35.0,
        longitude: 139.0,
      });
    const siteId = siteRes.body.data.id as string;

    const sensorRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites/${siteId}/sensors`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        serialNumber: `SN-CONC-1-${suffix}`,
        parameter: 'PH',
        unit: 'pH',
        installedAt: '2026-12-31T10:00:00Z',
      });
    const sensorId = sensorRes.body.data.id as string;

    // Concurrent site archive vs new sensor registration
    const [archiveRes, concurrentRegRes] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/sites/${siteId}/archive`)
        .set('Authorization', `Bearer ${ownerToken}`),
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/sites/${siteId}/sensors`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          serialNumber: `SN-CONC-2-${suffix}`,
          parameter: 'CHLORINE',
          unit: 'ppm',
          installedAt: '2026-12-31T10:05:00Z',
        }),
    ]);
    expect(archiveRes.status).toBe(200);
    expect([201, 409]).toContain(concurrentRegRes.status);

    // After site is archived:
    // 1. Existing sensor remains readable
    const getSensor = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(getSensor.status).toBe(200);

    // 2. Updating archived site is blocked (409)
    const patchArchivedSite = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/sites/${siteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Should Fail' });
    expect(patchArchivedSite.status).toBe(409);

    // 3. Registering new sensor under archived site is blocked (409)
    const regUnderArchived = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites/${siteId}/sensors`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        serialNumber: `SN-AFTER-${suffix}`,
        parameter: 'TDS',
        unit: 'ppm',
        installedAt: '2026-12-31T10:10:00Z',
      });
    expect(regUnderArchived.status).toBe(409);

    // 4. Updating sensor under archived site is blocked (409)
    const patchSensorUnderArchived = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/sensors/${sensorId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'OFFLINE' });
    expect(patchSensorUnderArchived.status).toBe(409);

    // 5. Concurrent site archival vs. sensor update (parent-first lock ordering, no deadlock)
    const site2Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'SITE-CONC-2',
        name: 'Concurrency Site 2',
        siteType: 'WELL',
        region: 'Central',
        latitude: 35.1,
        longitude: 139.1,
      });
    const site2Id = site2Res.body.data.id as string;

    const sensor2Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/sites/${site2Id}/sensors`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        serialNumber: `SN-CONC-UPD-${suffix}`,
        parameter: 'PH',
        unit: 'pH',
        installedAt: '2026-12-31T10:00:00Z',
      });
    const sensor2Id = sensor2Res.body.data.id as string;

    const [archive2Res, concurrentUpdateRes] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/sites/${site2Id}/archive`)
        .set('Authorization', `Bearer ${ownerToken}`),
      request(app.getHttpServer())
        .patch(`/api/v1/organizations/${orgId}/sensors/${sensor2Id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ status: 'CALIBRATING' }),
    ]);
    expect(archive2Res.status).toBe(200);
    expect([200, 409]).toContain(concurrentUpdateRes.status);
  });
});

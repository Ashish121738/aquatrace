import { INestApplication, RequestMethod } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { APP_ENV } from '../src/config/env.module';
import type { AppEnv } from '../src/config/env.schema';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
const TEST_JWT_SECRET = 'e2e-test-jwt-secret-minimum-32-characters-long';

describe.skipIf(!hasDatabaseUrl)('Auth, RBAC & Organizations E2E', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const createdUserEmails: string[] = [];
  const createdOrgSlugs: string[] = [];

  const testEnv: AppEnv = {
    NODE_ENV: 'test',
    PORT: 4000,
    CORS_ORIGIN: 'http://localhost:3000',
    DATABASE_URL: process.env.DATABASE_URL ?? '',
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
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

  async function registerUser(email: string, password = 'StrongPassword!123') {
    createdUserEmails.push(email.trim().toLowerCase());
    return request(app.getHttpServer()).post('/api/v1/auth/register').send({
      email,
      password,
      fullName: 'Test User',
    });
  }

  it('handles registration, case-insensitive duplicate email, login, and invalid password', async () => {
    const suffix = `${Date.now()}-reg`;
    const email = `Owner.${suffix}@AquaTrace.IO`;
    const regRes = await registerUser(email);

    expect(regRes.status).toBe(201);
    expect(regRes.body.success).toBe(true);
    expect(regRes.body.data.user.email).toBe(email.toLowerCase());
    expect(regRes.body.data.user.passwordHash).toBeUndefined();
    expect(regRes.body.data.tokens.accessToken).toBeTruthy();
    expect(regRes.body.data.tokens.refreshToken).toBeTruthy();

    // Case-insensitive duplicate email rejected
    const dupRes = await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      email: email.toLowerCase(),
      password: 'StrongPassword!123',
      fullName: 'Duplicate User',
    });
    expect(dupRes.status).toBe(409);

    // Wrong password rejected
    const badLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email: email.toLowerCase(),
      password: 'WrongPassword!123',
    });
    expect(badLogin.status).toBe(401);

    // Valid login succeeds
    const goodLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: `  ${email}  `,
        password: 'StrongPassword!123',
      });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.data.tokens.accessToken).toBeTruthy();
  });

  it('rejects expired and invalid JWTs on protected endpoints', async () => {
    const suffix = `${Date.now()}-jwt`;
    const email = `jwt-${suffix}@aquatrace.io`;
    const regRes = await registerUser(email);
    const userId = regRes.body.data.user.id as string;

    // Unauthenticated rejected
    const noAuth = await request(app.getHttpServer()).get('/api/v1/auth/me');
    expect(noAuth.status).toBe(401);

    // Expired JWT rejected
    const expiredToken = jwt.sign({ email }, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      issuer: 'aquatrace-api',
      audience: 'aquatrace-client',
      subject: userId,
      expiresIn: -10,
    });
    const expRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expRes.status).toBe(401);

    // Wrong issuer rejected
    const wrongIssuer = jwt.sign({ email }, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      issuer: 'other-issuer',
      audience: 'aquatrace-client',
      subject: userId,
      expiresIn: 900,
    });
    const issRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${wrongIssuer}`);
    expect(issRes.status).toBe(401);

    // Valid token succeeds
    const validRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${regRes.body.data.tokens.accessToken as string}`);
    expect(validRes.status).toBe(200);
    expect(validRes.body.data.email).toBe(email);
  });

  it('rotates refresh tokens atomically, detects reuse, and revokes only the affected family', async () => {
    const suffix = `${Date.now()}-rot`;
    const email = `rot-${suffix}@aquatrace.io`;
    const regRes = await registerUser(email);
    const family1InitialRefresh = regRes.body.data.tokens.refreshToken as string;

    // Second independent device/session login (family 2)
    const login2Res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email,
      password: 'StrongPassword!123',
    });
    expect(login2Res.status).toBe(200);
    const family2Refresh = login2Res.body.data.tokens.refreshToken as string;

    // Rotate family 1 token
    const rot1Res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: family1InitialRefresh });
    expect(rot1Res.status).toBe(200);
    const family1RotatedRefresh = rot1Res.body.data.tokens.refreshToken as string;
    expect(family1RotatedRefresh).not.toBe(family1InitialRefresh);

    // Reuse old family 1 token -> must fail AND revoke family 1 (including rotated token)
    const reuseRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: family1InitialRefresh });
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.code).toBe('REFRESH_TOKEN_REUSE_DETECTED');

    const family1AfterRevoke = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: family1RotatedRefresh });
    expect(family1AfterRevoke.status).toBe(401);

    // Family 2 (other device) MUST remain active!
    const family2Res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: family2Refresh });
    expect(family2Res.status).toBe(200);
    const family2NextRefresh = family2Res.body.data.tokens.refreshToken as string;

    // Third independent session (family 3) to verify concurrent race on family 2 only affects family 2
    const login3Res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email,
      password: 'StrongPassword!123',
    });
    expect(login3Res.status).toBe(200);
    const family3Refresh = login3Res.body.data.tokens.refreshToken as string;

    // Concurrent refresh race on family2NextRefresh: only one succeeds
    const [raceA, raceB] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: family2NextRefresh }),
      request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: family2NextRefresh }),
    ]);
    const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    // Family 3 must still be active
    const family3Res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: family3Refresh });
    expect(family3Res.status).toBe(200);
  });

  it('handles logout and blocks disabled users across login, refresh, and access tokens', async () => {
    const suffix = `${Date.now()}-dis`;
    const email = `dis-${suffix}@aquatrace.io`;
    const regRes = await registerUser(email);
    const userId = regRes.body.data.user.id as string;
    const accessToken = regRes.body.data.tokens.accessToken as string;
    const refreshToken = regRes.body.data.tokens.refreshToken as string;

    // Logout revokes the session
    const logoutRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken });
    expect(logoutRes.status).toBe(200);

    const afterLogoutRefresh = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken });
    expect(afterLogoutRefresh.status).toBe(401);

    // Re-login then disable user
    const loginRes = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email,
      password: 'StrongPassword!123',
    });
    const activeAccess = loginRes.body.data.tokens.accessToken as string;
    const activeRefresh = loginRes.body.data.tokens.refreshToken as string;

    await prisma.user.update({
      where: { id: userId },
      data: { status: 'DISABLED' },
    });

    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${activeAccess}`);
    expect(meRes.status).toBe(401);

    const disabledRefresh = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: activeRefresh });
    expect(disabledRefresh.status).toBe(401);

    const disabledLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email,
      password: 'StrongPassword!123',
    });
    expect(disabledLogin.status).toBe(401);
  });

  it('enforces tenant isolation, RBAC matrix, and last-OWNER protection', async () => {
    const suffix = `${Date.now()}-rbac`;
    const ownerEmail = `owner-${suffix}@aquatrace.io`;
    const adminEmail = `admin-${suffix}@aquatrace.io`;
    const viewerEmail = `viewer-${suffix}@aquatrace.io`;
    const outsiderEmail = `outsider-${suffix}@aquatrace.io`;

    const [ownerReg, adminReg, viewerReg, outsiderReg] = await Promise.all([
      registerUser(ownerEmail),
      registerUser(adminEmail),
      registerUser(viewerEmail),
      registerUser(outsiderEmail),
    ]);

    const ownerToken = ownerReg.body.data.tokens.accessToken as string;
    const adminToken = adminReg.body.data.tokens.accessToken as string;
    const viewerToken = viewerReg.body.data.tokens.accessToken as string;
    const outsiderToken = outsiderReg.body.data.tokens.accessToken as string;

    // Owner creates Org
    const orgSlug = `org-${suffix}`;
    createdOrgSlugs.push(orgSlug);
    const createOrgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ slug: orgSlug, name: 'AquaTrace Municipal' });
    expect(createOrgRes.status).toBe(201);
    const orgId = createOrgRes.body.data.id as string;

    // Owner adds Admin and Viewer
    const addAdminRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: adminEmail, role: 'ADMIN' });
    expect(addAdminRes.status).toBe(201);
    const adminMemberId = addAdminRes.body.data.id as string;

    const addViewerRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'VIEWER' });
    expect(addViewerRes.status).toBe(201);
    const viewerMemberId = addViewerRes.body.data.id as string;

    // Outsider cannot access org (403)
    const outsiderGet = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderGet.status).toBe(403);

    // Viewer can read org, cannot update org or list/add members
    const viewerGet = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerGet.status).toBe(200);

    const viewerPatch = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Hacked' });
    expect(viewerPatch.status).toBe(403);

    const viewerMembers = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerMembers.status).toBe(403);

    // Admin can update org, cannot promote viewer to OWNER
    const adminPatch = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'AquaTrace Regional' });
    expect(adminPatch.status).toBe(200);

    const adminEscalate = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/members/${viewerMemberId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'OWNER' });
    expect(adminEscalate.status).toBe(403);

    // Find owner member ID
    const membersRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(membersRes.status).toBe(200);
    const ownerMember = (membersRes.body.data as Array<{ id: string; role: string }>).find(
      (m) => m.role === 'OWNER',
    );
    expect(ownerMember).toBeDefined();

    // Last OWNER cannot be demoted or removed
    const demoteLastOwner = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/members/${ownerMember!.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'ADMIN' });
    expect(demoteLastOwner.status).toBe(409);
    expect(demoteLastOwner.body.code).toBe('LAST_OWNER_PROTECTED');

    const removeLastOwner = await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${orgId}/members/${ownerMember!.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(removeLastOwner.status).toBe(409);
    expect(removeLastOwner.body.code).toBe('LAST_OWNER_PROTECTED');

    // Once a second OWNER exists, concurrent demotion of both OWNERs must allow only one
    const promoteAdmin = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/members/${adminMemberId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'OWNER' });
    expect(promoteAdmin.status).toBe(200);

    const [demoteOwner1, demoteOwner2] = await Promise.all([
      request(app.getHttpServer())
        .patch(`/api/v1/organizations/${orgId}/members/${ownerMember!.id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ role: 'ADMIN' }),
      request(app.getHttpServer())
        .patch(`/api/v1/organizations/${orgId}/members/${adminMemberId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'ADMIN' }),
    ]);
    const demoteStatuses = [demoteOwner1.status, demoteOwner2.status].sort((a, b) => a - b);
    expect(demoteStatuses).toEqual([200, 409]);
  });
});

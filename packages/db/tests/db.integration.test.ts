import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../src';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
if (!hasDatabaseUrl && process.env.REQUIRE_DB_TESTS === 'true') {
  throw new Error('REQUIRE_DB_TESTS=true but DATABASE_URL is not set.');
}

describe.skipIf(!hasDatabaseUrl)('PostgreSQL Schema & Tenant Isolation Integration', () => {
  const prisma = new PrismaClient();
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organizationMember.deleteMany({
        where: { organizationId: { in: createdOrgIds } },
      });
      await prisma.alert.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.traceEvent.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.waterReading.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.sensor.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.monitoringSite.deleteMany({
        where: { organizationId: { in: createdOrgIds } },
      });
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('enforces organization-scoped site codes and serial numbers', async () => {
    const suffix = Date.now().toString();
    const orgA = await prisma.organization.create({
      data: { slug: `org-a-${suffix}`, name: 'Org A' },
    });
    const orgB = await prisma.organization.create({
      data: { slug: `org-b-${suffix}`, name: 'Org B' },
    });
    createdOrgIds.push(orgA.id, orgB.id);

    const siteA = await prisma.monitoringSite.create({
      data: {
        organizationId: orgA.id,
        code: 'RES-01',
        name: 'Org A Reservoir',
        siteType: 'RESERVOIR',
        region: 'North',
        latitude: 28.6,
        longitude: 77.2,
      },
    });

    const siteB = await prisma.monitoringSite.create({
      data: {
        organizationId: orgB.id,
        code: 'RES-01',
        name: 'Org B Reservoir',
        siteType: 'RESERVOIR',
        region: 'South',
        latitude: 19.0,
        longitude: 72.8,
      },
    });

    expect(siteA.code).toBe('RES-01');
    expect(siteB.code).toBe('RES-01');

    await expect(
      prisma.monitoringSite.create({
        data: {
          organizationId: orgA.id,
          code: 'RES-01',
          name: 'Duplicate in Org A',
          siteType: 'WELL',
          region: 'North',
          latitude: 28.7,
          longitude: 77.3,
        },
      }),
    ).rejects.toThrow();
  });

  it('prevents cross-tenant and cross-site child references via composite foreign keys', async () => {
    const suffix = `${Date.now()}-fk`;
    const orgA = await prisma.organization.create({
      data: { slug: `org-fk-a-${suffix}`, name: 'Org FK A' },
    });
    const orgB = await prisma.organization.create({
      data: { slug: `org-fk-b-${suffix}`, name: 'Org FK B' },
    });
    createdOrgIds.push(orgA.id, orgB.id);

    const siteA1 = await prisma.monitoringSite.create({
      data: {
        organizationId: orgA.id,
        code: 'SITE-1',
        name: 'Site A1',
        siteType: 'RESERVOIR',
        region: 'East',
        latitude: 12.9,
        longitude: 77.6,
      },
    });

    const siteA2 = await prisma.monitoringSite.create({
      data: {
        organizationId: orgA.id,
        code: 'SITE-2',
        name: 'Site A2',
        siteType: 'TREATMENT_PLANT',
        region: 'East',
        latitude: 13.0,
        longitude: 77.7,
      },
    });

    const siteB1 = await prisma.monitoringSite.create({
      data: {
        organizationId: orgB.id,
        code: 'SITE-1',
        name: 'Site B1',
        siteType: 'RESERVOIR',
        region: 'West',
        latitude: 22.5,
        longitude: 88.3,
      },
    });

    const sensorA1 = await prisma.sensor.create({
      data: {
        organizationId: orgA.id,
        siteId: siteA1.id,
        serialNumber: `SN-${suffix}`,
        parameter: 'PH',
        unit: 'pH',
        installedAt: new Date('2026-12-31T10:00:00Z'),
      },
    });

    // Cross-tenant: Org B trying to attach a sensor to Org A's site
    await expect(
      prisma.sensor.create({
        data: {
          organizationId: orgB.id,
          siteId: siteA1.id,
          serialNumber: `SN-CROSS-${suffix}`,
          parameter: 'PH',
          unit: 'pH',
          installedAt: new Date('2026-12-31T10:00:00Z'),
        },
      }),
    ).rejects.toThrow();

    // Cross-site within same org: reading at siteA2 referencing sensor at siteA1
    await expect(
      prisma.waterReading.create({
        data: {
          organizationId: orgA.id,
          siteId: siteA2.id,
          sensorId: sensorA1.id,
          parameter: 'PH',
          value: 7.2,
          unit: 'pH',
          recordedAt: new Date('2026-12-31T11:00:00Z'),
        },
      }),
    ).rejects.toThrow();

    // Cross-tenant trace event
    await expect(
      prisma.traceEvent.create({
        data: {
          organizationId: orgB.id,
          siteId: siteA1.id,
          batchCode: `BATCH-${suffix}`,
          eventType: 'INTAKE',
          volumeLiters: 500,
          occurredAt: new Date('2026-12-31T11:00:00Z'),
        },
      }),
    ).rejects.toThrow();

    // Valid reading on siteA1 + cross-site alert check
    const readingA1 = await prisma.waterReading.create({
      data: {
        organizationId: orgA.id,
        siteId: siteA1.id,
        sensorId: sensorA1.id,
        parameter: 'PH',
        value: 7.4,
        unit: 'pH',
        recordedAt: new Date('2026-12-31T11:05:00Z'),
      },
    });

    await expect(
      prisma.alert.create({
        data: {
          organizationId: orgA.id,
          siteId: siteB1.id,
          readingId: readingA1.id,
          severity: 'HIGH',
          source: 'THRESHOLD_RULE',
          title: 'Cross-tenant alert',
          description: 'Should be rejected by composite FK',
          detectedAt: new Date('2026-12-31T11:06:00Z'),
        },
      }),
    ).rejects.toThrow();
  });

  it('enforces PostgreSQL CHECK constraints, idempotency_key, and RESTRICT deletion', async () => {
    const suffix = `${Date.now()}-chk`;
    const org = await prisma.organization.create({
      data: { slug: `org-chk-${suffix}`, name: 'Org Check' },
    });
    createdOrgIds.push(org.id);

    // Invalid latitude > 90
    await expect(
      prisma.monitoringSite.create({
        data: {
          organizationId: org.id,
          code: 'BAD-LAT',
          name: 'Bad Lat',
          siteType: 'WELL',
          region: 'North',
          latitude: 95,
          longitude: 10,
        },
      }),
    ).rejects.toThrow();

    const site = await prisma.monitoringSite.create({
      data: {
        organizationId: org.id,
        code: 'GOOD-SITE',
        name: 'Good Site',
        siteType: 'WELL',
        region: 'North',
        latitude: 45,
        longitude: 10,
      },
    });

    // Negative trace volume
    await expect(
      prisma.traceEvent.create({
        data: {
          organizationId: org.id,
          siteId: site.id,
          batchCode: `NEG-${suffix}`,
          eventType: 'STORAGE',
          volumeLiters: -10,
          occurredAt: new Date('2026-12-31T11:00:00Z'),
        },
      }),
    ).rejects.toThrow();

    // Alert resolved_at < detected_at
    await expect(
      prisma.alert.create({
        data: {
          organizationId: org.id,
          siteId: site.id,
          severity: 'MEDIUM',
          source: 'THRESHOLD_RULE',
          title: 'Invalid timestamps',
          description: 'Resolved before detected',
          detectedAt: new Date('2026-12-31T12:00:00Z'),
          resolvedAt: new Date('2026-12-31T11:00:00Z'),
        },
      }),
    ).rejects.toThrow();

    // Idempotency key uniqueness vs NULL allowance
    const idemKey = `idem-${suffix}`;
    await prisma.waterReading.create({
      data: {
        organizationId: org.id,
        siteId: site.id,
        parameter: 'PH',
        value: 7.0,
        unit: 'pH',
        idempotencyKey: idemKey,
        recordedAt: new Date('2026-12-31T12:00:00Z'),
      },
    });

    await expect(
      prisma.waterReading.create({
        data: {
          organizationId: org.id,
          siteId: site.id,
          parameter: 'PH',
          value: 7.0,
          unit: 'pH',
          idempotencyKey: idemKey,
          recordedAt: new Date('2026-12-31T12:00:00Z'),
        },
      }),
    ).rejects.toThrow();

    // Multiple NULL idempotency keys should succeed
    await prisma.waterReading.createMany({
      data: [
        {
          organizationId: org.id,
          siteId: site.id,
          parameter: 'PH',
          value: 7.1,
          unit: 'pH',
          recordedAt: new Date('2026-12-31T12:01:00Z'),
        },
        {
          organizationId: org.id,
          siteId: site.id,
          parameter: 'PH',
          value: 7.2,
          unit: 'pH',
          recordedAt: new Date('2026-12-31T12:02:00Z'),
        },
      ],
    });

    // RESTRICT prevents hard delete when readings exist
    await expect(prisma.monitoringSite.delete({ where: { id: site.id } })).rejects.toThrow();

    // Soft archival succeeds
    const archived = await prisma.monitoringSite.update({
      where: { id: site.id },
      data: { archivedAt: new Date('2026-12-31T13:00:00Z') },
    });
    expect(archived.archivedAt).not.toBeNull();
  });

  it('enforces normalized email CHECK, org memberships, and refresh token family revocation', async () => {
    const suffix = `${Date.now()}-auth`;

    // Mixed-case or untrimmed email rejected by PostgreSQL CHECK constraint
    await expect(
      prisma.user.create({
        data: {
          email: `MixedCase-${suffix}@Example.com`,
          passwordHash: 'argon2id-placeholder-hash',
          fullName: 'Bad Email User',
        },
      }),
    ).rejects.toThrow();

    const user = await prisma.user.create({
      data: {
        email: `owner-${suffix}@example.com`,
        passwordHash: 'argon2id-placeholder-hash',
        fullName: 'Owner User',
      },
    });
    createdUserIds.push(user.id);

    const org = await prisma.organization.create({
      data: { slug: `org-auth-${suffix}`, name: 'Org Auth' },
    });
    createdOrgIds.push(org.id);

    await prisma.organizationMember.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        role: 'OWNER',
      },
    });

    // Duplicate membership for same (org, user) rejected
    await expect(
      prisma.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: 'ADMIN',
        },
      }),
    ).rejects.toThrow();

    // Refresh token family isolation
    const familyA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const familyB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const expiresAt = new Date('2027-01-07T00:00:00Z');

    await prisma.refreshToken.createMany({
      data: [
        {
          userId: user.id,
          familyId: familyA,
          tokenHash: `hash-a1-${suffix}`,
          expiresAt,
        },
        {
          userId: user.id,
          familyId: familyB,
          tokenHash: `hash-b1-${suffix}`,
          expiresAt,
        },
      ],
    });

    // Revoking family A leaves family B active
    await prisma.refreshToken.updateMany({
      where: { familyId: familyA, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'REUSE_DETECTED' },
    });

    const familyAToken = await prisma.refreshToken.findUnique({
      where: { tokenHash: `hash-a1-${suffix}` },
    });
    const familyBToken = await prisma.refreshToken.findUnique({
      where: { tokenHash: `hash-b1-${suffix}` },
    });

    expect(familyAToken?.revokedAt).not.toBeNull();
    expect(familyAToken?.revokedReason).toBe('REUSE_DETECTED');
    expect(familyBToken?.revokedAt).toBeNull();
  });
});

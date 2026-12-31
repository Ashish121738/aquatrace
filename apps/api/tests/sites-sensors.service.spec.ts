import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../src/prisma/prisma.service';
import { SensorsService } from '../src/sensors/sensors.service';
import { SitesService } from '../src/sites/sites.service';

const ORG_ID = '00000000-0000-4000-8000-000000000001';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const SENSOR_ID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-31T12:00:00Z');

describe('SitesService & SensorsService Unit Tests', () => {
  it('SitesService rejects updating an archived site with ConflictException', async () => {
    const mockTx = {
      $queryRaw: async () => [{ id: SITE_ID, archived_at: NOW }],
    };
    const mockPrisma = {
      $transaction: async <T>(fn: (tx: typeof mockTx) => Promise<T>) => fn(mockTx),
    } as unknown as PrismaService;

    const service = new SitesService(mockPrisma);
    await expect(service.update(ORG_ID, SITE_ID, { name: 'Updated' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('SitesService throws NotFoundException when site is missing', async () => {
    const mockPrisma = {
      monitoringSite: {
        findFirst: async () => null,
      },
    } as unknown as PrismaService;

    const service = new SitesService(mockPrisma);
    await expect(service.getById(ORG_ID, SITE_ID)).rejects.toThrow(NotFoundException);
  });

  it('SensorsService rejects OPERATOR attempting to change parameter or unit', async () => {
    const mockPrisma = {} as PrismaService;
    const service = new SensorsService(mockPrisma);

    await expect(
      service.update(ORG_ID, SENSOR_ID, 'OPERATOR', { parameter: 'PH' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.update(ORG_ID, SENSOR_ID, 'OPERATOR', { unit: 'NTU' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('SensorsService rejects mismatched effective parameter/unit on partial update', async () => {
    const mockTx = {
      sensor: {
        findFirst: async (args: { select?: unknown }) =>
          args.select
            ? { siteId: SITE_ID }
            : {
                id: SENSOR_ID,
                organizationId: ORG_ID,
                siteId: SITE_ID,
                serialNumber: 'SN-1',
                parameter: 'PH',
                unit: 'pH',
                status: 'ONLINE',
                installedAt: NOW,
                lastSeenAt: null,
                archivedAt: null,
                createdAt: NOW,
                updatedAt: NOW,
              },
      },
      $queryRaw: async () => [{ id: SITE_ID, archived_at: null }],
    };
    const mockPrisma = {
      $transaction: async <T>(fn: (tx: typeof mockTx) => Promise<T>) => fn(mockTx),
    } as unknown as PrismaService;

    const service = new SensorsService(mockPrisma);
    await expect(service.update(ORG_ID, SENSOR_ID, 'ADMIN', { unit: 'NTU' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('SensorsService rejects parameter/unit change when historical WaterReadings exist', async () => {
    const mockTx = {
      sensor: {
        findFirst: async (args: { select?: unknown }) =>
          args.select
            ? { siteId: SITE_ID }
            : {
                id: SENSOR_ID,
                organizationId: ORG_ID,
                siteId: SITE_ID,
                serialNumber: 'SN-1',
                parameter: 'PH',
                unit: 'pH',
                status: 'ONLINE',
                installedAt: NOW,
                lastSeenAt: null,
                archivedAt: null,
                createdAt: NOW,
                updatedAt: NOW,
              },
      },
      waterReading: {
        count: async () => 5,
      },
      $queryRaw: async () => [{ id: SITE_ID, archived_at: null }],
    };
    const mockPrisma = {
      $transaction: async <T>(fn: (tx: typeof mockTx) => Promise<T>) => fn(mockTx),
    } as unknown as PrismaService;

    const service = new SensorsService(mockPrisma);
    await expect(
      service.update(ORG_ID, SENSOR_ID, 'ADMIN', { parameter: 'TURBIDITY', unit: 'NTU' }),
    ).rejects.toThrow(ConflictException);
  });
});

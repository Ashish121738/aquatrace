import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@aquatrace/db';
import { describe, expect, it } from 'vitest';
import { AlertsService } from '../src/alerts/alerts.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { ReadingsService } from '../src/readings/readings.service';
import { TraceEventsService } from '../src/trace-events/trace-events.service';

const ORG_ID = '00000000-0000-4000-8000-000000000001';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_SITE_ID = '11111111-1111-4111-8111-111111111112';
const SENSOR_ID = '22222222-2222-4222-8222-222222222222';
const READING_ID = '33333333-3333-4333-8333-333333333333';
const ALERT_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-31T12:00:00Z');

describe('ReadingsService, AlertsService & TraceEventsService Unit Tests', () => {
  it('ReadingsService detects idempotency payload mismatch including nullable sensorId', async () => {
    const mockPrisma = {
      waterReading: {
        findUnique: async () => ({
          id: READING_ID,
          organizationId: ORG_ID,
          siteId: SITE_ID,
          sensorId: SENSOR_ID,
          parameter: 'PH',
          value: 7.2,
          unit: 'pH',
          qualityFlag: 'VALID',
          source: 'IMPORT',
          idempotencyKey: 'key-1',
          recordedAt: NOW,
          ingestedAt: NOW,
          archivedAt: null,
        }),
      },
    } as unknown as PrismaService;

    const service = new ReadingsService(mockPrisma);
    await expect(
      service.ingest(ORG_ID, {
        siteId: SITE_ID,
        sensorId: null,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        qualityFlag: 'VALID',
        source: 'IMPORT',
        idempotencyKey: 'key-1',
        recordedAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('ReadingsService recovers targeted P2002 outside failed transaction and rethrows unrelated P2002', async () => {
    let findCount = 0;
    const storedRow = {
      id: READING_ID,
      organizationId: ORG_ID,
      siteId: SITE_ID,
      sensorId: SENSOR_ID,
      parameter: 'PH' as const,
      value: 7.1,
      unit: 'pH',
      qualityFlag: 'VALID' as const,
      source: 'SENSOR' as const,
      idempotencyKey: 'race-key',
      recordedAt: NOW,
      ingestedAt: NOW,
      archivedAt: null,
    };

    const mockPrismaIdem = {
      waterReading: {
        findUnique: async () => {
          findCount += 1;
          return findCount === 1 ? null : storedRow;
        },
      },
      $transaction: async () => {
        throw new Prisma.PrismaClientKnownRequestError('Unique', {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['organization_id', 'idempotency_key'] },
        });
      },
    } as unknown as PrismaService;

    const serviceIdem = new ReadingsService(mockPrismaIdem);
    const result = await serviceIdem.ingest(ORG_ID, {
      siteId: SITE_ID,
      sensorId: SENSOR_ID,
      parameter: 'PH',
      value: 7.1,
      unit: 'pH',
      qualityFlag: 'VALID',
      source: 'SENSOR',
      idempotencyKey: 'race-key',
      recordedAt: NOW.toISOString(),
    });
    expect(result.replayed).toBe(true);
    expect(result.reading.id).toBe(READING_ID);

    const mockPrismaUnrelated = {
      waterReading: { findUnique: async () => null },
      $transaction: async () => {
        throw new Prisma.PrismaClientKnownRequestError('Unique', {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['other_constraint'] },
        });
      },
    } as unknown as PrismaService;

    const serviceUnrelated = new ReadingsService(mockPrismaUnrelated);
    await expect(
      serviceUnrelated.ingest(ORG_ID, {
        siteId: SITE_ID,
        sensorId: SENSOR_ID,
        parameter: 'PH',
        value: 7.1,
        unit: 'pH',
        qualityFlag: 'VALID',
        source: 'SENSOR',
        idempotencyKey: 'race-key',
        recordedAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(Prisma.PrismaClientKnownRequestError);
  });

  it('ReadingsService replays archived reading on matching idempotencyKey and rejects mismatch', async () => {
    const archivedRow = {
      id: READING_ID,
      organizationId: ORG_ID,
      siteId: SITE_ID,
      sensorId: SENSOR_ID,
      parameter: 'PH' as const,
      value: 7.2,
      unit: 'pH',
      qualityFlag: 'VALID' as const,
      source: 'SENSOR' as const,
      idempotencyKey: 'archived-key-1',
      recordedAt: NOW,
      ingestedAt: NOW,
      archivedAt: NOW,
    };

    const mockPrisma = {
      waterReading: {
        findUnique: async () => archivedRow,
      },
    } as unknown as PrismaService;

    const service = new ReadingsService(mockPrisma);
    const replay = await service.ingest(ORG_ID, {
      siteId: SITE_ID,
      sensorId: SENSOR_ID,
      parameter: 'PH',
      value: 7.2,
      unit: 'pH',
      qualityFlag: 'VALID',
      source: 'SENSOR',
      idempotencyKey: 'archived-key-1',
      recordedAt: NOW.toISOString(),
    });
    expect(replay.replayed).toBe(true);
    expect(replay.reading.archivedAt).toBe(NOW.toISOString());

    await expect(
      service.ingest(ORG_ID, {
        siteId: SITE_ID,
        sensorId: SENSOR_ID,
        parameter: 'PH',
        value: 9.9,
        unit: 'pH',
        qualityFlag: 'VALID',
        source: 'SENSOR',
        idempotencyKey: 'archived-key-1',
        recordedAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('AlertsService rejects cross-site readingId, archived readingId, and invalid lifecycle transitions', async () => {
    let queryCall = 0;
    const mockTxCreate = {
      $queryRaw: async () => {
        queryCall += 1;
        return queryCall === 1
          ? [{ id: SITE_ID, archived_at: null }]
          : [{ id: READING_ID, site_id: OTHER_SITE_ID, archived_at: null }];
      },
    };
    const mockPrismaCreate = {
      $transaction: async <T>(fn: (tx: typeof mockTxCreate) => Promise<T>) => fn(mockTxCreate),
    } as unknown as PrismaService;

    const alertsService = new AlertsService(mockPrismaCreate);
    await expect(
      alertsService.create(ORG_ID, {
        siteId: SITE_ID,
        readingId: READING_ID,
        severity: 'HIGH',
        source: 'THRESHOLD_RULE',
        title: 'Mismatch',
        description: 'Reading belongs to another site',
        detectedAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(BadRequestException);

    let archivedCall = 0;
    const mockTxArchivedReading = {
      $queryRaw: async () => {
        archivedCall += 1;
        return archivedCall === 1
          ? [{ id: SITE_ID, archived_at: null }]
          : [{ id: READING_ID, site_id: SITE_ID, archived_at: NOW }];
      },
    };
    const alertsArchived = new AlertsService({
      $transaction: async <T>(fn: (tx: typeof mockTxArchivedReading) => Promise<T>) =>
        fn(mockTxArchivedReading),
    } as unknown as PrismaService);

    await expect(
      alertsArchived.create(ORG_ID, {
        siteId: SITE_ID,
        readingId: READING_ID,
        severity: 'HIGH',
        source: 'THRESHOLD_RULE',
        title: 'Archived reading alert',
        description: 'Should be rejected',
        detectedAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(ConflictException);

    const mockTxTerminal = {
      $queryRaw: async () => [
        {
          id: ALERT_ID,
          status: 'RESOLVED',
          detected_at: NOW,
          acknowledged_at: NOW,
          resolved_at: NOW,
          archived_at: null,
        },
      ],
    };
    const mockPrismaTerminal = {
      $transaction: async <T>(fn: (tx: typeof mockTxTerminal) => Promise<T>) => fn(mockTxTerminal),
    } as unknown as PrismaService;

    const alertsTerminal = new AlertsService(mockPrismaTerminal);
    await expect(
      alertsTerminal.updateStatus(ORG_ID, ALERT_ID, { status: 'ACKNOWLEDGED' }),
    ).rejects.toThrow(ConflictException);
  });

  it('TraceEventsService rejects archived site and missing site', async () => {
    const mockTxArchived = {
      $queryRaw: async () => [{ id: SITE_ID, archived_at: NOW }],
    };
    const serviceArchived = new TraceEventsService({
      $transaction: async <T>(fn: (tx: typeof mockTxArchived) => Promise<T>) => fn(mockTxArchived),
    } as unknown as PrismaService);

    await expect(
      serviceArchived.create(ORG_ID, {
        batchCode: 'BATCH-1',
        siteId: SITE_ID,
        eventType: 'INTAKE',
        volumeLiters: 500,
        notes: null,
        occurredAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(ConflictException);

    const mockTxMissing = {
      $queryRaw: async () => [],
    };
    const serviceMissing = new TraceEventsService({
      $transaction: async <T>(fn: (tx: typeof mockTxMissing) => Promise<T>) => fn(mockTxMissing),
    } as unknown as PrismaService);

    await expect(
      serviceMissing.create(ORG_ID, {
        batchCode: 'BATCH-1',
        siteId: SITE_ID,
        eventType: 'INTAKE',
        volumeLiters: 500,
        notes: null,
        occurredAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(NotFoundException);
  });
});

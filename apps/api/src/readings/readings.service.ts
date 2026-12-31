import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@aquatrace/db';
import type {
  IngestWaterReadingBodyInput,
  ListReadingsQuery,
  PaginatedResponse,
  QualityFlag,
  ReadingSource,
  WaterParameter,
  WaterReading,
} from '@aquatrace/types';
import { PrismaService } from '../prisma/prisma.service';

interface DbReadingRow {
  id: string;
  organizationId: string;
  siteId: string;
  sensorId: string | null;
  parameter: WaterParameter;
  value: number;
  unit: string;
  qualityFlag: QualityFlag;
  source: ReadingSource;
  idempotencyKey: string | null;
  recordedAt: Date;
  ingestedAt: Date;
  archivedAt: Date | null;
}

interface LockedSiteRow {
  id: string;
  archived_at: Date | null;
}

interface LockedSensorRow {
  id: string;
  site_id: string;
  parameter: WaterParameter;
  unit: string;
  archived_at: Date | null;
}

export interface IngestReadingResult {
  reading: WaterReading;
  replayed: boolean;
}

@Injectable()
export class ReadingsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async ingest(
    organizationId: string,
    input: IngestWaterReadingBodyInput,
  ): Promise<IngestReadingResult> {
    const idempotencyKey = input.idempotencyKey ? input.idempotencyKey.trim() : null;
    const normalizedUnit = input.unit.trim();
    const recordedAtDate = new Date(input.recordedAt);

    if (idempotencyKey !== null) {
      const existing = await this.prisma.waterReading.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId,
            idempotencyKey,
          },
        },
      });

      if (existing) {
        this.assertIdempotencyPayloadMatch(existing, input, normalizedUnit, recordedAtDate);
        return {
          reading: this.serializeReading(existing),
          replayed: true,
        };
      }
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const lockedSites = await tx.$queryRaw<LockedSiteRow[]>`
          SELECT id, archived_at
          FROM monitoring_sites
          WHERE id = ${input.siteId}::uuid AND organization_id = ${organizationId}::uuid
          FOR SHARE
        `;

        const site = lockedSites[0];
        if (!site) {
          throw new NotFoundException({
            code: 'SITE_NOT_FOUND',
            message: 'Monitoring site was not found.',
          });
        }

        if (site.archived_at !== null) {
          throw new ConflictException({
            code: 'SITE_ARCHIVED',
            message: 'Cannot ingest readings for an archived monitoring site.',
          });
        }

        if (input.sensorId !== null) {
          const lockedSensors = await tx.$queryRaw<LockedSensorRow[]>`
            SELECT id, site_id, parameter, unit, archived_at
            FROM sensors
            WHERE id = ${input.sensorId}::uuid AND organization_id = ${organizationId}::uuid
            FOR UPDATE
          `;

          const sensor = lockedSensors[0];
          if (!sensor) {
            throw new NotFoundException({
              code: 'SENSOR_NOT_FOUND',
              message: 'Sensor was not found.',
            });
          }

          if (sensor.site_id !== input.siteId) {
            throw new BadRequestException({
              code: 'SENSOR_SITE_MISMATCH',
              message: 'Sensor does not belong to the specified monitoring site.',
            });
          }

          if (sensor.archived_at !== null) {
            throw new ConflictException({
              code: 'SENSOR_ARCHIVED',
              message: 'Cannot ingest readings for an archived sensor.',
            });
          }

          if (sensor.parameter !== input.parameter || sensor.unit !== normalizedUnit) {
            throw new BadRequestException({
              code: 'SENSOR_PARAMETER_MISMATCH',
              message: 'Reading parameter or unit does not match the registered sensor.',
            });
          }
        }

        const inserted = await tx.waterReading.create({
          data: {
            organizationId,
            siteId: input.siteId,
            sensorId: input.sensorId,
            parameter: input.parameter,
            value: input.value,
            unit: normalizedUnit,
            qualityFlag: input.qualityFlag,
            source: input.source,
            idempotencyKey,
            recordedAt: recordedAtDate,
          },
        });

        if (input.source === 'SENSOR' && input.sensorId !== null) {
          await tx.$executeRaw`
            UPDATE sensors
            SET last_seen_at = ${recordedAtDate}::timestamptz, updated_at = NOW()
            WHERE id = ${input.sensorId}::uuid
              AND organization_id = ${organizationId}::uuid
              AND (last_seen_at IS NULL OR last_seen_at < ${recordedAtDate}::timestamptz)
          `;
        }

        return inserted;
      });

      return {
        reading: this.serializeReading(created),
        replayed: false,
      };
    } catch (error) {
      if (idempotencyKey !== null && this.isIdempotencyKeyViolation(error)) {
        const replayed = await this.prisma.waterReading.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId,
              idempotencyKey,
            },
          },
        });

        if (replayed) {
          this.assertIdempotencyPayloadMatch(replayed, input, normalizedUnit, recordedAtDate);
          return {
            reading: this.serializeReading(replayed),
            replayed: true,
          };
        }
      }

      throw error;
    }
  }

  async list(
    organizationId: string,
    query: ListReadingsQuery,
  ): Promise<PaginatedResponse<WaterReading>> {
    const recordedAtFilter =
      query.from || query.to
        ? {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          }
        : undefined;

    const where = {
      organizationId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(query.siteId ? { siteId: query.siteId } : {}),
      ...(query.sensorId ? { sensorId: query.sensorId } : {}),
      ...(query.parameter ? { parameter: query.parameter } : {}),
      ...(query.qualityFlag ? { qualityFlag: query.qualityFlag } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(recordedAtFilter ? { recordedAt: recordedAtFilter } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.waterReading.count({ where }),
      this.prisma.waterReading.findMany({
        where,
        orderBy: [{ recordedAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: items.map((row) => this.serializeReading(row)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getById(organizationId: string, readingId: string): Promise<WaterReading> {
    const row = await this.prisma.waterReading.findFirst({
      where: { id: readingId, organizationId },
    });

    if (!row) {
      throw new NotFoundException({
        code: 'READING_NOT_FOUND',
        message: 'Water reading was not found.',
      });
    }

    return this.serializeReading(row);
  }

  private isIdempotencyKeyViolation(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
      return false;
    }
    const target = error.meta?.target;
    if (Array.isArray(target)) {
      return target.includes('idempotency_key') && target.includes('organization_id');
    }
    if (typeof target === 'string') {
      return (
        target.includes('idempotency_key') ||
        target === 'water_readings_organization_id_idempotency_key_key'
      );
    }
    return false;
  }

  private assertIdempotencyPayloadMatch(
    existing: DbReadingRow,
    input: IngestWaterReadingBodyInput,
    normalizedUnit: string,
    recordedAtDate: Date,
  ): void {
    const matches =
      existing.siteId === input.siteId &&
      existing.sensorId === (input.sensorId ?? null) &&
      existing.parameter === input.parameter &&
      existing.value === input.value &&
      existing.unit === normalizedUnit &&
      existing.qualityFlag === input.qualityFlag &&
      existing.source === input.source &&
      existing.recordedAt.getTime() === recordedAtDate.getTime();

    if (!matches) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
        message: 'Idempotency key was already used with a different reading payload.',
      });
    }
  }

  private serializeReading(row: DbReadingRow): WaterReading {
    return {
      id: row.id,
      organizationId: row.organizationId,
      siteId: row.siteId,
      sensorId: row.sensorId,
      parameter: row.parameter,
      value: row.value,
      unit: row.unit,
      qualityFlag: row.qualityFlag,
      source: row.source,
      idempotencyKey: row.idempotencyKey,
      recordedAt: row.recordedAt.toISOString(),
      ingestedAt: row.ingestedAt.toISOString(),
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    };
  }
}

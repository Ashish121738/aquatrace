import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateSensorBodyInput,
  isValidUnitForParameter,
  type ListSensorsQuery,
  type MemberRole,
  type PaginatedResponse,
  type Sensor,
  type SensorStatus,
  type UpdateSensorBodyInput,
  type WaterParameter,
} from '@aquatrace/types';
import { PrismaService } from '../prisma/prisma.service';

interface DbSensorRow {
  id: string;
  organizationId: string;
  siteId: string;
  serialNumber: string;
  parameter: WaterParameter;
  unit: string;
  status: SensorStatus;
  installedAt: Date;
  lastSeenAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface LockedRow {
  id: string;
  archived_at: Date | null;
}

@Injectable()
export class SensorsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async register(
    organizationId: string,
    siteId: string,
    input: CreateSensorBodyInput,
  ): Promise<Sensor> {
    if (!isValidUnitForParameter(input.parameter, input.unit)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Unit is not valid for the selected water parameter.',
      });
    }

    const sensor = await this.prisma.$transaction(async (tx) => {
      const lockedSite = await tx.$queryRaw<LockedRow[]>`
        SELECT id, archived_at
        FROM monitoring_sites
        WHERE id = ${siteId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const site = lockedSite[0];
      if (!site) {
        throw new NotFoundException({
          code: 'SITE_NOT_FOUND',
          message: 'Monitoring site was not found.',
        });
      }

      if (site.archived_at !== null) {
        throw new ConflictException({
          code: 'SITE_ARCHIVED',
          message: 'Cannot register a sensor under an archived monitoring site.',
        });
      }

      return tx.sensor.create({
        data: {
          organizationId,
          siteId,
          serialNumber: input.serialNumber.trim(),
          parameter: input.parameter,
          unit: input.unit.trim(),
          status: input.status,
          installedAt: new Date(input.installedAt),
        },
      });
    });

    return this.serializeSensor(sensor);
  }

  async list(organizationId: string, query: ListSensorsQuery): Promise<PaginatedResponse<Sensor>> {
    const where = {
      organizationId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(query.siteId ? { siteId: query.siteId } : {}),
      ...(query.parameter ? { parameter: query.parameter } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.sensor.count({ where }),
      this.prisma.sensor.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: items.map((sensor) => this.serializeSensor(sensor)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getById(organizationId: string, sensorId: string): Promise<Sensor> {
    const sensor = await this.prisma.sensor.findFirst({
      where: { id: sensorId, organizationId },
    });

    if (!sensor) {
      throw new NotFoundException({
        code: 'SENSOR_NOT_FOUND',
        message: 'Sensor was not found.',
      });
    }

    return this.serializeSensor(sensor);
  }

  async update(
    organizationId: string,
    sensorId: string,
    actorRole: MemberRole,
    input: UpdateSensorBodyInput,
  ): Promise<Sensor> {
    if (actorRole === 'OPERATOR' && (input.parameter !== undefined || input.unit !== undefined)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_ROLE',
        message: 'Operators can only update operational sensor status.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const lookup = await tx.sensor.findFirst({
        where: { id: sensorId, organizationId },
        select: { siteId: true },
      });

      if (!lookup) {
        throw new NotFoundException({
          code: 'SENSOR_NOT_FOUND',
          message: 'Sensor was not found.',
        });
      }

      // Consistent lock acquisition order: parent monitoring_sites -> child sensors
      const lockedSite = await tx.$queryRaw<LockedRow[]>`
        SELECT id, archived_at
        FROM monitoring_sites
        WHERE id = ${lookup.siteId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const lockedSensor = await tx.$queryRaw<LockedRow[]>`
        SELECT id, archived_at
        FROM sensors
        WHERE id = ${sensorId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const site = lockedSite[0];
      if (!site) {
        throw new NotFoundException({
          code: 'SITE_NOT_FOUND',
          message: 'Monitoring site was not found.',
        });
      }

      if (site.archived_at !== null) {
        throw new ConflictException({
          code: 'SITE_ARCHIVED',
          message: 'Cannot update sensor belonging to an archived monitoring site.',
        });
      }

      const sensorLock = lockedSensor[0];
      if (!sensorLock) {
        throw new NotFoundException({
          code: 'SENSOR_NOT_FOUND',
          message: 'Sensor was not found.',
        });
      }

      if (sensorLock.archived_at !== null) {
        throw new ConflictException({
          code: 'SENSOR_ARCHIVED',
          message: 'Archived sensors cannot be modified.',
        });
      }

      const existing = await tx.sensor.findFirst({
        where: { id: sensorId, organizationId },
      });
      if (!existing) {
        throw new NotFoundException({
          code: 'SENSOR_NOT_FOUND',
          message: 'Sensor was not found.',
        });
      }

      const effectiveParameter = input.parameter ?? existing.parameter;
      const effectiveUnit = input.unit !== undefined ? input.unit.trim() : existing.unit;

      if (!isValidUnitForParameter(effectiveParameter, effectiveUnit)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Unit is not valid for the selected water parameter.',
        });
      }

      const configChanged =
        (input.parameter !== undefined && input.parameter !== existing.parameter) ||
        (input.unit !== undefined && input.unit.trim() !== existing.unit);

      if (configChanged) {
        const historicalReadingsCount = await tx.waterReading.count({
          where: { organizationId, sensorId: existing.id },
        });
        if (historicalReadingsCount > 0) {
          throw new ConflictException({
            code: 'SENSOR_HAS_READINGS',
            message: 'Cannot change parameter or unit when historical water readings exist.',
          });
        }
      }

      return tx.sensor.update({
        where: { id: existing.id },
        data: {
          ...(input.parameter !== undefined ? { parameter: input.parameter } : {}),
          ...(input.unit !== undefined ? { unit: input.unit.trim() } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });
    });

    return this.serializeSensor(updated);
  }

  async archive(organizationId: string, sensorId: string): Promise<Sensor> {
    const archived = await this.prisma.$transaction(async (tx) => {
      const lookup = await tx.sensor.findFirst({
        where: { id: sensorId, organizationId },
        select: { siteId: true },
      });

      if (!lookup) {
        throw new NotFoundException({
          code: 'SENSOR_NOT_FOUND',
          message: 'Sensor was not found.',
        });
      }

      await tx.$queryRaw<LockedRow[]>`
        SELECT id, archived_at
        FROM monitoring_sites
        WHERE id = ${lookup.siteId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const lockedSensor = await tx.$queryRaw<LockedRow[]>`
        SELECT id, archived_at
        FROM sensors
        WHERE id = ${sensorId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const current = lockedSensor[0];
      if (!current) {
        throw new NotFoundException({
          code: 'SENSOR_NOT_FOUND',
          message: 'Sensor was not found.',
        });
      }

      if (current.archived_at !== null) {
        throw new ConflictException({
          code: 'SENSOR_ALREADY_ARCHIVED',
          message: 'Sensor is already archived.',
        });
      }

      return tx.sensor.update({
        where: { id: current.id },
        data: { archivedAt: new Date() },
      });
    });

    return this.serializeSensor(archived);
  }

  private serializeSensor(sensor: DbSensorRow): Sensor {
    return {
      id: sensor.id,
      organizationId: sensor.organizationId,
      siteId: sensor.siteId,
      serialNumber: sensor.serialNumber,
      parameter: sensor.parameter,
      unit: sensor.unit,
      status: sensor.status,
      installedAt: sensor.installedAt.toISOString(),
      lastSeenAt: sensor.lastSeenAt ? sensor.lastSeenAt.toISOString() : null,
      archivedAt: sensor.archivedAt ? sensor.archivedAt.toISOString() : null,
      createdAt: sensor.createdAt.toISOString(),
      updatedAt: sensor.updatedAt.toISOString(),
    };
  }
}

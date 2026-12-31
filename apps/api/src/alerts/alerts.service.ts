import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  Alert,
  AlertSeverity,
  AlertSource,
  AlertStatus,
  CreateAlertBodyInput,
  ListAlertsQuery,
  PaginatedResponse,
  UpdateAlertStatusBodyInput,
} from '@aquatrace/types';
import { PrismaService } from '../prisma/prisma.service';

interface DbAlertRow {
  id: string;
  organizationId: string;
  siteId: string;
  readingId: string | null;
  severity: AlertSeverity;
  status: AlertStatus;
  source: AlertSource;
  title: string;
  description: string;
  detectedAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  archivedAt: Date | null;
  updatedAt: Date;
}

interface LockedSiteRow {
  id: string;
  archived_at: Date | null;
}

interface LockedAlertRow {
  id: string;
  status: AlertStatus;
  detected_at: Date;
  acknowledged_at: Date | null;
  resolved_at: Date | null;
  archived_at: Date | null;
}

interface LockedReadingRow {
  id: string;
  site_id: string;
  archived_at: Date | null;
}

@Injectable()
export class AlertsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(organizationId: string, input: CreateAlertBodyInput): Promise<Alert> {
    const alert = await this.prisma.$transaction(async (tx) => {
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
          message: 'Cannot create alerts for an archived monitoring site.',
        });
      }

      if (input.readingId !== null) {
        const lockedReadings = await tx.$queryRaw<LockedReadingRow[]>`
          SELECT id, site_id, archived_at
          FROM water_readings
          WHERE id = ${input.readingId}::uuid AND organization_id = ${organizationId}::uuid
          FOR SHARE
        `;

        const reading = lockedReadings[0];
        if (!reading) {
          throw new NotFoundException({
            code: 'READING_NOT_FOUND',
            message: 'Referenced water reading was not found.',
          });
        }

        if (reading.site_id !== input.siteId) {
          throw new BadRequestException({
            code: 'READING_SITE_MISMATCH',
            message: 'Referenced water reading does not belong to the specified monitoring site.',
          });
        }

        if (reading.archived_at !== null) {
          throw new ConflictException({
            code: 'READING_ARCHIVED',
            message: 'Cannot create alerts for an archived water reading.',
          });
        }
      }

      return tx.alert.create({
        data: {
          organizationId,
          siteId: input.siteId,
          readingId: input.readingId,
          severity: input.severity,
          status: 'OPEN',
          source: input.source,
          title: input.title.trim(),
          description: input.description.trim(),
          detectedAt: new Date(input.detectedAt),
        },
      });
    });

    return this.serializeAlert(alert);
  }

  async list(organizationId: string, query: ListAlertsQuery): Promise<PaginatedResponse<Alert>> {
    const detectedAtFilter =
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
      ...(query.status ? { status: query.status } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(detectedAtFilter ? { detectedAt: detectedAtFilter } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.alert.count({ where }),
      this.prisma.alert.findMany({
        where,
        orderBy: [{ detectedAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: items.map((row) => this.serializeAlert(row)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getById(organizationId: string, alertId: string): Promise<Alert> {
    const row = await this.prisma.alert.findFirst({
      where: { id: alertId, organizationId },
    });

    if (!row) {
      throw new NotFoundException({
        code: 'ALERT_NOT_FOUND',
        message: 'Alert was not found.',
      });
    }

    return this.serializeAlert(row);
  }

  async updateStatus(
    organizationId: string,
    alertId: string,
    input: UpdateAlertStatusBodyInput,
  ): Promise<Alert> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const lockedAlerts = await tx.$queryRaw<LockedAlertRow[]>`
        SELECT id, status, detected_at, acknowledged_at, resolved_at, archived_at
        FROM alerts
        WHERE id = ${alertId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const existing = lockedAlerts[0];
      if (!existing) {
        throw new NotFoundException({
          code: 'ALERT_NOT_FOUND',
          message: 'Alert was not found.',
        });
      }

      if (existing.archived_at !== null) {
        throw new ConflictException({
          code: 'ALERT_ARCHIVED',
          message: 'Archived alerts cannot be modified.',
        });
      }

      if (existing.status === 'RESOLVED') {
        throw new ConflictException({
          code: 'INVALID_ALERT_TRANSITION',
          message: 'Resolved alerts are terminal and cannot be transitioned.',
        });
      }

      if (existing.status === input.status) {
        throw new ConflictException({
          code: 'INVALID_ALERT_TRANSITION',
          message: `Alert is already in ${input.status} status.`,
        });
      }

      const now = new Date();
      if (now.getTime() < existing.detected_at.getTime()) {
        throw new BadRequestException({
          code: 'INVALID_ALERT_TIMESTAMP',
          message: 'Transition timestamp cannot precede alert detectedAt.',
        });
      }

      return tx.alert.update({
        where: { id: existing.id },
        data:
          input.status === 'ACKNOWLEDGED'
            ? {
                status: 'ACKNOWLEDGED',
                acknowledgedAt: now,
              }
            : {
                status: 'RESOLVED',
                resolvedAt: now,
              },
      });
    });

    return this.serializeAlert(updated);
  }

  private serializeAlert(row: DbAlertRow): Alert {
    return {
      id: row.id,
      organizationId: row.organizationId,
      siteId: row.siteId,
      readingId: row.readingId,
      severity: row.severity,
      status: row.status,
      source: row.source,
      title: row.title,
      description: row.description,
      detectedAt: row.detectedAt.toISOString(),
      acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

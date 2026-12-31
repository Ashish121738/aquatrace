import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type {
  CreateTraceEventBodyInput,
  ListTraceEventsQuery,
  PaginatedResponse,
  TraceEvent,
  TraceEventType,
} from '@aquatrace/types';
import { PrismaService } from '../prisma/prisma.service';

interface DbTraceEventRow {
  id: string;
  organizationId: string;
  batchCode: string;
  siteId: string;
  eventType: TraceEventType;
  volumeLiters: number;
  notes: string | null;
  occurredAt: Date;
  archivedAt: Date | null;
  createdAt: Date;
}

interface LockedSiteRow {
  id: string;
  archived_at: Date | null;
}

@Injectable()
export class TraceEventsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(organizationId: string, input: CreateTraceEventBodyInput): Promise<TraceEvent> {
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
          message: 'Cannot record trace events for an archived monitoring site.',
        });
      }

      return tx.traceEvent.create({
        data: {
          organizationId,
          batchCode: input.batchCode.trim(),
          siteId: input.siteId,
          eventType: input.eventType,
          volumeLiters: input.volumeLiters,
          notes: input.notes ? input.notes.trim() : null,
          occurredAt: new Date(input.occurredAt),
        },
      });
    });

    return this.serializeTraceEvent(created);
  }

  async list(
    organizationId: string,
    query: ListTraceEventsQuery,
  ): Promise<PaginatedResponse<TraceEvent>> {
    const occurredAtFilter =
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
      ...(query.batchCode ? { batchCode: query.batchCode } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
      ...(occurredAtFilter ? { occurredAt: occurredAtFilter } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.traceEvent.count({ where }),
      this.prisma.traceEvent.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: items.map((row) => this.serializeTraceEvent(row)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getById(organizationId: string, eventId: string): Promise<TraceEvent> {
    const row = await this.prisma.traceEvent.findFirst({
      where: { id: eventId, organizationId },
    });

    if (!row) {
      throw new NotFoundException({
        code: 'TRACE_EVENT_NOT_FOUND',
        message: 'Trace event was not found.',
      });
    }

    return this.serializeTraceEvent(row);
  }

  private serializeTraceEvent(row: DbTraceEventRow): TraceEvent {
    return {
      id: row.id,
      organizationId: row.organizationId,
      batchCode: row.batchCode,
      siteId: row.siteId,
      eventType: row.eventType,
      volumeLiters: row.volumeLiters,
      notes: row.notes,
      occurredAt: row.occurredAt.toISOString(),
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

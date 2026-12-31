import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type {
  CreateMonitoringSiteBodyInput,
  ListSitesQuery,
  MonitoringSite,
  PaginatedResponse,
  SiteStatus,
  SiteType,
  UpdateMonitoringSiteInput,
} from '@aquatrace/types';
import { PrismaService } from '../prisma/prisma.service';

interface DbSiteRow {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  siteType: SiteType;
  status: SiteStatus;
  region: string;
  latitude: number;
  longitude: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface LockedSiteRow {
  id: string;
  archived_at: Date | null;
}

@Injectable()
export class SitesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(
    organizationId: string,
    input: CreateMonitoringSiteBodyInput,
  ): Promise<MonitoringSite> {
    const site = await this.prisma.monitoringSite.create({
      data: {
        organizationId,
        code: input.code.trim(),
        name: input.name.trim(),
        siteType: input.siteType,
        status: input.status,
        region: input.region.trim(),
        latitude: input.latitude,
        longitude: input.longitude,
      },
    });

    return this.serializeSite(site);
  }

  async list(
    organizationId: string,
    query: ListSitesQuery,
  ): Promise<PaginatedResponse<MonitoringSite>> {
    const where = {
      organizationId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(query.status ? { status: query.status } : {}),
      ...(query.siteType ? { siteType: query.siteType } : {}),
      ...(query.region ? { region: query.region } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.monitoringSite.count({ where }),
      this.prisma.monitoringSite.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: items.map((site) => this.serializeSite(site)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getById(organizationId: string, siteId: string): Promise<MonitoringSite> {
    const site = await this.prisma.monitoringSite.findFirst({
      where: { id: siteId, organizationId },
    });

    if (!site) {
      throw new NotFoundException({
        code: 'SITE_NOT_FOUND',
        message: 'Monitoring site was not found.',
      });
    }

    return this.serializeSite(site);
  }

  async update(
    organizationId: string,
    siteId: string,
    input: UpdateMonitoringSiteInput,
  ): Promise<MonitoringSite> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<LockedSiteRow[]>`
        SELECT id, archived_at
        FROM monitoring_sites
        WHERE id = ${siteId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const current = locked[0];
      if (!current) {
        throw new NotFoundException({
          code: 'SITE_NOT_FOUND',
          message: 'Monitoring site was not found.',
        });
      }

      if (current.archived_at !== null) {
        throw new ConflictException({
          code: 'SITE_ARCHIVED',
          message: 'Archived sites cannot be modified.',
        });
      }

      return tx.monitoringSite.update({
        where: { id: current.id },
        data: {
          ...(input.code !== undefined ? { code: input.code.trim() } : {}),
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.siteType !== undefined ? { siteType: input.siteType } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.region !== undefined ? { region: input.region.trim() } : {}),
          ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
          ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
        },
      });
    });

    return this.serializeSite(updated);
  }

  async archive(organizationId: string, siteId: string): Promise<MonitoringSite> {
    const archived = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<LockedSiteRow[]>`
        SELECT id, archived_at
        FROM monitoring_sites
        WHERE id = ${siteId}::uuid AND organization_id = ${organizationId}::uuid
        FOR UPDATE
      `;

      const current = locked[0];
      if (!current) {
        throw new NotFoundException({
          code: 'SITE_NOT_FOUND',
          message: 'Monitoring site was not found.',
        });
      }

      if (current.archived_at !== null) {
        throw new ConflictException({
          code: 'SITE_ALREADY_ARCHIVED',
          message: 'Monitoring site is already archived.',
        });
      }

      return tx.monitoringSite.update({
        where: { id: current.id },
        data: { archivedAt: new Date() },
      });
    });

    return this.serializeSite(archived);
  }

  private serializeSite(site: DbSiteRow): MonitoringSite {
    return {
      id: site.id,
      organizationId: site.organizationId,
      code: site.code,
      name: site.name,
      siteType: site.siteType,
      status: site.status,
      region: site.region,
      latitude: site.latitude,
      longitude: site.longitude,
      archivedAt: site.archivedAt ? site.archivedAt.toISOString() : null,
      createdAt: site.createdAt.toISOString(),
      updatedAt: site.updatedAt.toISOString(),
    };
  }
}

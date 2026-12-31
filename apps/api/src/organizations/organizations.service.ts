import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AddOrganizationMemberInput,
  CreateOrganizationInput,
  MemberRole,
  Organization,
  OrganizationMember,
  PaginatedResponse,
  PaginationQuery,
  UpdateOrganizationInput,
  UpdateOrganizationMemberRoleInput,
} from '@aquatrace/types';
import { PrismaService } from '../prisma/prisma.service';

interface DbOrgRow {
  id: string;
  slug: string;
  name: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  createdAt: Date;
  updatedAt: Date;
}

interface DbMemberRow {
  id: string;
  organizationId: string;
  userId: string;
  role: MemberRole;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class OrganizationsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(userId: string, input: CreateOrganizationInput): Promise<Organization> {
    const org = await this.prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: {
          slug: input.slug.trim().toLowerCase(),
          name: input.name.trim(),
          status: input.status,
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: created.id,
          userId,
          role: 'OWNER',
        },
      });

      return created;
    });

    return this.serializeOrganization(org);
  }

  async listForUser(
    userId: string,
    query: PaginationQuery,
  ): Promise<PaginatedResponse<Organization>> {
    const where = {
      members: {
        some: {
          userId,
        },
      },
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.organization.count({ where }),
      this.prisma.organization.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: items.map((org) => this.serializeOrganization(org)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getById(organizationId: string): Promise<Organization> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
    });

    if (!org) {
      throw new NotFoundException({
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found.',
      });
    }

    return this.serializeOrganization(org);
  }

  async update(organizationId: string, input: UpdateOrganizationInput): Promise<Organization> {
    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        ...(input.slug !== undefined ? { slug: input.slug.trim().toLowerCase() } : {}),
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });

    return this.serializeOrganization(updated);
  }

  async listMembers(
    organizationId: string,
    query: PaginationQuery,
  ): Promise<PaginatedResponse<OrganizationMember>> {
    const where = { organizationId };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.organizationMember.count({ where }),
      this.prisma.organizationMember.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: items.map((member) => this.serializeMember(member)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async addMember(
    organizationId: string,
    actorRole: MemberRole,
    input: AddOrganizationMemberInput,
  ): Promise<OrganizationMember> {
    if (actorRole === 'ADMIN' && input.role === 'OWNER') {
      throw new ForbiddenException({
        code: 'ROLE_ESCALATION_DENIED',
        message: 'Admins cannot assign the OWNER role.',
      });
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, status: true },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Active user with the provided email was not found.',
      });
    }

    const member = await this.prisma.organizationMember.create({
      data: {
        organizationId,
        userId: user.id,
        role: input.role,
      },
    });

    return this.serializeMember(member);
  }

  async updateMemberRole(
    organizationId: string,
    memberId: string,
    actorRole: MemberRole,
    input: UpdateOrganizationMemberRoleInput,
  ): Promise<OrganizationMember> {
    if (actorRole === 'ADMIN' && input.role === 'OWNER') {
      throw new ForbiddenException({
        code: 'ROLE_ESCALATION_DENIED',
        message: 'Admins cannot promote members to OWNER.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;

      const target = await tx.organizationMember.findFirst({
        where: { id: memberId, organizationId },
      });

      if (!target) {
        throw new NotFoundException({
          code: 'MEMBER_NOT_FOUND',
          message: 'Organization member was not found.',
        });
      }

      if (actorRole === 'ADMIN' && target.role === 'OWNER') {
        throw new ForbiddenException({
          code: 'ROLE_ESCALATION_DENIED',
          message: 'Admins cannot modify an OWNER membership.',
        });
      }

      if (target.role === 'OWNER' && input.role !== 'OWNER') {
        const ownerCount = await tx.organizationMember.count({
          where: { organizationId, role: 'OWNER' },
        });
        if (ownerCount <= 1) {
          throw new ConflictException({
            code: 'LAST_OWNER_PROTECTED',
            message: 'Organization must retain at least one OWNER.',
          });
        }
      }

      return tx.organizationMember.update({
        where: { id: target.id },
        data: { role: input.role },
      });
    });

    return this.serializeMember(updated);
  }

  async removeMember(
    organizationId: string,
    memberId: string,
    actorRole: MemberRole,
  ): Promise<{ removed: true }> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;

      const target = await tx.organizationMember.findFirst({
        where: { id: memberId, organizationId },
      });

      if (!target) {
        throw new NotFoundException({
          code: 'MEMBER_NOT_FOUND',
          message: 'Organization member was not found.',
        });
      }

      if (actorRole === 'ADMIN' && target.role === 'OWNER') {
        throw new ForbiddenException({
          code: 'ROLE_ESCALATION_DENIED',
          message: 'Admins cannot remove an OWNER.',
        });
      }

      if (target.role === 'OWNER') {
        const ownerCount = await tx.organizationMember.count({
          where: { organizationId, role: 'OWNER' },
        });
        if (ownerCount <= 1) {
          throw new ConflictException({
            code: 'LAST_OWNER_PROTECTED',
            message: 'Organization must retain at least one OWNER.',
          });
        }
      }

      await tx.organizationMember.delete({
        where: { id: target.id },
      });
    });

    return { removed: true };
  }

  private serializeOrganization(org: DbOrgRow): Organization {
    return {
      id: org.id,
      slug: org.slug,
      name: org.name,
      status: org.status,
      createdAt: org.createdAt.toISOString(),
      updatedAt: org.updatedAt.toISOString(),
    };
  }

  private serializeMember(member: DbMemberRow): OrganizationMember {
    return {
      id: member.id,
      organizationId: member.organizationId,
      userId: member.userId,
      role: member.role,
      createdAt: member.createdAt.toISOString(),
      updatedAt: member.updatedAt.toISOString(),
    };
  }
}

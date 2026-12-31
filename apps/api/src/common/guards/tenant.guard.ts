import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { UuidSchema } from '@aquatrace/types';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedRequest } from '../types/auth-request';

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Authenticated user is required.',
      });
    }

    const organizationId = request.params?.organizationId;
    const parsedOrgId = UuidSchema.safeParse(organizationId);
    if (!parsedOrgId.success) {
      throw new BadRequestException({
        code: 'INVALID_ORGANIZATION_ID',
        message: 'A valid organizationId route parameter is required.',
      });
    }

    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: parsedOrgId.data,
          userId: request.user.userId,
        },
      },
      select: {
        role: true,
        organization: {
          select: {
            status: true,
          },
        },
      },
    });

    if (!membership || membership.organization.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'TENANT_ACCESS_DENIED',
        message: 'You do not have access to this organization.',
      });
    }

    request.tenant = {
      organizationId: parsedOrgId.data,
      role: membership.role,
    };

    return true;
  }
}

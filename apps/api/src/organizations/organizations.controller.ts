import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type AddOrganizationMemberInput,
  AddOrganizationMemberSchema,
  type ApiSuccessResponse,
  type CreateOrganizationInput,
  CreateOrganizationSchema,
  type Organization,
  type OrganizationMember,
  type PaginationQuery,
  PaginationQuerySchema,
  type UpdateOrganizationInput,
  type UpdateOrganizationMemberRoleInput,
  UpdateOrganizationMemberRoleSchema,
  UpdateOrganizationSchema,
  UuidSchema,
} from '@aquatrace/types';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser, TenantContext } from '../common/types/auth-request';
import { OrganizationsService } from './organizations.service';

@ApiTags('Organizations')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 401, description: 'Unauthorized' })
@ApiResponse({ status: 403, description: 'Forbidden' })
@Controller('organizations')
export class OrganizationsController {
  constructor(
    @Inject(OrganizationsService) private readonly organizationsService: OrganizationsService,
  ) {}

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateOrganizationSchema)) body: CreateOrganizationInput,
  ): Promise<ApiSuccessResponse<Organization>> {
    const data = await this.organizationsService.create(user.userId, body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(PaginationQuerySchema)) query: PaginationQuery,
  ): Promise<ApiSuccessResponse<Organization[]>> {
    const result = await this.organizationsService.listForUser(user.userId, query);
    return {
      success: true,
      data: result.items,
      meta: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
      timestamp: new Date().toISOString(),
    };
  }

  @Get(':organizationId')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async getById(@CurrentTenant() tenant: TenantContext): Promise<ApiSuccessResponse<Organization>> {
    const data = await this.organizationsService.getById(tenant.organizationId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Patch(':organizationId')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async update(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(UpdateOrganizationSchema)) body: UpdateOrganizationInput,
  ): Promise<ApiSuccessResponse<Organization>> {
    const data = await this.organizationsService.update(tenant.organizationId, body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get(':organizationId/members')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async listMembers(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(PaginationQuerySchema)) query: PaginationQuery,
  ): Promise<ApiSuccessResponse<OrganizationMember[]>> {
    const result = await this.organizationsService.listMembers(tenant.organizationId, query);
    return {
      success: true,
      data: result.items,
      meta: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
      timestamp: new Date().toISOString(),
    };
  }

  @Post(':organizationId/members')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async addMember(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(AddOrganizationMemberSchema)) body: AddOrganizationMemberInput,
  ): Promise<ApiSuccessResponse<OrganizationMember>> {
    const data = await this.organizationsService.addMember(
      tenant.organizationId,
      tenant.role,
      body,
    );
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Patch(':organizationId/members/:memberId')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async updateMemberRole(
    @CurrentTenant() tenant: TenantContext,
    @Param('memberId', new ZodValidationPipe(UuidSchema)) memberId: string,
    @Body(new ZodValidationPipe(UpdateOrganizationMemberRoleSchema))
    body: UpdateOrganizationMemberRoleInput,
  ): Promise<ApiSuccessResponse<OrganizationMember>> {
    const data = await this.organizationsService.updateMemberRole(
      tenant.organizationId,
      memberId,
      tenant.role,
      body,
    );
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Delete(':organizationId/members/:memberId')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async removeMember(
    @CurrentTenant() tenant: TenantContext,
    @Param('memberId', new ZodValidationPipe(UuidSchema)) memberId: string,
  ): Promise<ApiSuccessResponse<{ removed: true }>> {
    const data = await this.organizationsService.removeMember(
      tenant.organizationId,
      memberId,
      tenant.role,
    );
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }
}

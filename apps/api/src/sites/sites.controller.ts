import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type ApiSuccessResponse,
  type CreateMonitoringSiteBodyInput,
  CreateMonitoringSiteBodySchema,
  type ListSitesQuery,
  ListSitesQuerySchema,
  type MonitoringSite,
  type UpdateMonitoringSiteInput,
  UpdateMonitoringSiteSchema,
  UuidSchema,
} from '@aquatrace/types';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../common/types/auth-request';
import { SitesService } from './sites.service';

@ApiTags('Sites')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 401, description: 'Unauthorized' })
@ApiResponse({ status: 403, description: 'Forbidden' })
@Controller('organizations/:organizationId/sites')
@UseGuards(TenantGuard, RolesGuard)
export class SitesController {
  constructor(@Inject(SitesService) private readonly sitesService: SitesService) {}

  @Post()
  @Roles('OWNER', 'ADMIN')
  async create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateMonitoringSiteBodySchema))
    body: CreateMonitoringSiteBodyInput,
  ): Promise<ApiSuccessResponse<MonitoringSite>> {
    const data = await this.sitesService.create(tenant.organizationId, body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListSitesQuerySchema)) query: ListSitesQuery,
  ): Promise<ApiSuccessResponse<MonitoringSite[]>> {
    const result = await this.sitesService.list(tenant.organizationId, query);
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

  @Get(':siteId')
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async getById(
    @CurrentTenant() tenant: TenantContext,
    @Param('siteId', new ZodValidationPipe(UuidSchema)) siteId: string,
  ): Promise<ApiSuccessResponse<MonitoringSite>> {
    const data = await this.sitesService.getById(tenant.organizationId, siteId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Patch(':siteId')
  @Roles('OWNER', 'ADMIN')
  async update(
    @CurrentTenant() tenant: TenantContext,
    @Param('siteId', new ZodValidationPipe(UuidSchema)) siteId: string,
    @Body(new ZodValidationPipe(UpdateMonitoringSiteSchema)) body: UpdateMonitoringSiteInput,
  ): Promise<ApiSuccessResponse<MonitoringSite>> {
    const data = await this.sitesService.update(tenant.organizationId, siteId, body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Post(':siteId/archive')
  @HttpCode(HttpStatus.OK)
  @Roles('OWNER', 'ADMIN')
  async archive(
    @CurrentTenant() tenant: TenantContext,
    @Param('siteId', new ZodValidationPipe(UuidSchema)) siteId: string,
  ): Promise<ApiSuccessResponse<MonitoringSite>> {
    const data = await this.sitesService.archive(tenant.organizationId, siteId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }
}

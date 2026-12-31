import {
  Body,
  Controller,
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
  type Alert,
  type ApiSuccessResponse,
  type CreateAlertBodyInput,
  CreateAlertBodySchema,
  type ListAlertsQuery,
  ListAlertsQuerySchema,
  type UpdateAlertStatusBodyInput,
  UpdateAlertStatusBodySchema,
  UuidSchema,
} from '@aquatrace/types';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../common/types/auth-request';
import { AlertsService } from './alerts.service';

@ApiTags('Alerts')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 401, description: 'Unauthorized' })
@ApiResponse({ status: 403, description: 'Forbidden' })
@Controller('organizations/:organizationId/alerts')
@UseGuards(TenantGuard, RolesGuard)
export class AlertsController {
  constructor(@Inject(AlertsService) private readonly alertsService: AlertsService) {}

  @Post()
  @Roles('OWNER', 'ADMIN', 'OPERATOR')
  async create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateAlertBodySchema)) body: CreateAlertBodyInput,
  ): Promise<ApiSuccessResponse<Alert>> {
    const data = await this.alertsService.create(tenant.organizationId, body);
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
    @Query(new ZodValidationPipe(ListAlertsQuerySchema)) query: ListAlertsQuery,
  ): Promise<ApiSuccessResponse<Alert[]>> {
    const result = await this.alertsService.list(tenant.organizationId, query);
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

  @Get(':alertId')
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async getById(
    @CurrentTenant() tenant: TenantContext,
    @Param('alertId', new ZodValidationPipe(UuidSchema)) alertId: string,
  ): Promise<ApiSuccessResponse<Alert>> {
    const data = await this.alertsService.getById(tenant.organizationId, alertId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Patch(':alertId/status')
  @Roles('OWNER', 'ADMIN', 'OPERATOR')
  async updateStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param('alertId', new ZodValidationPipe(UuidSchema)) alertId: string,
    @Body(new ZodValidationPipe(UpdateAlertStatusBodySchema)) body: UpdateAlertStatusBodyInput,
  ): Promise<ApiSuccessResponse<Alert>> {
    const data = await this.alertsService.updateStatus(tenant.organizationId, alertId, body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }
}

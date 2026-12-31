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
  type CreateSensorBodyInput,
  CreateSensorBodySchema,
  type ListSensorsQuery,
  ListSensorsQuerySchema,
  type Sensor,
  type UpdateSensorBodyInput,
  UpdateSensorBodySchema,
  UuidSchema,
} from '@aquatrace/types';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../common/types/auth-request';
import { SensorsService } from './sensors.service';

@ApiTags('Sensors')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 401, description: 'Unauthorized' })
@ApiResponse({ status: 403, description: 'Forbidden' })
@Controller('organizations/:organizationId')
@UseGuards(TenantGuard, RolesGuard)
export class SensorsController {
  constructor(@Inject(SensorsService) private readonly sensorsService: SensorsService) {}

  @Post('sites/:siteId/sensors')
  @Roles('OWNER', 'ADMIN', 'OPERATOR')
  async register(
    @CurrentTenant() tenant: TenantContext,
    @Param('siteId', new ZodValidationPipe(UuidSchema)) siteId: string,
    @Body(new ZodValidationPipe(CreateSensorBodySchema)) body: CreateSensorBodyInput,
  ): Promise<ApiSuccessResponse<Sensor>> {
    const data = await this.sensorsService.register(tenant.organizationId, siteId, body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('sensors')
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListSensorsQuerySchema)) query: ListSensorsQuery,
  ): Promise<ApiSuccessResponse<Sensor[]>> {
    const result = await this.sensorsService.list(tenant.organizationId, query);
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

  @Get('sensors/:sensorId')
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async getById(
    @CurrentTenant() tenant: TenantContext,
    @Param('sensorId', new ZodValidationPipe(UuidSchema)) sensorId: string,
  ): Promise<ApiSuccessResponse<Sensor>> {
    const data = await this.sensorsService.getById(tenant.organizationId, sensorId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Patch('sensors/:sensorId')
  @Roles('OWNER', 'ADMIN', 'OPERATOR')
  async update(
    @CurrentTenant() tenant: TenantContext,
    @Param('sensorId', new ZodValidationPipe(UuidSchema)) sensorId: string,
    @Body(new ZodValidationPipe(UpdateSensorBodySchema)) body: UpdateSensorBodyInput,
  ): Promise<ApiSuccessResponse<Sensor>> {
    const data = await this.sensorsService.update(
      tenant.organizationId,
      sensorId,
      tenant.role,
      body,
    );
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Post('sensors/:sensorId/archive')
  @HttpCode(HttpStatus.OK)
  @Roles('OWNER', 'ADMIN')
  async archive(
    @CurrentTenant() tenant: TenantContext,
    @Param('sensorId', new ZodValidationPipe(UuidSchema)) sensorId: string,
  ): Promise<ApiSuccessResponse<Sensor>> {
    const data = await this.sensorsService.archive(tenant.organizationId, sensorId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }
}

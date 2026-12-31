import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type ApiSuccessResponse,
  type IngestWaterReadingBodyInput,
  IngestWaterReadingBodySchema,
  type ListReadingsQuery,
  ListReadingsQuerySchema,
  UuidSchema,
  type WaterReading,
} from '@aquatrace/types';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../common/types/auth-request';
import { ReadingsService } from './readings.service';

interface ResponseStatusSetter {
  status(code: number): unknown;
}

@ApiTags('Readings')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 401, description: 'Unauthorized' })
@ApiResponse({ status: 403, description: 'Forbidden' })
@Controller('organizations/:organizationId/readings')
@UseGuards(TenantGuard, RolesGuard)
export class ReadingsController {
  constructor(@Inject(ReadingsService) private readonly readingsService: ReadingsService) {}

  @Post()
  @Roles('OWNER', 'ADMIN', 'OPERATOR')
  async ingest(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(IngestWaterReadingBodySchema)) body: IngestWaterReadingBodyInput,
    @Res({ passthrough: true }) res: ResponseStatusSetter,
  ): Promise<ApiSuccessResponse<WaterReading>> {
    const result = await this.readingsService.ingest(tenant.organizationId, body);
    res.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return {
      success: true,
      data: result.reading,
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListReadingsQuerySchema)) query: ListReadingsQuery,
  ): Promise<ApiSuccessResponse<WaterReading[]>> {
    const result = await this.readingsService.list(tenant.organizationId, query);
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

  @Get(':readingId')
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async getById(
    @CurrentTenant() tenant: TenantContext,
    @Param('readingId', new ZodValidationPipe(UuidSchema)) readingId: string,
  ): Promise<ApiSuccessResponse<WaterReading>> {
    const data = await this.readingsService.getById(tenant.organizationId, readingId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }
}

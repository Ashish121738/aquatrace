import { Body, Controller, Get, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type ApiSuccessResponse,
  type CreateTraceEventBodyInput,
  CreateTraceEventBodySchema,
  type ListTraceEventsQuery,
  ListTraceEventsQuerySchema,
  type TraceEvent,
  UuidSchema,
} from '@aquatrace/types';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../common/types/auth-request';
import { TraceEventsService } from './trace-events.service';

@ApiTags('Trace Events')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 401, description: 'Unauthorized' })
@ApiResponse({ status: 403, description: 'Forbidden' })
@Controller('organizations/:organizationId/trace-events')
@UseGuards(TenantGuard, RolesGuard)
export class TraceEventsController {
  constructor(
    @Inject(TraceEventsService) private readonly traceEventsService: TraceEventsService,
  ) {}

  @Post()
  @Roles('OWNER', 'ADMIN', 'OPERATOR')
  async create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateTraceEventBodySchema)) body: CreateTraceEventBodyInput,
  ): Promise<ApiSuccessResponse<TraceEvent>> {
    const data = await this.traceEventsService.create(tenant.organizationId, body);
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
    @Query(new ZodValidationPipe(ListTraceEventsQuerySchema)) query: ListTraceEventsQuery,
  ): Promise<ApiSuccessResponse<TraceEvent[]>> {
    const result = await this.traceEventsService.list(tenant.organizationId, query);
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

  @Get(':eventId')
  @Roles('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER')
  async getById(
    @CurrentTenant() tenant: TenantContext,
    @Param('eventId', new ZodValidationPipe(UuidSchema)) eventId: string,
  ): Promise<ApiSuccessResponse<TraceEvent>> {
    const data = await this.traceEventsService.getById(tenant.organizationId, eventId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }
}

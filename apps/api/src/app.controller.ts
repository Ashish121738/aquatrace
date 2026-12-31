import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { ApiInfoResponse, ServiceHealth } from '@aquatrace/types';
import { AppService, type ReadinessResponse } from './app.service';
import { Public } from './common/decorators/public.decorator';

@ApiTags('System')
@Public()
@Controller()
export class AppController {
  constructor(@Inject(AppService) private readonly appService: AppService) {}

  @Get()
  getInfo(): ApiInfoResponse {
    return this.appService.getInfo();
  }

  @Get('health')
  getHealth(): ServiceHealth {
    return this.appService.getHealth();
  }

  @Get('ready')
  @ApiOperation({ summary: 'Database readiness probe' })
  @ApiResponse({ status: 200, description: 'Database is reachable' })
  @ApiResponse({ status: 503, description: 'Database unavailable' })
  async getReadiness(): Promise<ReadinessResponse> {
    return this.appService.getReadiness();
  }
}

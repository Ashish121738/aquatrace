import { Controller, Get, Inject } from '@nestjs/common';
import type { ApiInfoResponse, ServiceHealth } from '@aquatrace/types';
import { AppService, type ReadinessResponse } from './app.service';
import { Public } from './common/decorators/public.decorator';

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
  async getReadiness(): Promise<ReadinessResponse> {
    return this.appService.getReadiness();
  }
}

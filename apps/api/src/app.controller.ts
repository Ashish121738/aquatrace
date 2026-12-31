import { Controller, Get } from '@nestjs/common';
import type { ApiInfoResponse, ServiceHealth } from '@aquatrace/types';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getInfo(): ApiInfoResponse {
    return this.appService.getInfo();
  }

  @Get('health')
  getHealth(): ServiceHealth {
    return this.appService.getHealth();
  }
}

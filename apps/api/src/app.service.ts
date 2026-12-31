import { Injectable } from '@nestjs/common';
import type { ApiInfoResponse, ServiceHealth } from '@aquatrace/types';

@Injectable()
export class AppService {
  getHealth(): ServiceHealth {
    return {
      service: 'api',
      status: 'ok',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
    };
  }

  getInfo(): ApiInfoResponse {
    return {
      name: 'AquaTrace API',
      environment: process.env.NODE_ENV ?? 'development',
      status: 'ok',
      services: {
        api: this.getHealth(),
      },
    };
  }
}

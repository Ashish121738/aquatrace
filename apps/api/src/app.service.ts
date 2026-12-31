import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { ApiInfoResponse, ServiceHealth } from '@aquatrace/types';
import { APP_ENV } from './config/env.module';
import type { AppEnv } from './config/env.schema';
import { PrismaService } from './prisma/prisma.service';

export interface ReadinessResponse {
  status: 'ok';
  database: 'up';
  timestamp: string;
}

@Injectable()
export class AppService {
  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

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
      environment: this.env.NODE_ENV,
      status: 'ok',
      services: {
        api: this.getHealth(),
      },
    };
  }

  async getReadiness(): Promise<ReadinessResponse> {
    const dbHealthy = await this.prisma.isHealthy();
    if (!dbHealthy) {
      throw new ServiceUnavailableException({
        code: 'DATABASE_UNAVAILABLE',
        message: 'PostgreSQL readiness check failed.',
      });
    }

    return {
      status: 'ok',
      database: 'up',
      timestamp: new Date().toISOString(),
    };
  }
}

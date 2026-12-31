import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../../config/env.module';
import type { AppEnv } from '../../config/env.schema';
import { ErrorMonitoringService } from './error-monitoring.service';
import { StructuredLoggerService } from './structured-logger.service';

@Global()
@Module({
  providers: [
    {
      provide: StructuredLoggerService,
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => new StructuredLoggerService(env.LOG_LEVEL),
    },
    ErrorMonitoringService,
  ],
  exports: [StructuredLoggerService, ErrorMonitoringService],
})
export class ObservabilityModule {}

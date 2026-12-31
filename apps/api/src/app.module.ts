import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AlertsModule } from './alerts/alerts.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { EnvModule, APP_ENV } from './config/env.module';
import type { AppEnv } from './config/env.schema';
import { OrganizationsModule } from './organizations/organizations.module';
import { PrismaModule } from './prisma/prisma.module';
import { ReadingsModule } from './readings/readings.module';
import { SensorsModule } from './sensors/sensors.module';
import { SitesModule } from './sites/sites.module';
import { TraceEventsModule } from './trace-events/trace-events.module';

@Module({
  imports: [
    EnvModule,
    PrismaModule,
    ThrottlerModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => [
        {
          ttl: env.AUTH_RATE_LIMIT_TTL_MS,
          limit: env.AUTH_RATE_LIMIT_MAX,
        },
      ],
    }),
    AuthModule,
    OrganizationsModule,
    SitesModule,
    SensorsModule,
    ReadingsModule,
    AlertsModule,
    TraceEventsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
  ],
})
export class AppModule {}

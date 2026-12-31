import { ExecutionContext, Module } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AlertsModule } from './alerts/alerts.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { AUTH_RATE_LIMIT_KEY } from './common/decorators/auth-rate-limit.decorator';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { ObservabilityModule } from './common/observability/observability.module';
import { APP_ENV, EnvModule } from './config/env.module';
import type { AppEnv } from './config/env.schema';
import { OrganizationsModule } from './organizations/organizations.module';
import { PrismaModule } from './prisma/prisma.module';
import { ReadingsModule } from './readings/readings.module';
import { SensorsModule } from './sensors/sensors.module';
import { SitesModule } from './sites/sites.module';
import { TraceEventsModule } from './trace-events/trace-events.module';

const reflector = new Reflector();

function isAuthRateLimitedRoute(context: ExecutionContext): boolean {
  return Boolean(
    reflector.getAllAndOverride<boolean>(AUTH_RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]),
  );
}

function isProbeRoute(context: ExecutionContext): boolean {
  const req = context.switchToHttp().getRequest<{ path?: string; url?: string }>();
  const rawPath = req.path ?? req.url ?? '';
  const path = rawPath.split('?')[0];
  return path === '/' || path === '/health' || path === '/ready';
}

@Module({
  imports: [
    EnvModule,
    ObservabilityModule,
    PrismaModule,
    ThrottlerModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => [
        {
          name: 'default',
          ttl: env.API_RATE_LIMIT_TTL_MS,
          limit: env.API_RATE_LIMIT_MAX,
          skipIf: (ctx) => isProbeRoute(ctx) || isAuthRateLimitedRoute(ctx),
        },
        {
          name: 'auth',
          ttl: env.AUTH_RATE_LIMIT_TTL_MS,
          limit: env.AUTH_RATE_LIMIT_MAX,
          skipIf: (ctx) => !isAuthRateLimitedRoute(ctx),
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
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
  ],
})
export class AppModule {}

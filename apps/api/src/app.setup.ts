import { RequestMethod } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { ErrorMonitoringService } from './common/observability/error-monitoring.service';
import { createRequestContextMiddleware } from './common/observability/request-logging.middleware';
import { StructuredLoggerService } from './common/observability/structured-logger.service';
import { setupOpenApi } from './common/swagger/openapi.setup';
import type { AppEnv } from './config/env.schema';

export function configureApp(
  app: NestExpressApplication,
  env: Pick<
    AppEnv,
    'CORS_ORIGIN' | 'TRUST_PROXY' | 'JSON_BODY_LIMIT' | 'REQUEST_TIMEOUT_MS' | 'SWAGGER_ENABLED'
  >,
): void {
  const structuredLogger = app.get(StructuredLoggerService, { strict: false });
  const errorMonitoring = app.get(ErrorMonitoringService, { strict: false });

  if (structuredLogger) {
    app.useLogger(structuredLogger);
  }

  app.set('trust proxy', env.TRUST_PROXY);
  app.use(createRequestContextMiddleware(structuredLogger));
  app.use(helmet());

  app.useBodyParser('json', { limit: env.JSON_BODY_LIMIT });
  app.useBodyParser('urlencoded', { extended: true, limit: env.JSON_BODY_LIMIT });

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });

  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: '', method: RequestMethod.GET },
      { path: 'health', method: RequestMethod.GET },
      { path: 'ready', method: RequestMethod.GET },
    ],
  });

  if (env.SWAGGER_ENABLED) {
    setupOpenApi(app);
  }

  app.useGlobalFilters(new HttpExceptionFilter(structuredLogger, errorMonitoring));
  app.enableShutdownHooks();

  const httpServer = app.getHttpServer() as {
    requestTimeout?: number;
    headersTimeout?: number;
    keepAliveTimeout?: number;
  };
  if (httpServer && typeof httpServer === 'object') {
    httpServer.requestTimeout = env.REQUEST_TIMEOUT_MS;
    httpServer.headersTimeout = Math.min(env.REQUEST_TIMEOUT_MS, 15_000);
    httpServer.keepAliveTimeout = 65_000;
  }
}

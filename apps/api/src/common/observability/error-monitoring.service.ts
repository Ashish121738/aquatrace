import { Inject, Injectable, Optional } from '@nestjs/common';
import { APP_ENV } from '../../config/env.module';
import type { AppEnv } from '../../config/env.schema';
import { sanitizeLogText } from './log-sanitizer';
import { getRequestId } from './request-context';
import { StructuredLoggerService } from './structured-logger.service';

export interface ErrorMonitoringEvent {
  timestamp: string;
  environment: string;
  requestId?: string;
  statusCode: number;
  code: string;
  errorName: string;
  message: string;
  stack?: string;
  method?: string;
  path?: string;
  userId?: string;
  organizationId?: string;
}

export interface ErrorMonitorTransport {
  captureException(event: ErrorMonitoringEvent): Promise<void> | void;
}

export const ERROR_MONITOR_TRANSPORT = Symbol('ERROR_MONITOR_TRANSPORT');

@Injectable()
export class ErrorMonitoringService {
  constructor(
    @Inject(APP_ENV)
    private readonly env: Pick<
      AppEnv,
      'NODE_ENV' | 'ERROR_MONITORING_ENABLED' | 'ERROR_MONITORING_DSN'
    >,
    @Optional()
    @Inject(ERROR_MONITOR_TRANSPORT)
    private readonly transport?: ErrorMonitorTransport,
    @Optional()
    private readonly logger?: StructuredLoggerService,
  ) {}

  isEnabled(): boolean {
    return this.env.ERROR_MONITORING_ENABLED;
  }

  async captureServerError(params: {
    exception: unknown;
    statusCode: number;
    code: string;
    requestId?: string;
    method?: string;
    path?: string;
    userId?: string;
    organizationId?: string;
  }): Promise<boolean> {
    if (!this.isEnabled() || params.statusCode < 500) {
      return false;
    }

    const err = params.exception instanceof Error ? params.exception : undefined;
    const event: ErrorMonitoringEvent = {
      timestamp: new Date().toISOString(),
      environment: this.env.NODE_ENV,
      requestId: params.requestId ?? getRequestId(),
      statusCode: params.statusCode,
      code: params.code,
      errorName: err?.name ?? 'NonErrorException',
      message: sanitizeLogText(err?.message ?? 'Unexpected non-Error exception'),
      stack: err?.stack ? sanitizeLogText(err.stack) : undefined,
      method: params.method,
      path: params.path,
      userId: params.userId,
      organizationId: params.organizationId,
    };

    try {
      if (this.transport) {
        await this.transport.captureException(event);
        return true;
      }

      if (this.env.ERROR_MONITORING_DSN) {
        const response = await fetch(this.env.ERROR_MONITORING_DSN, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(event),
          signal: AbortSignal.timeout(2000),
        });
        if (!response.ok) {
          this.logger?.warn(
            `Error monitoring endpoint returned HTTP ${response.status}`,
            ErrorMonitoringService.name,
          );
          return false;
        }
        return true;
      }

      return false;
    } catch (monitorErr) {
      this.logger?.warn(
        `Error monitoring delivery failed: ${monitorErr instanceof Error ? monitorErr.message : 'unknown error'}`,
        ErrorMonitoringService.name,
      );
      return false;
    }
  }
}

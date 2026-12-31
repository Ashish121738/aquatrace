import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@aquatrace/db';
import type { ApiErrorResponse } from '@aquatrace/types';
import { ZodError } from 'zod';
import { ErrorMonitoringService } from '../observability/error-monitoring.service';
import { sanitizeLogText } from '../observability/log-sanitizer';
import { getRequestId } from '../observability/request-context';
import { StructuredLoggerService } from '../observability/structured-logger.service';

interface HttpRequestLike {
  requestId?: string;
  method?: string;
  path?: string;
  user?: { userId?: string };
  tenant?: { organizationId?: string };
}

interface HttpResponseLike {
  status(code: number): { json(body: ApiErrorResponse): void };
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly fallbackLogger = new Logger(HttpExceptionFilter.name);

  constructor(
    @Optional() private readonly structuredLogger?: StructuredLoggerService,
    @Optional() private readonly errorMonitoring?: ErrorMonitoringService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request =
      typeof (ctx as { getRequest?: () => HttpRequestLike }).getRequest === 'function'
        ? ctx.getRequest<HttpRequestLike>()
        : undefined;
    const response = ctx.getResponse<HttpResponseLike>();
    const requestId = request?.requestId ?? getRequestId();

    const { statusCode, code, message } = this.mapException(exception);

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logServerError(exception, requestId, request);
      void this.errorMonitoring?.captureServerError({
        exception,
        statusCode,
        code,
        requestId,
        method: request?.method,
        path: request?.path,
        userId: request?.user?.userId,
        organizationId: request?.tenant?.organizationId,
      });
    }

    const payload: ApiErrorResponse = {
      success: false,
      statusCode,
      code,
      message,
      ...(requestId ? { requestId } : {}),
      timestamp: new Date().toISOString(),
    };

    response.status(statusCode).json(payload);
  }

  private logServerError(exception: unknown, requestId?: string, request?: HttpRequestLike): void {
    const err = exception instanceof Error ? exception : undefined;
    const sanitizedMsg = err ? sanitizeLogText(err.message) : 'Unexpected non-Error exception';
    const sanitizedStack = err?.stack ? sanitizeLogText(err.stack) : undefined;

    if (this.structuredLogger) {
      this.structuredLogger.writeEntry('error', {
        context: HttpExceptionFilter.name,
        requestId,
        method: request?.method,
        path: request?.path,
        userId: request?.user?.userId,
        organizationId: request?.tenant?.organizationId,
        message: sanitizedMsg,
        ...(sanitizedStack ? { trace: sanitizedStack } : {}),
      });
      return;
    }

    this.fallbackLogger.error(sanitizedMsg, sanitizedStack);
  }

  private mapException(exception: unknown): {
    statusCode: number;
    code: string;
    message: string;
  } {
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
        return {
          statusCode,
          code: this.defaultCodeForStatus(statusCode),
          message: 'An unexpected internal error occurred.',
        };
      }

      const body = exception.getResponse();

      if (typeof body === 'string') {
        return {
          statusCode,
          code: this.defaultCodeForStatus(statusCode),
          message: body,
        };
      }

      if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        const rawMessage = record.message;
        const message = Array.isArray(rawMessage)
          ? rawMessage.join('; ')
          : typeof rawMessage === 'string'
            ? rawMessage
            : exception.message;
        const code =
          typeof record.code === 'string' ? record.code : this.defaultCodeForStatus(statusCode);
        return { statusCode, code, message };
      }

      return {
        statusCode,
        code: this.defaultCodeForStatus(statusCode),
        message: exception.message,
      };
    }

    if (exception instanceof ZodError) {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_ERROR',
        message: exception.issues
          .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
          .join('; '),
      };
    }

    if (exception instanceof Error) {
      const httpLike = exception as Error & { status?: unknown; statusCode?: unknown };
      const rawStatus =
        typeof httpLike.statusCode === 'number'
          ? httpLike.statusCode
          : typeof httpLike.status === 'number'
            ? httpLike.status
            : undefined;
      if (rawStatus === HttpStatus.PAYLOAD_TOO_LARGE) {
        return {
          statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request payload exceeds the allowed size limit.',
        };
      }
      if (rawStatus === HttpStatus.BAD_REQUEST) {
        return {
          statusCode: HttpStatus.BAD_REQUEST,
          code: 'BAD_REQUEST',
          message: 'Malformed request payload.',
        };
      }
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        return {
          statusCode: HttpStatus.CONFLICT,
          code: 'UNIQUE_CONSTRAINT_VIOLATION',
          message: 'A record with the provided unique value already exists.',
        };
      }
      if (exception.code === 'P2003') {
        return {
          statusCode: HttpStatus.BAD_REQUEST,
          code: 'FOREIGN_KEY_VIOLATION',
          message: 'Referenced resource does not exist or violates tenant constraints.',
        };
      }
      if (exception.code === 'P2025') {
        return {
          statusCode: HttpStatus.NOT_FOUND,
          code: 'RECORD_NOT_FOUND',
          message: 'Requested record was not found.',
        };
      }
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred.',
    };
  }

  private defaultCodeForStatus(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'TOO_MANY_REQUESTS';
      case HttpStatus.INTERNAL_SERVER_ERROR:
        return 'INTERNAL_SERVER_ERROR';
      case HttpStatus.SERVICE_UNAVAILABLE:
        return 'SERVICE_UNAVAILABLE';
      default:
        return 'HTTP_ERROR';
    }
  }
}

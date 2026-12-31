import * as http from 'node:http';
import { HttpException, HttpStatus, type ArgumentsHost } from '@nestjs/common';
import type { ApiErrorResponse } from '@aquatrace/types';
import { describe, expect, it, vi } from 'vitest';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import {
  ErrorMonitoringService,
  type ErrorMonitoringEvent,
} from '../src/common/observability/error-monitoring.service';
import {
  getRequestId,
  requestContextStorage,
  resolveRequestId,
} from '../src/common/observability/request-context';
import { StructuredLoggerService } from '../src/common/observability/structured-logger.service';

describe('Observability: Request IDs, Structured Logger & Error Monitoring', () => {
  it('validates incoming X-Request-Id and generates secure UUIDs for missing or malicious IDs', () => {
    expect(resolveRequestId('req-trace-123456')).toBe('req-trace-123456');

    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(resolveRequestId(undefined)).toMatch(uuidRe);
    expect(resolveRequestId('short')).toMatch(uuidRe);
    expect(resolveRequestId('bad\r\ninjected-header')).toMatch(uuidRe);
    expect(resolveRequestId('<script>alert(1)</script>')).toMatch(uuidRe);
    expect(resolveRequestId('x'.repeat(100))).toMatch(uuidRe);
  });

  it('isolates requestId across concurrent AsyncLocalStorage contexts', async () => {
    const results = await Promise.all(
      ['req-alpha-001', 'req-beta-002', 'req-gamma-003'].map(
        (id) =>
          new Promise<string | undefined>((resolve) => {
            requestContextStorage.run({ requestId: id }, () => {
              setTimeout(() => resolve(getRequestId()), 5);
            });
          }),
      ),
    );
    expect(results).toEqual(['req-alpha-001', 'req-beta-002', 'req-gamma-003']);
  });

  it('StructuredLoggerService emits sanitized JSON and survives stream write failures', () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const logger = new StructuredLoggerService('log');

    requestContextStorage.run({ requestId: 'req-log-12345' }, () => {
      logger.log(
        'Failed password=mysecret postgresql://u:p@host:5432/db Bearer tok123==',
        'TestCtx',
      );
    });

    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(stdoutSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(parsed.level).toBe('info');
    expect(parsed.requestId).toBe('req-log-12345');
    expect(parsed.message).toContain('password=[REDACTED]');
    expect(parsed.message).toContain('[REDACTED_DB_URL]');
    expect(parsed.message).toContain('Bearer [REDACTED_TOKEN]');
    expect(parsed.message).not.toContain('mysecret');
    stdoutSpy.mockRestore();

    const failingSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw new Error('EPIPE');
    });
    expect(() => logger.log('should not throw')).not.toThrow();
    failingSpy.mockRestore();
  });

  it('ErrorMonitoringService reports sanitized 5xx errors only when enabled and ignores 4xx', async () => {
    const captured: ErrorMonitoringEvent[] = [];
    const transport = {
      captureException: (ev: ErrorMonitoringEvent) => {
        captured.push(ev);
      },
    };

    const disabledService = new ErrorMonitoringService(
      { NODE_ENV: 'test', ERROR_MONITORING_ENABLED: false },
      transport,
    );
    expect(
      await disabledService.captureServerError({
        exception: new Error('boom'),
        statusCode: 500,
        code: 'INTERNAL_SERVER_ERROR',
      }),
    ).toBe(false);
    expect(captured).toHaveLength(0);

    const enabledService = new ErrorMonitoringService(
      { NODE_ENV: 'production', ERROR_MONITORING_ENABLED: true },
      transport,
    );
    expect(
      await enabledService.captureServerError({
        exception: new Error('validation failed'),
        statusCode: 400,
        code: 'VALIDATION_ERROR',
      }),
    ).toBe(false);

    expect(
      await enabledService.captureServerError({
        exception: new Error('DB crash password=topsecret postgresql://a:b@db:5432/prod'),
        statusCode: 500,
        code: 'INTERNAL_SERVER_ERROR',
        requestId: 'req-err-99999',
        method: 'POST',
        path: '/api/v1/readings',
        userId: 'user-1',
        organizationId: 'org-1',
      }),
    ).toBe(true);

    expect(captured).toHaveLength(1);
    expect(captured[0]?.requestId).toBe('req-err-99999');
    expect(captured[0]?.message).not.toContain('topsecret');
    expect(captured[0]?.message).toContain('[REDACTED_DB_URL]');

    // Monitoring transport failure must never throw
    const throwingService = new ErrorMonitoringService(
      { NODE_ENV: 'production', ERROR_MONITORING_ENABLED: true },
      {
        captureException: () => {
          throw new Error('monitoring down');
        },
      },
    );
    await expect(
      throwingService.captureServerError({
        exception: new Error('boom'),
        statusCode: 500,
        code: 'INTERNAL_SERVER_ERROR',
      }),
    ).resolves.toBe(false);
  });

  it('HttpExceptionFilter logs 5xx once with requestId and includes requestId in error body', () => {
    const logger = new StructuredLoggerService('log');
    const writeSpy = vi.spyOn(logger, 'writeEntry').mockImplementation(() => undefined);
    const monitoring = { captureServerError: vi.fn().mockResolvedValue(true) };
    const filter = new HttpExceptionFilter(logger, monitoring as unknown as ErrorMonitoringService);

    let capturedBody: ApiErrorResponse | undefined;
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ requestId: 'req-filter-1234', method: 'GET', path: '/api/v1/sites' }),
        getResponse: () => ({
          status: () => ({
            json: (body: ApiErrorResponse) => {
              capturedBody = body;
            },
          }),
        }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new HttpException('secret internal', HttpStatus.INTERNAL_SERVER_ERROR), host);
    expect(capturedBody?.requestId).toBe('req-filter-1234');
    expect(capturedBody?.message).toBe('An unexpected internal error occurred.');
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(monitoring.captureServerError).toHaveBeenCalledTimes(1);
  });

  it('StructuredLoggerService keeps multiline and log-injection strings on one JSON line', () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const logger = new StructuredLoggerService('log');

    logger.log('line1\n{"level":"error","fake":true}\r\nline2', 'InjectTest');

    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    const rawLine = String(stdoutSpy.mock.calls[0]?.[0]);
    expect(rawLine.endsWith('\n')).toBe(true);
    expect(rawLine.slice(0, -1)).not.toContain('\n');
    expect(rawLine.slice(0, -1)).not.toContain('\r');
    const parsed = JSON.parse(rawLine) as Record<string, unknown>;
    expect(parsed.context).toBe('InjectTest');
    stdoutSpy.mockRestore();
  });

  it('ErrorMonitoringService delivers sanitized 5xx events over HTTP and handles non-2xx responses', async () => {
    const receivedBodies: string[] = [];
    let responseStatus = 202;

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedBodies.push(Buffer.concat(chunks).toString('utf8'));
        res.statusCode = responseStatus;
        res.end('ok');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as { port: number };
    const dsn = `http://127.0.0.1:${address.port}/ingest`;

    try {
      const service = new ErrorMonitoringService({
        NODE_ENV: 'test',
        ERROR_MONITORING_ENABLED: true,
        ERROR_MONITORING_DSN: dsn,
      });

      const ok = await service.captureServerError({
        exception: new Error('Real HTTP fail postgresql://u:secret@db:5432/app'),
        statusCode: 500,
        code: 'INTERNAL_SERVER_ERROR',
        requestId: 'req-http-delivery-1',
        method: 'POST',
        path: '/api/v1/readings',
      });
      expect(ok).toBe(true);
      expect(receivedBodies).toHaveLength(1);
      const sent = JSON.parse(receivedBodies[0] ?? '{}') as Record<string, unknown>;
      expect(sent.requestId).toBe('req-http-delivery-1');
      expect(sent.message).toContain('[REDACTED_DB_URL]');
      expect(sent.message).not.toContain('secret');

      responseStatus = 503;
      const failed = await service.captureServerError({
        exception: new Error('fail again'),
        statusCode: 500,
        code: 'INTERNAL_SERVER_ERROR',
        requestId: 'req-http-delivery-2',
      });
      expect(failed).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

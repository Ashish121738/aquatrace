import { ArgumentsHost, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@aquatrace/db';
import type { ApiErrorResponse } from '@aquatrace/types';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';

function createHostCapture() {
  let capturedStatus = 0;
  let capturedBody: ApiErrorResponse | undefined;

  const host = {
    switchToHttp: () => ({
      getResponse: () => ({
        status: (code: number) => {
          capturedStatus = code;
          return {
            json: (body: ApiErrorResponse) => {
              capturedBody = body;
            },
          };
        },
      }),
    }),
  } as unknown as ArgumentsHost;

  return {
    host,
    getStatus: () => capturedStatus,
    getBody: () => capturedBody,
  };
}

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter();

  it('formats HttpException into standardized ApiErrorResponse', () => {
    const capture = createHostCapture();
    filter.catch(
      new HttpException({ code: 'NOT_FOUND', message: 'Site missing' }, HttpStatus.NOT_FOUND),
      capture.host,
    );

    expect(capture.getStatus()).toBe(404);
    expect(capture.getBody()).toMatchObject({
      success: false,
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Site missing',
    });
  });

  it('maps ZodError to 400 VALIDATION_ERROR', () => {
    const capture = createHostCapture();
    const parsed = z.object({ id: z.string().uuid() }).safeParse({ id: 'bad' });
    if (parsed.success) throw new Error('Expected failure');

    filter.catch(parsed.error, capture.host);
    expect(capture.getStatus()).toBe(400);
    expect(capture.getBody()?.code).toBe('VALIDATION_ERROR');
  });

  it('maps Prisma P2002 to 409 UNIQUE_CONSTRAINT_VIOLATION', () => {
    const capture = createHostCapture();
    const err = new Prisma.PrismaClientKnownRequestError('Unique failed', {
      code: 'P2002',
      clientVersion: '6.19.3',
    });

    filter.catch(err, capture.host);
    expect(capture.getStatus()).toBe(409);
    expect(capture.getBody()?.code).toBe('UNIQUE_CONSTRAINT_VIOLATION');
  });

  it('sanitizes unexpected errors as 500 INTERNAL_SERVER_ERROR and redacts sensitive log tokens', () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const capture = createHostCapture();
    filter.catch(
      new Error(
        'DB fail postgresql://admin:secret@localhost:5432/aquatrace Bearer my-token-no-eq Bearer dG9rZW4xMjM== eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
      ),
      capture.host,
    );

    expect(capture.getStatus()).toBe(500);
    expect(capture.getBody()?.code).toBe('INTERNAL_SERVER_ERROR');
    expect(capture.getBody()?.message).toBe('An unexpected internal error occurred.');

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [loggedMsg, loggedStack] = errorSpy.mock.calls[0] as [string, string | undefined];
    expect(loggedMsg).toContain('[REDACTED_DB_URL]');
    expect(loggedMsg).not.toContain('my-token-no-eq');
    expect(loggedMsg).not.toContain('dG9rZW4xMjM==');
    expect(loggedMsg).toContain('Bearer [REDACTED_TOKEN] Bearer [REDACTED_TOKEN]');
    expect(loggedMsg).toContain('[REDACTED_JWT]');
    expect(loggedMsg).not.toContain('secret');
    expect(loggedStack).not.toContain('secret');
    errorSpy.mockRestore();
  });

  it('never leaks internal messages for HttpException with status >= 500 and redacts secrets in logs', () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const capture = createHostCapture();
    filter.catch(
      new HttpException(
        'Internal failure password=supersecret postgresql://user:pass@db:5432/app Bearer abc123=',
        HttpStatus.INTERNAL_SERVER_ERROR,
      ),
      capture.host,
    );

    expect(capture.getStatus()).toBe(500);
    expect(capture.getBody()).toMatchObject({
      success: false,
      statusCode: 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred.',
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [loggedMsg] = errorSpy.mock.calls[0] as [string, string | undefined];
    expect(loggedMsg).toContain('password=[REDACTED]');
    expect(loggedMsg).toContain('[REDACTED_DB_URL]');
    expect(loggedMsg).toContain('Bearer [REDACTED_TOKEN]');
    expect(loggedMsg).not.toContain('supersecret');
    expect(loggedMsg).not.toContain('abc123=');
    errorSpy.mockRestore();
  });
});

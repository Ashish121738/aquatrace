import { Injectable, type LoggerService } from '@nestjs/common';
import { sanitizeLogText } from './log-sanitizer';
import { getRequestId } from './request-context';

export type AppLogLevel = 'error' | 'warn' | 'log' | 'debug';

const LOG_LEVEL_WEIGHT: Record<AppLogLevel, number> = {
  error: 0,
  warn: 1,
  log: 2,
  debug: 3,
};

@Injectable()
export class StructuredLoggerService implements LoggerService {
  constructor(private readonly minLevel: AppLogLevel = 'log') {}

  log(message: unknown, context?: string): void {
    this.emit('log', message, context);
  }

  error(message: unknown, trace?: string, context?: string): void {
    this.emit('error', message, context, trace);
  }

  warn(message: unknown, context?: string): void {
    this.emit('warn', message, context);
  }

  debug(message: unknown, context?: string): void {
    this.emit('debug', message, context);
  }

  verbose(message: unknown, context?: string): void {
    this.emit('debug', message, context);
  }

  writeEntry(level: AppLogLevel, entry: Record<string, unknown>): void {
    if (LOG_LEVEL_WEIGHT[level] > LOG_LEVEL_WEIGHT[this.minLevel]) {
      return;
    }

    const payload: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level: level === 'log' ? 'info' : level,
      requestId: entry.requestId ?? getRequestId(),
      ...entry,
    };

    try {
      const line = `${JSON.stringify(payload)}\n`;
      if (level === 'error') {
        process.stderr.write(line);
      } else {
        process.stdout.write(line);
      }
    } catch {
      // Never allow logging failures to crash request handling.
    }
  }

  private emit(level: AppLogLevel, message: unknown, context?: string, trace?: string): void {
    if (LOG_LEVEL_WEIGHT[level] > LOG_LEVEL_WEIGHT[this.minLevel]) {
      return;
    }

    const rawMsg =
      typeof message === 'string'
        ? message
        : message instanceof Error
          ? message.message
          : JSON.stringify(message);

    const entry: Record<string, unknown> = {
      context,
      message: sanitizeLogText(rawMsg ?? ''),
    };

    if (trace) {
      entry.trace = sanitizeLogText(trace);
    }

    this.writeEntry(level, entry);
  }
}

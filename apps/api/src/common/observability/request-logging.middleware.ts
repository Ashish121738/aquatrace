import { getRequestId, requestContextStorage, resolveRequestId } from './request-context';
import type { StructuredLoggerService } from './structured-logger.service';

const HEALTH_PATHS = new Set(['/', '/health', '/ready']);

export interface RequestWithContext {
  headers: Record<string, string | string[] | undefined>;
  method?: string;
  path?: string;
  originalUrl?: string;
  requestId?: string;
  user?: { userId?: string };
  tenant?: { organizationId?: string };
}

interface ResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  on(event: 'finish', listener: () => void): void;
}

type NextFunctionLike = () => void;

export function createRequestContextMiddleware(logger?: StructuredLoggerService) {
  return (req: RequestWithContext, res: ResponseLike, next: NextFunctionLike): void => {
    const requestId = resolveRequestId(req.headers['x-request-id']);
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startNs = process.hrtime.bigint();

    res.on('finish', () => {
      if (!logger) {
        return;
      }
      const path = req.path || req.originalUrl?.split('?')[0] || '/';
      if (HEALTH_PATHS.has(path) && res.statusCode < 400) {
        return;
      }

      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'log';

      logger.writeEntry(level, {
        context: 'HTTP',
        requestId: req.requestId ?? getRequestId(),
        method: req.method,
        path,
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        userId: req.user?.userId,
        organizationId: req.tenant?.organizationId,
      });
    });

    requestContextStorage.run({ requestId }, () => {
      next();
    });
  };
}

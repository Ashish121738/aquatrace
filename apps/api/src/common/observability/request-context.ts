import { AsyncLocalStorage } from 'node:async_hooks';
import * as crypto from 'node:crypto';

export interface RequestContext {
  requestId: string;
}

const VALID_REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

export function getRequestId(): string | undefined {
  return requestContextStorage.getStore()?.requestId;
}

export function resolveRequestId(rawHeader: string | string[] | undefined): string {
  const candidate = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (VALID_REQUEST_ID_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
}

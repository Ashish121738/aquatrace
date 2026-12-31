export function sanitizeLogText(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DB_URL]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/=]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(
      /\b(password|passwd|secret|token|authorization|cookie|set-cookie|api[_-]?key|refresh_?token|access_?token)\s*[:=]\s*[^\s,;'"&}]+/gi,
      '$1=[REDACTED]',
    );
}

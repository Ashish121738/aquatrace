import { describe, expect, it } from 'vitest';
import { validateEnv } from '../src/config/env.schema';

const TEST_SECRET = 'test-secret-with-at-least-32-characters-long';

describe('validateEnv', () => {
  it('parses valid environment variables with defaults', () => {
    const env = validateEnv({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
      JWT_ACCESS_SECRET: TEST_SECRET,
    });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.CORS_ORIGIN).toBe('http://localhost:3000');
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_TOKEN_TTL_DAYS).toBe(7);
  });

  it('rejects missing or non-PostgreSQL DATABASE_URL', () => {
    expect(() => validateEnv({ JWT_ACCESS_SECRET: TEST_SECRET })).toThrow();
    expect(() =>
      validateEnv({
        DATABASE_URL: 'mysql://user:pass@localhost:3306/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
      }),
    ).toThrow();
  });

  it('rejects short JWT_ACCESS_SECRET and out-of-range PORT', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow();

    expect(() =>
      validateEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
        PORT: '70000',
      }),
    ).toThrow();
  });
});

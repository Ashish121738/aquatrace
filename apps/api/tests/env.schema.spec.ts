import { describe, expect, it } from 'vitest';
import { validateEnv } from '../src/config/env.schema';

const TEST_SECRET = 'prod-grade-jwt-signing-secret-with-32-plus-chars';
const PROD_DB =
  'postgresql://prod_app:strong_pwd@db.aquatrace.internal:5432/aquatrace?sslmode=require';

describe('validateEnv', () => {
  it('parses valid environment variables with defaults', () => {
    const env = validateEnv({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
      JWT_ACCESS_SECRET: TEST_SECRET,
    });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.CORS_ORIGIN).toBe('http://localhost:3000');
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_TOKEN_TTL_DAYS).toBe(7);
    expect(env.API_RATE_LIMIT_MAX).toBe(120);
    expect(env.JSON_BODY_LIMIT).toBe('100kb');
    expect(env.REQUEST_TIMEOUT_MS).toBe(30000);
    expect(env.DB_READINESS_TIMEOUT_MS).toBe(2000);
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

  it('rejects wildcard CORS_ORIGIN and invalid TRUST_PROXY values', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
        CORS_ORIGIN: '*',
      }),
    ).toThrow();

    expect(() =>
      validateEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
        TRUST_PROXY: 'invalid',
      }),
    ).toThrow();

    expect(() =>
      validateEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
        TRUST_PROXY: '99',
      }),
    ).toThrow();
  });

  it('parses valid TRUST_PROXY boolean and hop counts', () => {
    expect(
      validateEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
        TRUST_PROXY: 'true',
      }).TRUST_PROXY,
    ).toBe(true);

    expect(
      validateEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
        TRUST_PROXY: '1',
      }).TRUST_PROXY,
    ).toBe(1);
  });

  it('enforces strict production CORS, secret, and database TLS requirements', () => {
    const validProd = validateEnv({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://app.aquatrace.io',
      TRUST_PROXY: '1',
      DATABASE_URL: PROD_DB,
      JWT_ACCESS_SECRET: TEST_SECRET,
    });
    expect(validProd.NODE_ENV).toBe('production');
    expect(validProd.TRUST_PROXY).toBe(1);

    // Rejects default localhost CORS in production
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: PROD_DB,
        JWT_ACCESS_SECRET: TEST_SECRET,
      }),
    ).toThrow();

    // Rejects non-https CORS in production
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGIN: 'http://app.aquatrace.io',
        DATABASE_URL: PROD_DB,
        JWT_ACCESS_SECRET: TEST_SECRET,
      }),
    ).toThrow();

    // Rejects placeholder secret in production
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://app.aquatrace.io',
        DATABASE_URL: PROD_DB,
        JWT_ACCESS_SECRET: 'replace-with-a-32-plus-character-random-secret',
      }),
    ).toThrow();

    // Rejects non-TLS or localhost DATABASE_URL in production
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://app.aquatrace.io',
        DATABASE_URL: 'postgresql://prod_app:strong_pwd@db.aquatrace.internal:5432/aquatrace',
        JWT_ACCESS_SECRET: TEST_SECRET,
      }),
    ).toThrow();

    // Accepts CI production smoke-test environment configuration
    const ciSmokeProd = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      CORS_ORIGIN: 'https://app.aquatrace.example',
      TRUST_PROXY: '1',
      SWAGGER_ENABLED: 'false',
      DATABASE_URL: 'postgresql://aquatrace:aquatrace_ci@pg-tls:5432/aquatrace?sslmode=require',
      JWT_ACCESS_SECRET: 'ci-smoke-runtime-signing-key-9f8e7d6c5b4a3210',
    });
    expect(ciSmokeProd.NODE_ENV).toBe('production');
    expect(ciSmokeProd.SWAGGER_ENABLED).toBe(false);
    expect(ciSmokeProd.TRUST_PROXY).toBe(1);
  });
});

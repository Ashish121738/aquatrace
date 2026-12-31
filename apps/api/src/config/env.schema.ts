import { z } from 'zod';

const BooleanFlagSchema = z
  .union([z.boolean(), z.string().trim().min(1)])
  .default(false)
  .transform((val, ctx): boolean => {
    if (typeof val === 'boolean') {
      return val;
    }
    const lower = val.toLowerCase();
    if (lower === 'true' || lower === '1') {
      return true;
    }
    if (lower === 'false' || lower === '0') {
      return false;
    }
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Boolean environment flag must be true or false',
    });
    return z.NEVER;
  });

const TrustProxySchema = z
  .union([z.boolean(), z.number().int().min(0).max(10), z.string().trim().min(1)])
  .default(false)
  .transform((val, ctx): boolean | number => {
    if (typeof val === 'boolean') {
      return val;
    }
    if (typeof val === 'number') {
      return val;
    }
    const lower = val.toLowerCase();
    if (lower === 'false') {
      return false;
    }
    if (lower === 'true') {
      return true;
    }
    if (/^\d+$/.test(val)) {
      const hops = Number(val);
      if (hops >= 0 && hops <= 10) {
        return hops;
      }
    }
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'TRUST_PROXY must be true, false, or an integer hop count between 0 and 10',
    });
    return z.NEVER;
  });

const PLACEHOLDER_SECRETS = [
  'replace-with',
  'changeme',
  'example',
  'dev-secret',
  'test-secret',
  'e2e-test-jwt-secret',
];

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CORS_ORIGIN: z.string().trim().min(1).default('http://localhost:3000'),
    TRUST_PROXY: TrustProxySchema,
    DATABASE_URL: z
      .string()
      .trim()
      .min(1, 'DATABASE_URL is required')
      .refine((val) => val.startsWith('postgresql://') || val.startsWith('postgres://'), {
        message: 'DATABASE_URL must be a PostgreSQL connection string',
      }),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_ISSUER: z.string().trim().min(1).default('aquatrace-api'),
    JWT_AUDIENCE: z.string().trim().min(1).default('aquatrace-client'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    AUTH_RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).default(60000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
    API_RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).default(60000),
    API_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
    JSON_BODY_LIMIT: z.string().trim().min(1).default('100kb'),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
    DB_READINESS_TIMEOUT_MS: z.coerce.number().int().min(100).max(10000).default(2000),
    LOG_LEVEL: z.enum(['error', 'warn', 'log', 'debug']).default('log'),
    SWAGGER_ENABLED: BooleanFlagSchema,
    ERROR_MONITORING_ENABLED: BooleanFlagSchema,
    ERROR_MONITORING_DSN: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined))
      .pipe(z.string().url('ERROR_MONITORING_DSN must be a valid URL').optional()),
    REFRESH_TOKEN_CLEANUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
    REFRESH_TOKEN_CLEANUP_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60000)
      .max(86400000)
      .default(3600000),
    REFRESH_TOKEN_CLEANUP_BATCH_SIZE: z.coerce.number().int().min(10).max(5000).default(500),
  })
  .superRefine((env, ctx) => {
    const origins = env.CORS_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);

    if (origins.length === 0 || origins.some((o) => o === '*')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGIN'],
        message: 'CORS_ORIGIN cannot be empty or contain wildcard "*" when credentials are enabled',
      });
    }

    if (env.NODE_ENV === 'production') {
      if (
        origins.some(
          (o) =>
            o.includes('localhost') ||
            o.includes('127.0.0.1') ||
            o.includes('0.0.0.0') ||
            !o.startsWith('https://'),
        )
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message: 'Production CORS_ORIGIN must use explicit https:// origins (no localhost)',
        });
      }

      const lowerSecret = env.JWT_ACCESS_SECRET.toLowerCase();
      if (PLACEHOLDER_SECRETS.some((p) => lowerSecret.includes(p))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_ACCESS_SECRET'],
          message: 'Production JWT_ACCESS_SECRET cannot use a placeholder or test value',
        });
      }

      const lowerDb = env.DATABASE_URL.toLowerCase();
      if (
        lowerDb.includes('localhost') ||
        lowerDb.includes('127.0.0.1') ||
        lowerDb.includes('aquatrace_dev')
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'Production DATABASE_URL cannot reference localhost or dev credentials',
        });
      }

      if (
        !lowerDb.includes('sslmode=require') &&
        !lowerDb.includes('sslmode=verify-ca') &&
        !lowerDb.includes('sslmode=verify-full')
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message:
            'Production DATABASE_URL must enforce TLS (sslmode=require, verify-ca, or verify-full)',
        });
      }

      if (env.ERROR_MONITORING_ENABLED && !env.ERROR_MONITORING_DSN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ERROR_MONITORING_DSN'],
          message:
            'ERROR_MONITORING_DSN is required when ERROR_MONITORING_ENABLED is true in production',
        });
      }

      if (
        env.ERROR_MONITORING_ENABLED &&
        env.ERROR_MONITORING_DSN &&
        !env.ERROR_MONITORING_DSN.toLowerCase().startsWith('https://')
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ERROR_MONITORING_DSN'],
          message: 'Production ERROR_MONITORING_DSN must use https://',
        });
      }
    }
  });

export type AppEnv = z.infer<typeof EnvSchema>;

export function validateEnv(rawEnv: Record<string, string | undefined>): AppEnv {
  return EnvSchema.parse(rawEnv);
}

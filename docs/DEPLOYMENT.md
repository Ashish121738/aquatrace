# AquaTrace Backend — Production Deployment Guide

This guide covers deploying the `@aquatrace/api` service (`apps/api`) and its PostgreSQL database safely in production.

---

## 1. Required Environment Variables

`EnvSchema` (`apps/api/src/config/env.schema.ts`) validates all environment variables at startup and fails fast on misconfiguration.

| Variable                               | Required in Prod                | Example / Notes                                                                                 |
| -------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `NODE_ENV`                             | Yes                             | `production`                                                                                    |
| `PORT`                                 | No (default `4000`)             | Listening port (`1..65535`)                                                                     |
| `CORS_ORIGIN`                          | Yes                             | Explicit `https://` origin(s), comma-separated (no `localhost`, no `*`)                         |
| `TRUST_PROXY`                          | Recommended `1`                 | `1` behind a single reverse proxy (ALB/Nginx/Cloudflare); `false` if direct                     |
| `DATABASE_URL`                         | Yes                             | `postgresql://<USER>:<PASSWORD>@<HOST>:5432/<DB>?sslmode=require` (no `localhost` or dev creds) |
| `JWT_ACCESS_SECRET`                    | Yes                             | Cryptographically random secret (`>= 32` chars; placeholders rejected)                          |
| `JWT_ISSUER`                           | No (default `aquatrace-api`)    | Must match token verification issuer                                                            |
| `JWT_AUDIENCE`                         | No (default `aquatrace-client`) | Must match token verification audience                                                          |
| `JWT_ACCESS_TTL_SECONDS`               | No (default `900`)              | `60..3600` seconds                                                                              |
| `REFRESH_TOKEN_TTL_DAYS`               | No (default `7`)                | `1..90` days                                                                                    |
| `AUTH_RATE_LIMIT_TTL_MS`               | No (default `60000`)            | Rate-limit window for `/auth/register`, `/auth/login`, `/auth/refresh`                          |
| `AUTH_RATE_LIMIT_MAX`                  | No (default `10`)               | Max auth requests per IP per window                                                             |
| `API_RATE_LIMIT_TTL_MS`                | No (default `60000`)            | General API rate-limit window                                                                   |
| `API_RATE_LIMIT_MAX`                   | No (default `120`)              | Max general API requests per IP per window                                                      |
| `JSON_BODY_LIMIT`                      | No (default `100kb`)            | Maximum JSON/URL-encoded payload size                                                           |
| `REQUEST_TIMEOUT_MS`                   | No (default `30000`)            | HTTP request timeout (`1000..300000` ms)                                                        |
| `DB_READINESS_TIMEOUT_MS`              | No (default `2000`)             | Bounded `/ready` PostgreSQL probe & `statement_timeout` (`100..10000` ms)                       |
| `LOG_LEVEL`                            | No (default `log`)              | `error`, `warn`, `log`, `debug`                                                                 |
| `SWAGGER_ENABLED`                      | No (default `false`)            | Keep `false` in production                                                                      |
| `ERROR_MONITORING_ENABLED`             | No (default `false`)            | Enables generic JSON HTTP `5xx` webhook delivery                                                |
| `ERROR_MONITORING_DSN`                 | If monitoring enabled           | Must use `https://` in production                                                               |
| `REFRESH_TOKEN_CLEANUP_RETENTION_DAYS` | No (default `7`)                | Retention window before expired/revoked tokens are pruned                                       |
| `REFRESH_TOKEN_CLEANUP_INTERVAL_MS`    | No (default `3600000`)          | Cleanup interval (`60000..86400000` ms)                                                         |
| `REFRESH_TOKEN_CLEANUP_BATCH_SIZE`     | No (default `500`)              | Rows deleted per batch (`10..5000`)                                                             |

---

## 2. Database Provisioning & Connection Pooling

- Use **PostgreSQL 16+** with TLS (`sslmode=require` or `sslmode=verify-full`).
- Do **not** expose PostgreSQL port `5432` to the public internet. Bind it to a private VPC/Docker network (`docker-compose.prod.yml` omits host `ports` on `postgres`).
- For managed/serverless PostgreSQL (e.g. Neon) or pooled deployments, configure `?sslmode=require&connection_limit=10&pool_timeout=10&connect_timeout=5` in `DATABASE_URL` sized to `(total DB max_connections - reserved) / API replicas`.

---

## 3. Migration Deployment

Run Prisma migrations **before** rolling out new API container instances:

```bash
export DATABASE_URL="postgresql://<USER>:<PASSWORD>@<HOST>:5432/<DB>?sslmode=require"
pnpm --filter @aquatrace/db db:validate
pnpm --filter @aquatrace/db db:migrate:deploy
```

- Always author **backward-compatible (expand-and-contract)** migrations so previous API replicas can run safely while new replicas start.

---

## 4. Docker Image Build & Container Startup

Build from the **monorepo root** so `@aquatrace/db` and `@aquatrace/types` workspace packages are included:

```bash
docker build -t aquatrace-api:<VERSION> -f apps/api/Dockerfile .
```

The runtime image runs as non-root `USER node` (`node:22-alpine`) with production dependencies only (`pnpm prune --prod --ignore-scripts`), `NODE_ENV=production`, and PID 1 `node apps/api/dist/main`.

### Standalone Container Example

```bash
docker run -d \
  --name aquatrace-api \
  --restart unless-stopped \
  -p 127.0.0.1:4000:4000 \
  --env-file /secure/path/aquatrace-api.prod.env \
  aquatrace-api:<VERSION>
```

### Production Compose Example

```bash
docker compose -f docker-compose.prod.yml --env-file /secure/path/aquatrace.prod.env up -d
```

---

## 5. Health-Check Verification

AquaTrace separates **liveness** and **readiness**:

- **Liveness (`GET /health`):** Returns `200` when the Node/Nest HTTP server is responsive (used by `Dockerfile` `HEALTHCHECK`).
- **Readiness (`GET /ready`):** Executes `SELECT 1` inside a bounded PostgreSQL transaction (`SET LOCAL statement_timeout = <DB_READINESS_TIMEOUT_MS>`), returning `200` (`database: "up"`) or `503` (`DATABASE_UNAVAILABLE`). Used by `docker-compose.prod.yml` and load balancers.

Verify after startup:

```bash
curl -fsS http://127.0.0.1:4000/health
curl -fsS http://127.0.0.1:4000/ready
```

---

## 6. HTTPS & Reverse Proxy Configuration

Terminate TLS at a reverse proxy (Nginx, Caddy, AWS ALB, or Cloudflare) in front of `127.0.0.1:4000`:

- Set `TRUST_PROXY=1` (matching your exact proxy hop count) so `ThrottlerGuard` resolves client IPs from `X-Forwarded-For` without allowing direct IP spoofing.
- Forward `X-Forwarded-For`, `X-Forwarded-Proto: https`, and `X-Request-Id` headers.
- Set `CORS_ORIGIN` to the exact `https://` frontend origin(s).

---

## 7. Secret Management & Rotation

- Inject `JWT_ACCESS_SECRET` and `DATABASE_URL` via your secret manager (AWS Secrets Manager, GCP Secret Manager, Vault, or Kubernetes Secrets) — never bake secrets into Docker images or commit `.env` files.
- Generate `JWT_ACCESS_SECRET` with at least 256 bits of entropy:
  ```bash
  node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
  ```
- Rotating `JWT_ACCESS_SECRET` immediately invalidates existing short-lived access tokens (`15m` default); clients automatically obtain new tokens via `/api/v1/auth/refresh`.
- Note on multi-replica scaling: `@nestjs/throttler` currently uses in-memory storage per instance; configure a shared Redis `ThrottlerStorage` before scaling beyond one API replica.

---

## 8. Database Backup & Restoration

- **Automated snapshots:** Enable daily snapshots + Point-in-Time Recovery (PITR) on managed PostgreSQL (e.g. Neon/RDS).
- **Manual logical backup:**
  ```bash
  pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" > aquatrace_$(date -u +%Y%m%dT%H%M%SZ).dump
  ```
- **Restore verification (test on staging first):**
  ```bash
  pg_restore --clean --if-exists --no-owner --no-acl -d "$RESTORE_DATABASE_URL" aquatrace_<TIMESTAMP>.dump
  ```

---

## 9. Updates, Graceful Shutdown & Rollback

- **Graceful shutdown:** Sending `SIGTERM` triggers NestJS `enableShutdownHooks()`, stops the `RefreshTokenCleanupService` interval (awaiting any active batch), and closes Prisma via `PrismaService.onModuleDestroy()`. Keep `stop_grace_period: 30s` aligned with `REQUEST_TIMEOUT_MS`.
- **Rollback:**
  1. Re-deploy the previous immutable container tag (`aquatrace-api:<PREVIOUS_VERSION>`).
  2. Because migrations are forward-only and backward-compatible, avoid destructive `DROP` migrations until the previous application version is fully retired. If a rollback requires schema changes, restore from the pre-deployment backup or apply a forward compensating migration.

---

## 10. Troubleshooting

- **Startup fails immediately:** Check container logs (`docker logs aquatrace-api`) for Zod `EnvSchema` validation errors (e.g. `CORS_ORIGIN` using `http://`/`localhost`, missing `sslmode=require`, or placeholder `JWT_ACCESS_SECRET`).
- **`/ready` returns `503`:** Verify `DATABASE_URL` credentials, TLS mode, security group/network reachability, and `DB_READINESS_TIMEOUT_MS`.
- **Unexpected `429` for all users:** Verify `TRUST_PROXY` matches the reverse-proxy hop count so `req.ip` reflects client IPs rather than the proxy IP.

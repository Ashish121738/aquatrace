# AquaTrace

AquaTrace is a full-stack monorepo combining a Next.js web frontend, a NestJS backend API, and a Python FastAPI ML service.

## Monorepo Structure

```text
Aqua-trace/
├── apps/
│   ├── web/            # Next.js + TypeScript frontend (port 3000)
│   ├── api/            # NestJS + TypeScript API (port 4000)
│   └── ml-service/     # Python + FastAPI ML service (port 8000)
├── packages/
│   ├── config/         # Shared tsconfig and ESLint configs
│   └── types/          # Shared TypeScript interfaces and contracts
├── .github/workflows/  # CI pipeline
├── docker-compose.dev.yml
├── pnpm-workspace.yaml
└── turbo.json
```

## Prerequisites

- **Node.js** `>= 20` (LTS `v22` recommended)
- **pnpm** `>= 9`
- **Python** `>= 3.11` with `venv` and `pip`
- **Docker & Docker Compose** (optional, for containerized dev)

> **Windows PowerShell note:** If PowerShell blocks `.ps1` shims (`pnpm`, `npm`, `npx`), either use `*.cmd` (e.g., `pnpm.cmd`) or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

## Setup

1. **Install JS/TS workspace dependencies:**

   ```bash
   pnpm install
   ```

2. **Set up the Python ML service virtual environment:**

   ```bash
   cd apps/ml-service
   py -m venv .venv
   # Windows PowerShell: .venv\Scripts\Activate.ps1
   # macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   ```

3. **Environment templates:**
   Each app includes an `.env.example` template. Copy it to `.env` (or `.env.local` for `apps/web`) when local overrides are needed. Never commit `.env` files or secrets.

## Common Commands

From the repository root:

```bash
pnpm dev           # Start JS/TS apps in watch mode via Turborepo
pnpm build         # Build all JS/TS packages and apps
pnpm lint          # Lint all JS/TS packages and apps
pnpm typecheck     # Type-check all JS/TS packages and apps
pnpm format:check  # Check Prettier formatting
```

Run the ML service locally:

```bash
cd apps/ml-service
uvicorn app.main:app --reload --port 8000
```

Run ML service tests and lint:

```bash
cd apps/ml-service
ruff check .
pytest
```

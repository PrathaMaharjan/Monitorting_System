# Centralized Website Monitoring System

This TypeScript monorepo currently contains the Next.js starter and an independent Node.js worker. The worker logs its startup and emits a process heartbeat every 60 seconds. A heartbeat only shows that the process is running. Website checks, scheduling, storage, authentication and alerts are still pending.

## Local setup

Use Node.js 22.17 or newer and npm 10 or newer. Run commands from the repository root. If you still have the original nested my-app Git repository, use a fresh clone in a separate directory and preserve any local changes.

```sh
git clone https://github.com/PrathaMaharjan/Monitorting_System.git
cd Monitorting_System
npm ci
npm run dev
```

Open http://localhost:3000 to see the starter page. In a second terminal at the repository root, start the worker in watch mode.

```sh
npm run dev:worker
```

Stop the web server with Ctrl+C. The worker should continue emitting JSON heartbeat events. Stop the worker separately with Ctrl+C.

## Local PostgreSQL and Redis

Install Docker with Compose v2.20 or newer and start the Linux container engine. On Windows, use [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/). After `npm ci`, run these from the repository root.

```sh
npm run infra:init
npm run infra:up
npm run infra:status
npm run infra:check
```

- `infra:init` creates a Git-ignored root `.env` with independent random passwords. It preserves an existing file. Compare existing settings with `.env.example` and fill any missing values. Keep passwords private.
- `infra:up` starts PostgreSQL 18 and Redis 8 and waits for both health checks. The host ports bind only to 127.0.0.1. To avoid a conflict, change `POSTGRES_PORT` (15432) or `REDIS_PORT` (16379) in `.env`.
- `infra:check` runs an authenticated SQL query and Redis PING from Node. Expect `PostgreSQL OK` and `Redis OK`. Any failure sets a nonzero exit code. Shell variables override values in `.env`.
- `POSTGRES_USER` and `POSTGRES_DB` default to `monitor` and `monitoring`. PostgreSQL applies those settings and `POSTGRES_PASSWORD` on first initialization. Keep the original credentials when reusing a volume. `REDIS_PASSWORD` authenticates the local Redis service.

Run `npm run infra:down` to stop the services and keep both named volumes. Repeat `infra:up` and `infra:check` to verify a restart. Avoid `down -v` as it deletes the data. Redis uses append-only persistence and a no-eviction policy for future queue jobs.

This configuration is for development only. The web starter and worker heartbeat still run independently of these services. No schema migrations or queue jobs are required at this stage.

## Verification

```sh
npm run lint
npm run typecheck
npm run build
```

Lint runs ESLint on the web app. Type checking and production builds cover both applications. After building, run `npm start` and `npm run start:worker` in separate terminals. Verify the web page returns HTTP 200 and the worker keeps running when the web server stops.

## Layout

- `apps/web` contains the Next.js App Router application with React and Tailwind CSS.
- `apps/worker` contains the standalone Node.js process. Development uses Node's TypeScript stripping. Production runs compiled JavaScript from `dist/`.
- `docker` contains the local Compose file and `scripts` contains setup and connection checks.
- `packages/database` and `packages/shared` reserve space for later steps.

Use the root package-lock.json for both workspaces. To add a dependency to one app, run `npm install <package> -w @monitor/web` or `npm install <package> -w @monitor/worker`.

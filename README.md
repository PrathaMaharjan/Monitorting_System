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

No secrets, migrations, Docker containers or environment files are required yet. The optional PORT variable can be set in the shell before starting the production web server. Keep local credentials out of Git.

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
- `packages/database`, `packages/shared` and `docker` reserve space for later steps.

Use the root package-lock.json for both workspaces. To add a dependency to one app, run `npm install <package> -w @monitor/web` or `npm install <package> -w @monitor/worker`.

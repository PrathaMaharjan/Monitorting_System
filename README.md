# Centralized Website Monitoring System

This TypeScript monorepo currently contains the Next.js starter and an independent Node.js worker. The worker consumes BullMQ jobs from Redis. A scheduled system heartbeat verifies the queue pipeline. Website checks, authentication and alerts are still pending.

## Local setup

Use Node.js 22.17 or newer and npm 10 or newer. Run commands from the repository root. If you still have the original nested my-app Git repository, use a fresh clone in a separate directory and preserve any local changes.

```sh
git clone https://github.com/PrathaMaharjan/Monitorting_System.git
cd Monitorting_System
npm ci
npm run dev
```

Open http://localhost:3000 to see the starter page. Register the recurring queue job once, then start the worker in another terminal from the repository root.

```sh
npm run scheduler:register
npm run dev:worker
```

The worker logs `job-completed` when it processes a scheduled heartbeat. Registering again updates the same BullMQ Job Scheduler. Stop the worker separately with Ctrl+C.

## Neon PostgreSQL and local Redis

Run `npm run infra:init` after `npm ci`. This creates a Git-ignored root `.env` with a random Redis password and preserves any existing file.

In the [Neon console](https://console.neon.tech/), open your project, choose **Connect**, select the development branch, database and role, and enable connection pooling. Copy the complete PostgreSQL URL into `DATABASE_URL` in the root `.env`. Add the key if upgrading from the previous local setup. Leave the TLS options in place. Never commit the URL or expose it to browser code.

Run `npm run db:check` to test Neon without Docker. It verifies the server certificate and runs `SELECT 1`. Expect `Neon PostgreSQL OK`. The old POSTGRES_* settings are ignored. No migrations run in this step.

Docker is only needed for Redis. With Docker Desktop running in Linux container mode, run:

```sh
npm run infra:up
npm run infra:status
npm run infra:check
```

The combined check tests Neon and Redis. Redis binds to 127.0.0.1 on REDIS_PORT (default 16379) and uses REDIS_PASSWORD. Shell variables override the root `.env`. Redis uses append-only persistence and a no-eviction policy for future queue jobs.

Run `npm run infra:down` to stop local Redis while keeping its volume. This does not affect Neon. The web starter can run independently. The queue worker requires Redis.

## Database schema

With `DATABASE_URL` set in the private root `.env`, apply schema changes with `npm run db:migrate`. The command runs numbered SQL files from `packages/database/migrations` in order. It records a SHA-256 checksum in `schema_migrations`, skips versions already applied, and rejects changes to an applied file. Pending migrations run in a transaction. A transaction-level advisory lock serializes concurrent migration processes and releases at transaction end.

The initial migration creates organizations, users, memberships, clients, projects, websites, monitors, check results, incidents, incident events, notification channels and deliveries, maintenance windows, and audit logs. UUID defaults, UTC-compatible `timestamptz` columns, foreign keys, status checks, and query indexes are included. A partial unique index allows one active incident per monitor. No application records are seeded. Add future changes as new numbered migration files.

Run `npm run db:check` to test connectivity. The migration command changes the configured Neon database, so check the destination in your private `.env` before running it.

## Website catalog

After signing in, open **Clients**, **Projects**, and **Websites** in that order. Create a client, add a project under it, then register a website with its URL, environment, hosting provider, and active status.

Administrators and managers can manage catalog records within their organization. Developers and viewers can browse the catalog. A child record can only be moved to a parent in the same organization. Clients and projects with dependents cannot be deleted. Use **Archive** to remove a website from the catalog and Overview, stop new checks, and keep its historical results and relationships.

## HTTP uptime checks

Run `npm run db:migrate` after updating the checkout. Start Docker Desktop, run `npm run infra:up`, and start `npm run dev:worker` in its own terminal. The worker registers the uptime schedule automatically and creates one HTTP monitor per active website.

The default check interval is 60 seconds and the requested timeout is 5 seconds. Edit a website to change the interval, timeout, or accepted final HTTP status codes. An empty status field accepts any 2xx response. The worker discovers changes about every 15 seconds, processes ready checks in Redis, and logs their results to PostgreSQL. The dashboard shows the last HTTP code and time to response headers after you refresh it.

The worker uses GET against public HTTP and HTTPS addresses on standard ports. It validates each redirect and skips inactive sites and active maintenance windows. Running this in production also requires an outbound network policy that blocks private and internal destinations. The web server can stop while the worker keeps checking.

## API endpoint monitoring

Open **API monitors** and add a GET endpoint for a registered website. Use a path such as `/api/health`. The default check accepts any 2xx response. You can also require specific HTTP codes, a content type such as `application/json`, and comma-separated JSON fields such as `status, data.version`.

JSON checks read up to 64 KiB and store the outcome without storing the response body. The worker follows redirects on the same origin and applies the same public network restrictions as website uptime checks. If the website URL changes, review and save its API monitors to resume. Edit a monitor and clear **Enabled** to pause its checks. Use **Archive** to hide an API monitor and stop its checks while keeping its history. Archiving closes any open incident for that monitor and records why it closed.

Use the same Redis and worker processes as HTTP uptime monitoring. API results appear in **API monitors** and the **Overview** monitor table.

## Incidents and maintenance

Apply the database migrations before using incident detection. Three consecutive failures or timeouts open one incident for a monitor. A successful check resolves it and records the recovery. Open **Incidents** for its timeline and related checks. Administrators and managers can acknowledge, add notes, and resolve incidents manually.

Open **Incidents → Maintenance windows** to schedule planned downtime for a website. The worker skips website and API checks during the window and resumes when it ends. The form and list use Nepal time. Administrators and managers can cancel a future window or end an active one early.

## Reports and CSV export

Open **Reports** for uptime, response times, and incidents. Choose a website, a preset period, or custom dates in Nepal time. Clicking a website name in the catalog opens its report. Export CSV downloads the selected report and date range with UTC timestamps.

Website reports use the primary HTTP uptime monitor. Individual monitor reports include API checks. Availability is the percentage of recorded checks that passed. Timeouts and failed checks reduce it, while missing results and checks recorded during maintenance are excluded. Performance averages count only checks with response timings. Incident durations count the portion inside the selected period. Historical reports can include archived websites.

## Email alerts

Apply the database migrations. In the worker's private environment, set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, and `NOTIFICATION_FROM_EMAIL` using your SMTP provider's credentials and an authorized sender address. Nodemailer uses STARTTLS by default on port 587. Set `SMTP_PORT=465` if your provider requires implicit TLS. Restart the worker after saving the settings. Without SMTP configuration, the worker continues monitoring and leaves email alerts queued.

Administrators can add recipients under **Settings → Email alerts** and choose alert types and severities. A downtime message is queued when an incident opens. A recovery message is queued when a successful check resolves it. Each event queues at most one email per matching enabled recipient. Acknowledgements, notes, maintenance, and manual resolution do not send recovery messages.

Delivery history shows queued messages and SMTP outcomes. Temporary SMTP rejections and connection failures identified before delivery are retried up to five attempts and within 12 hours. If the outcome is unknown, Sitewatch records the failure and skips automatic retries to avoid sending a duplicate. Disabled or changed recipients are skipped before delivery. Accepted means the SMTP server accepted the message for sending.

## SSL certificate monitoring

After applying the database migrations and restarting the worker, open **SSL certificates**. Sitewatch checks each active HTTPS website on port 443 every six hours. The page shows certificate verification, issuer, expiration, and days remaining. Select a website on the page to see its certificate check history.

Enable **SSL expiry** separately for each recipient under **Settings → Email alerts**. The worker queues one reminder per recipient and certificate in each 30-, 14-, 7-, or 1-day window. A certificate first seen close to expiry uses the current window. Repeated checks in that window do not send duplicate reminders.

## Domain expiration monitoring

Open **Domain expiration** to see registration expiry dates, registrars, and any status published by the registry. The worker checks each active website's registered domain every 24 hours and uses the public RDAP service listed by IANA. Select a website to see its lookup history. A missing public registration or expiry date appears as unavailable, and registry lookup errors do not open uptime incidents. Use your registrar's account dashboard to confirm renewal and auto-renew settings.

For domains without a public expiry date, choose **Set date** and enter the date from your registrar. A manual date takes priority over RDAP, applies to all websites on that registered domain in the workspace, and is interpreted at midnight Nepal time. Choose **Use automatic lookup** to remove it.

Enable **Domain expiry** for a recipient under **Settings → Email alerts** to receive a reminder when a reported date enters the 30-, 14-, 7-, or 1-day window. Websites that share a registered domain in your workspace share the same reminder.

## Application errors from Sentry

Install the [Sentry SDK for your framework](https://docs.sentry.io/platforms/) in the application that should report errors. Use that application's project DSN and deploy it. Confirm Sentry receives an issue before connecting Sitewatch.

In Sentry, create an [internal integration token](https://docs.sentry.io/api/guides/create-auth-token/) with Issues & Events read access (`event:read`). Open **Application errors** as a Sitewatch administrator and copy the website ID for that application. Set these values in the worker's private environment and restart it.

```dotenv
SENTRY_REGION=us
SENTRY_ORG=your-sentry-org-slug
SENTRY_PROJECT=your-sentry-project-slug
SENTRY_WEBSITE_ID=your-sitewatch-website-id
SENTRY_AUTH_TOKEN=your-private-sentry-api-token
```

Set the region to `de` for Sentry's EU data region. The worker imports up to 50 unresolved issues seen in the last 14 days every five minutes. Sitewatch stores issue summaries and shows sync errors alongside the last successful results. Full event details and issue investigation remain in Sentry. The Sentry API token belongs in the worker environment.

## Infrastructure monitoring

The infrastructure agent reports CPU usage, memory usage, disk usage on one selected filesystem, and OS uptime from a server you administer. **Infrastructure** shows the latest readings and the last 60 samples from the past seven days. A server shows **No recent heartbeat** after three minutes without a report. A missing heartbeat can mean the agent, network, or server is unavailable.

From `my-app`, run `npm run infra:agent -- --check` to see whether the agent can read metrics on your computer. This prints the sample in your terminal without sending it to Sitewatch.

1. On **Infrastructure** in Sitewatch, copy the ID of the website that runs on the server. Set `INFRA_WEBSITE_ID` in the Sitewatch web service's private environment.
2. Generate a private agent token with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Set `INFRA_INGEST_TOKEN` on the Sitewatch web service and restart it.
3. Copy `scripts/infrastructure-agent.mts` to the monitored server. With Node 22.17 or later, supply these values in a private environment file.

```dotenv
INFRA_INGEST_URL=https://sitewatch.example.com/api/infrastructure/ingest
INFRA_INGEST_TOKEN=the-same-private-agent-token
# Optional directory on the disk you want to measure. The default is / on Linux or the current drive root on Windows.
INFRA_DISK_PATH=/
```

Run `node --env-file=.env --experimental-strip-types infrastructure-agent.mts` on that server to send one sample. Add `--watch` and run it under your server's process manager to send a sample about every minute. If the server has the full Sitewatch checkout, you can run `npm run infra:agent -- --watch` from its root instead.

For a local trial, run `npm run dev` for the web app and use `http://127.0.0.1:3000/api/infrastructure/ingest` as `INFRA_INGEST_URL` in the same `.env`. The readings describe the computer running the agent. For a remote server, use a Sitewatch HTTPS URL reachable from that server. The web endpoint receives samples directly. Shared hosting needs a provider-supported metrics integration if you cannot run the agent on the host.

## AWS CloudWatch monitoring

Sitewatch can read one EC2 instance's [built-in CloudWatch metrics](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/viewing_metrics_with_cloudwatch.html). It displays the last hour of five-minute CPU averages, network byte totals, and EC2 status checks under **AWS CloudWatch**. The worker refreshes the data every five minutes and keeps the last successful readings if a later request fails.

1. Find the instance ID and region in the AWS EC2 console. In Sitewatch, open **AWS CloudWatch** as an administrator and copy the matching website ID.
2. Give the Sitewatch worker AWS credentials with [`cloudwatch:GetMetricData`](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/permissions-reference-cw.html). Use an IAM role for an AWS-hosted worker or an authorized local AWS profile for development. The AWS SDK uses its [default credentials chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html).
3. Set these values in the worker's private environment, then restart the worker.

```dotenv
CLOUDWATCH_REGION=us-east-1
CLOUDWATCH_INSTANCE_ID=i-your-instance-id
CLOUDWATCH_WEBSITE_ID=your-sitewatch-website-id
# Optional local AWS profile. AWS-hosted workers can use an IAM role.
# AWS_PROFILE=sitewatch
```

This sync uses the standard EC2 metrics AWS already collects. Use the Infrastructure agent for host memory and filesystem usage. [CloudWatch API requests may incur charges](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/metrics-classic-getdata.html).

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
- `packages/database` contains the versioned Neon schema. `packages/shared` is reserved for later steps.

Use the root package-lock.json for both workspaces. To add a dependency to one app, run `npm install <package> -w @monitor/web` or `npm install <package> -w @monitor/worker`.
## Authentication

Run `npm run db:migrate` to create the `sessions` table. Then set `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` (at least 12 characters), and `ORG_NAME` in the private root `.env`. Run `npm run auth:bootstrap` once to create the first organization and administrator. Remove the bootstrap variables from `.env` after the command succeeds. The password is stored as a salted scrypt hash.

Start the web app with `npm run dev`. Visit `/login`, sign in, and open `/dashboard`. `POST /api/auth/login` creates a seven-day HTTP-only session cookie. `GET /api/auth/me` returns the signed-in user and their organization role. `POST /api/auth/logout` deletes the session. The dashboard checks its session on the server for every request.

The bootstrap command rejects a second administrator setup once a membership exists. Administrators can manage users at `/settings/users`. `GET` and `POST /api/admin/users` list and create members within the signed-in organization. `PATCH /api/admin/users/:id` changes a member role. Every route checks the database-backed session and role on the server. User creation and role changes are recorded in `audit_logs`. A session is bound to one organization, and role changes take effect on the next request. Existing users cannot be attached to another organization through this API. Organization switching is still pending.

Sign-in allows five attempts per email address within a 60-second window. Additional attempts return HTTP 429 with a Retry-After header. Neon shares the limit across app instances. Run the database migrations before deploying this change to another database.

# Disposable invoice demo

The public-facing path is `/i/example-eur-100`. Its fictional €100 design review has a €20 credit and €80 due. The reference dataset has no user accounts, payment credentials, mail transport or webhook endpoints. **Use a dedicated demo origin and database.** Never point the reset service at business data.

## Quick local demo

From the repository root, with Docker Compose, OpenSSL, curl and Python 3 installed, run

```sh
./docker/demo/local.sh start
./docker/demo/local.sh check
```

Open [the local-only browser URL](http://127.0.0.1:18082/i/example-eur-100).
The [local override](../docker/compose.demo.local.yml) adds a loopback HTTP listener behind
the same Caddy allowlist. This avoids installing a local CA on the workstation. The probe
also checks [HTTPS](https://localhost:18443/i/example-eur-100) with the project's CA.
Browsers may flag that private certificate. Keep system trust unchanged.

The probe also checks that the cash activity page and API are unavailable on the recipient
origin. For the signed-in walkthrough use the [separate issuer stack](phase6-evidence.md#try-it-locally).
If a rebuild returns 502, check that the backend belongs to both the `app` and `data` networks
and that the edge belongs to `public` and `app`. The Compose file gives the backend's `app`
and the edge's `public` attachments explicit priority. Run `./docker/demo/local.sh start`
again to apply the network configuration, then rerun the probe.

The launcher uses the isolated `invoice-demo-local` project and persists two random secrets in
`docker/.env.demo.local` with owner-only permissions. Keep this ignored file as long as the
database volume exists. Run `./docker/demo/local.sh reset` to reseed and retest or
`./docker/demo/local.sh stop` to remove its containers while retaining the volumes.
Restart with `start`. The manual rehearsal below uses the same ports and a separate project.
Stop the launcher before following those steps. Never use the local override for hosting.

## Run the browser suite locally

From the repository root, start the separate `invoice-e2e` project. It serves the full application on loopback with disposable credentials. Keep this stack local.

```sh
docker compose -f docker/compose.e2e.yml up --build -d --wait
curl -fsS http://127.0.0.1:18080/actuator/health/readiness
curl -fsS http://127.0.0.1:18026/api/v1/messages
curl -fsS http://127.0.0.1:15173/
(
  cd frontend
  corepack pnpm install --frozen-lockfile
  corepack pnpm exec playwright install --only-shell chromium
  corepack pnpm contract:check
  corepack pnpm e2e
)
```

Use `127.0.0.1` consistently for browser and API requests. The SPA uses a build-time origin. Mailpit captures messages on the private container network. PostgreSQL and Redis use tmpfs. To discard this run, use `docker compose -f docker/compose.e2e.yml down -v`. The development stack uses separate services and ports in [docker-compose.yml](../docker/docker-compose.yml).

## Edit a draft in two tabs

Use the loopback `invoice-e2e` services above. Leave the read-only example on port 18082 alone. Register a synthetic issuer at [the local app](http://127.0.0.1:15173/register), add a customer at an `example.test` address and create a draft. The [six-step walkthrough](phase7-evidence.md#reproduce-the-manual-correction) uses two units at €50 plus 19% tax. A price correction to €60 should leave €142.80 due, including the other tab's note after review. Inspect delivery only in [local Mailpit](http://127.0.0.1:18026).

Autosave starts off. Enable it on an existing invoice, change a note and wait for **All changes saved**. For a manual run, leave it off. After a conflict or uncertain response, review the latest copy before acting again. Closing a tab can lose any changes still held in memory.

With this disposable stack running, the focused checks below cover the draft lifecycle. The last command creates synthetic invoices and measures a production build in Chromium with Node 24.

```sh
cd frontend
corepack pnpm exec playwright test e2e/draft.spec.ts e2e/draftRelease.spec.ts e2e/draftAutosave.spec.ts e2e/draftScale.spec.ts
node scripts/check-draft-bundle.mjs
node scripts/measure-draft.mjs
```

After the exercise, return to the repository root and remove only the project started for it with `docker compose -f docker/compose.e2e.yml down -v`. See [the rollback exercise](phase7-evidence.md#release-and-recovery) for version changes.

## Rehearse the restricted deployment

Use Docker Compose v2, OpenSSL and Python 3. Run these commands in a clean shell from the repository root, with no previously exported `DEMO_*` variables. Use a fresh project for each rehearsal. Keep the shell open so that the same temporary secrets remain available until teardown.

```sh
export DEMO_BACKEND_IMAGE=invoice-demo-api:local
export DEMO_FRONTEND_IMAGE=invoice-demo-web:local
export DEMO_DB_PASSWORD="$(openssl rand -hex 32)"
export DEMO_JWT_SECRET="$(openssl rand -hex 48)"
export DEMO_HOST=localhost DEMO_BIND_IP=127.0.0.1 DEMO_HTTP_PORT=18081 DEMO_TLS_PORT=18443

docker build -f docker/Dockerfile.backend -t "$DEMO_BACKEND_IMAGE" backend
docker build -f docker/Dockerfile.frontend -t "$DEMO_FRONTEND_IMAGE" frontend
docker compose -f docker/compose.demo.yml config --quiet
docker compose -f docker/compose.demo.yml up -d --wait
python3 docker/demo/probe.py
```

The frontend build must use the Dockerfile's empty API origin. The E2E frontend image points to a different origin. Caddy issues a local certificate for `https://localhost:18443`. The probe trusts the public root certificate read from this project's edge container for the lifetime of its own process. Browser trust is separate. Leave system trust settings unchanged. The default high ports are for direct HTTPS testing only.

The probe checks the root redirect, static assets, denied requests and the public JSON response over TLS. For a browser smoke check on a trusted origin, open `/i/example-eur-100` in a fresh context. Expect invoice `DEMO-001`, one item, €20 credited, €80 due and no checkout button. Confirm the only API request is the public invoice GET.

### Verify reset and isolation

[The reset service](../docker/compose.demo.yml) waits for backend readiness and Liquibase. It runs [one SQL transaction](../docker/demo/seed.sql) at startup and at midnight UTC. The fixture starts in `VIEWED` so the first GET skips the state change in `backend/src/main/java/com/invoicebuilder/invoice/PublicInvoiceController.java:67-73`. Only the fixed demo identities are replaced. The public token is stable. Line IDs and dates are regenerated.

```sh
docker compose -f docker/compose.demo.yml exec -T reset psql -X -v ON_ERROR_STOP=1 -f /demo/seed.sql
python3 docker/demo/probe.py
docker compose -f docker/compose.demo.yml ps
docker compose -f docker/compose.demo.yml logs --tail 20 reset
```

Exercise the guard only in the local rehearsal. Expect `Unexpected data in demo database, reset cancelled` and a nonzero exit. The database rolls back the uncommitted extra tenant when the session closes. Repeat the probe.

```sh
docker compose -f docker/compose.demo.yml exec -T reset psql -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
INSERT INTO tenant(name, slug) VALUES ('Refusal test', 'other-tenant');
\i /demo/seed.sql
ROLLBACK;
SQL
```

After the rehearsal, `docker compose -f docker/compose.demo.yml down -v` removes that local project's database and certificate volumes. Use this destructive cleanup only for a disposable rehearsal. Do not delete the certificate volume on a public host.

## Publish after provisioning

No public host is provisioned by this repository. Use a dedicated Linux VM with Docker, Compose and Python 3. Build off-host, then select the tested backend and same-origin frontend images by immutable registry digest. Use a fresh database on the VM. Keep the Docker socket private.

1. Point a dedicated DNS name to this host. Allow inbound TCP 80 and 443 for [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https). Restrict administrative access to trusted sources. Verify the provider's current price, transfer allowance and spending limit before provisioning.
2. Copy `docker/compose.demo.yml` and the entire `docker/demo/` directory, preserving their relative paths. Use a mode-0600 environment file outside the checkout. Supply the following values as simple shell assignments. Generate new secrets for this host. Keep these values across restarts. Avoid printing expanded Compose configuration in logs.

| Setting | Public host value |
|---|---|
| `DEMO_HOST` | The dedicated DNS hostname only, with no scheme, path or port |
| `DEMO_BIND_IP` | `0.0.0.0` on the dedicated host |
| `DEMO_HTTP_PORT`, `DEMO_TLS_PORT` | `80` and `443` |
| `DEMO_BACKEND_IMAGE`, `DEMO_FRONTEND_IMAGE` | Respective registry references ending in `@sha256:<digest>` |
| `DEMO_DB_PASSWORD`, `DEMO_JWT_SECRET` | Separate random values from `openssl rand -hex 32` and `openssl rand -hex 48` |

3. Load the trusted host file and deploy. The image memory limits leave headroom for the OS. Check cold starts and steady-state memory on the actual host. A single VM has no failover.

```sh
set -a
. "$HOME/.invoice-demo.env"
set +a
docker compose -f docker/compose.demo.yml config --quiet
docker compose -f docker/compose.demo.yml pull
docker compose -f docker/compose.demo.yml up -d --wait
docker stats --no-stream $(docker compose -f docker/compose.demo.yml ps -q)
python3 docker/demo/probe.py
```

4. Repeat the HTTPS probe from another network using only the public `DEMO_HOST` and `DEMO_TLS_PORT=443`. A clean browser should see the same read-only view. Check that the VM publishes only the edge ports for this project. Check reset logs after the next midnight UTC.

[The edge allowlist](../docker/demo/Caddyfile) accepts only GET/HEAD for the root redirect, one recipient page, application assets and one fixed invoice API path. It drops request credentials before the API. All other HTTPS paths and methods, including registration, private APIs, WebSocket, API keys, exports, webhooks, checkout, OpenAPI and Actuator, receive 404. Only the edge joins the external network. Backend jobs cannot reach outside services, so the scheduled FX refresh can log a network warning. Keep Stripe disabled. Use only isolated test-mode fixtures for payment rehearsals.

**Failure and rollback.** If a denial check fails or the data guard fires, stop the edge immediately with `docker compose -f docker/compose.demo.yml stop edge`. Inspect the reset and backend logs locally. Preserve the two previous image references and the matching edge and seed files. Restore that set and repeat the deploy and probe with the same secrets. If migrations are incompatible, recreate only the disposable data volume after confirming its project and contents. Keep the service offline until every check passes.

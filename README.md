# Invoice Builder

A multi-tenant SaaS invoicing platform for small and medium businesses.

## Try a read-only invoice locally

Run `./docker/demo/local.sh start` with Docker, Compose, OpenSSL, Python 3 and curl available.
Open [the local recipient view](http://127.0.0.1:18082/i/example-eur-100). A fictional
€100 invoice has €20 credited and €80 outstanding. No account or payment method is needed.
Use `./docker/demo/local.sh stop` to stop this demo.

See [setup and optional deployment](docs/demo.md), [the architecture at the start of Phase 4](docs/codebase-snapshot-2026-12-18.md#2-architecture-and-delivery-boundary),
[the roadmap](docs/superpowers/plans/2026-12-18-phase4-roadmap.md) and [decisions and local verification](docs/phase4-evidence.md).

[Desktop screenshot](docs/images/recipient-desktop.png) · [Mobile screenshot](docs/images/recipient-mobile.png)

## Follow up on unpaid invoices

Sign in to the issuer app and open **Receivables**. Choose a currency, customer and age range.
Select **Details** for the cash, credits and reminder history or open the invoice to record a
payment or refund. The [local walkthrough and test results](docs/phase5-evidence.md) use
synthetic data on a separate disposable stack. The recipient demo stays read-only.

[Desktop view](docs/images/receivables-desktop.png) · [Mobile view](docs/images/receivables-mobile.png) · [Reminder operations](docs/reminder-operations.md) · [Local monitoring](docs/observability.md)

## Compare a bank statement locally

Sign in as an issuer and open **Reports → Cash activity**. Pick up to 31 calendar days.
Receipts and reversals use their own booking dates. Read the net separately for each currency.
A fully paid invoice can still have a receipt in the selected period.

Choose a synthetic UTF-8 CSV under **Bank transfer review**. Use the five standard columns or
select **Map columns** and assign them by hand. **Compare** refreshes the report once.
The browser worker checks the file locally and explains ties, duplicates and reversals.
Use **Receipt coverage** to find transfers with no statement line. **Clear** discards the review.
Nothing is posted to the ledger or saved for a future session.

[Example, limits and local checks](docs/phase6-evidence.md) · [Statement rows](docs/images/cash-activity-en.png) · [Receipt coverage](docs/images/cash-activity-de.png) · [Mobile view](docs/images/cash-activity-fr.png)

## Edit the same draft in two sessions

Open one invoice draft in two tabs. Change the price in the first tab and add a note
in the second. After the first save, the other editor can keep the note and choose
the latest prices. Check the server preview, apply the choices and save separately.
The same version check protects Send, Delete and Issue. Existing standard invoices
also offer opt-in autosave after two seconds of inactivity.

Use the [local issuer environment](docs/demo.md#edit-a-draft-in-two-tabs) for this exercise.
The [walkthrough and verification record](docs/phase7-evidence.md) cover recovery
after a lost response. API clients need the [draft revision header](docs/integrations.md#draft-writes-with-an-api-key-or-bearer-token).

## Tech Stack

- **Frontend:** React 19 + TypeScript + Vite + Tailwind 4 + shadcn/ui + Zustand + TanStack Query + TanStack Table v8
- **Draft editing** — React Hook Form owns the fields. A per-document XState v5 actor coordinates guarded writes and conflict review.
- **Statement review** — Dedicated Web Worker, csv-parse and fast-check for randomized tests.
- **Backend:** Java 21 + Spring Boot 3.4 + PostgreSQL 16 + Redis 7
- **Auth:** JWT (access + refresh) + OAuth2 (Google, GitHub)
- **PDF:** iText and ZXing
- **Email** — SendGrid or SMTP, Mailpit in development. The scheduled outbox is opt-in. The demo disables automatic reminders.
- **Monitoring** — Optional Micrometer, Prometheus and Grafana for the local reminder drill.
- **Payments:** Stripe Checkout (optional — see [docs/stripe-setup.md](docs/stripe-setup.md))
- **Integrations:** API keys + signed outbound webhooks (see [docs/integrations.md](docs/integrations.md))
- **Real-time:** WebSocket (Spring STOMP + SockJS)
- **Infra:** Docker Compose / GitHub Actions / GHCR

## Prerequisites

- Java 21 (use [SDKMAN](https://sdkman.io/))
- Node 22+ and pnpm 10+ (use [nvm](https://github.com/nvm-sh/nvm))
- Docker 24+ with Docker Compose
- Make (preinstalled on macOS/Linux)

## Quick Start

```bash
# 1. Bring up infra (postgres, redis, mailpit)
make infra-up

# 2. Run backend (port 8080)
make backend-run

# 3. Run frontend (port 5173)
(cd frontend && corepack pnpm install --frozen-lockfile)
make frontend-run
```

Then open http://localhost:5173.

## Development

| Command | Description |
|---|---|
| `make infra-up` | Start postgres + redis + mailpit |
| `make infra-down` | Stop infra services |
| `make infra-logs` | Tail infra logs |
| `make backend-run` | Run backend in dev mode |
| `make backend-test` | Run backend unit tests |
| `make frontend-install` | Install frontend deps |
| `make frontend-run` | Run frontend dev server |
| `make frontend-build` | Production build |
| `make all-up` | Full stack via docker compose |
| `make all-down` | Tear down full stack |
| `make clean` | Clean build outputs |

## Useful URLs (dev)

| Service | URL |
|---|---|
| Frontend | http://localhost:5173 |
| Backend API | http://localhost:8080/api/v1 |
| API docs (Swagger) | http://localhost:8080/swagger-ui.html |
| Mailpit UI | http://localhost:8026 |
| Postgres | localhost:5433 (user: `invoice`, db: `invoice_builder`) |
| Redis | localhost:6379 |

## Project Structure

```
invoice-builder/
├── backend/        Spring Boot service
├── frontend/       Vite + React SPA
├── docker/         Compose files + Dockerfiles
├── docs/           Architecture and API spec
└── .github/        CI/CD workflows
```

## License

Proprietary.

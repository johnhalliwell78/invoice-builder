# Phase 5 · Receivables and reliable reminders implementation plan

> **Implemented and verified locally · 18–19 December 2026** — [Test counts, review findings, measurements and rollback](../../phase5-evidence.md). The user approved P5.0 through P5.7, including monitoring. Branch names below are suggestions. The demo stays local and delivery drills use Mailpit.

**Goal** — Let an operator find past-due debt by currency, explain the amount, settle it and see a refund reopen it. Move automatic mail outside the transaction that protects an invoice.

**Architecture** — Keep the React SPA and Spring modular monolith. Add a tenant-scoped PostgreSQL read model over the current invoice rows. An opt-in worker consumes automatic reminder intents from the same database. A local monitoring profile reads aggregate operational metrics.

**Tech stack** — React, TypeScript, TanStack Query, TanStack Table 8.21.3, Java 21, Spring Boot, PostgreSQL 16, Liquibase, Micrometer, Prometheus, Grafana, Vitest, Testcontainers and Playwright.

**Spec** — [Product decision, fixture, technical references and follow-on options](../../phase5-receivables.md). Read alongside the [Phase 4 regression record](../../phase4-review-2026-12-18.md).

## Global constraints

- **Capacity assumption** — 8 focused hours per week for 10 weeks. A working read-only table by week 2, a complete authenticated workflow by week 6, a separate automatic reminder rollout by week 9 and optional local telemetry in week 10. The first release must stand alone.
- Use the current Phase 4 working tree. The base commit `497ad66` lacks subsequent fixes. Preserve local edits and ignored files. Proposed branch names follow the workspace prefix. Create branches or commits only during authorized execution. No real payment, outbound customer email, public hosting or changes to the isolated recipient edge.
- Derive tenant identity from the authenticated context. Use the current invoice-read permission model for the new read endpoint, including API keys (`J/config/SecurityConfig.java:100–110`, `J/apikey/ApiKeyAuthenticationFilter.java:57–65`). Test owner, admin, member, API key, anonymous and foreign-tenant cases. No new money-writing endpoint.
- Store and compute money as exact decimals. Keep currency groups separate. Use a server UTC calendar date. Preserve the invoice, credit, payment and reversal locks and all existing status transitions. English, German and French ship together.
- Use [AGENTS.md](../../../AGENTS.md) for project commands. `J/` = `backend/src/main/java/com/invoicebuilder/`, `T/` = `backend/src/test/java/com/invoicebuilder/`, `R/` = `backend/src/main/resources/`, `F/` = `frontend/src/`, `E/` = `frontend/e2e/`. Paths with braces denote individual files.
- Each task includes its red test, implementation, green run and review. Backend commands run in `backend/`, pnpm commands in `frontend/`, Docker commands at the repository root. Record command, output counts, failures, skipped cases and the rollback result in `docs/phase5-evidence.md`. Keep the current Phase 4 evidence historical.

## Review focus

1. A VIEWED invoice at 00:01 UTC can be past due before the overnight sweep. Calendar age and the dashboard must agree at the date boundaries.
2. A tenant or currency change during a delayed request must never render the previous result under the new label.
3. A large aggregate can exceed the storage width of one invoice. A date-only value must survive a browser timezone change.
4. A settled invoice can disappear from the last page. Navigation must recover without displaying an empty, invalid selection or performing an action on a different invoice.
5. A paused worker can wake up after a lease expires. Stale completion must fail and an uncertain send must never trigger an automatic duplicate.

## Interface map

| Boundary | Owner and contract |
|---|---|
| Aging read | New `J/receivables/{ReceivablesController,ReceivablesService,ReceivablesQuery,ReceivablesResponse}.java`. `ReceivablesService.list(ReceivablesFilter filter)` returns one snapshot. Keep `ReceivablesFilter` in `J/receivables/ReceivablesFilter.java`. `ReceivablesQuery.summary(UUID tenantId, LocalDate today, UUID customerId)` supplies the same per-currency summary for the dashboard. |
| Web | New `F/api/receivables.ts` exports `getReceivables(filters, signal)`. `F/hooks/useReceivables.ts` owns freshness. `F/features/receivables/` owns URL parsing, table and detail panel. Reuse invoice detail for writes. |
| Reminder state | New `J/invoice/reminder/` package. `OverdueTransition.mark(UUID tenantId, UUID invoiceId, LocalDate today)` commits status and job. `ReminderJobs.claim(UUID tenantId, Instant now)` returns at most one lease. `ReminderWorker.runOnce()` dispatches at most one job per tenant per tick in the initial implementation. |
| Operations | New `J/invoice/reminder/ReminderMetrics.java` and opt-in `docker/compose.observability.yml`. No operational data on public invoice endpoints. |

### GET contract

`GET /api/v1/receivables?currency=EUR&bucket=D31_60&page=0&size=25&sort=OLDEST`. Optional `customerId` is a UUID. Sizes 25 and 50, page 0–10000, sort `OLDEST` or `NEWEST`. Break ties by invoice UUID ascending. Unknown enum, malformed UUID or currency and invalid page bounds return HTTP 400. Anonymous reads return 401. A foreign customer filter behaves like an unknown customer with no rows or totals.

```json
{
  "data": {
    "businessDate": "2026-12-18",
    "currency": "EUR",
    "summaries": [
      {"currency":"EUR","open":"90.00","pastDue":"50.00"},
      {"currency":"USD","open":"70.00","pastDue":"70.00"}
    ],
    "buckets": [
      {"key":"CURRENT","count":1,"amount":"40.00"},
      {"key":"D1_30","count":0,"amount":"0.00"},
      {"key":"D31_60","count":1,"amount":"50.00"},
      {"key":"D61_90","count":0,"amount":"0.00"},
      {"key":"D91_PLUS","count":0,"amount":"0.00"}
    ],
    "page":0,"size":25,"totalElements":1,
    "rows":[
      {"id":"00000000-0000-4000-8000-000000000101","number":"INV-101","customerName":"Acme",
       "dueDate":"2026-11-17","daysPastDue":31,"bucket":"D31_60","currency":"EUR",
       "total":"100.00","amountPaid":"30.00","creditedAmount":"20.00","amountDue":"50.00"}
    ]
  }
}
```

Summaries apply the customer filter across all currencies. Buckets apply customer and active currency. Rows and `totalElements` also apply the selected bucket, default `ALL`. `PAST_DUE` selects all four overdue buckets. When currency is omitted use the valid tenant default if present in results, otherwise the alphabetically first valid open currency, then the default for an empty tenant. Legacy invalid codes remain visible as separate warning totals. Use USD when no default is configured. Honor an explicit valid currency even when empty. Show zero cards in that currency. Dates are ISO calendar dates. This endpoint describes live debt and accepts no historical date selector.

## P5.0 · Calculate a trustworthy queue · 8 h · week 1

**Branch** `codex/receivables-read`. Reuse PostgreSQL and Spring JDBC for bounded projections. Loading JPA graphs would fetch unrelated line items. No new schema needed for this slice.

- [x] **2 h** — Add `T/it/ReceivablesIT.java` with the A–E fixture in the spec, a fixed UTC clock and a second page. Assert `rows[0].amountDue == "50.00"`, `pastDue == "50.00"` for EUR and `"70.00"` for USD, plus empty-access cases. Run `./gradlew test --tests '*ReceivablesIT'`. Expect missing route or projection first.
- [x] **4 h** — Implement the five `J/receivables/` files above. Use the `ApiResponse` envelope. Select tenant invoices of type INVOICE in SENT, VIEWED or OVERDUE with positive `total - coalesce(amount_paid,0) - credited_amount`. Scope both sides of customer joins, return a neutral customer label for an inconsistent foreign key and avoid leaking a foreign name. Bind parameters, map sorting through a closed enum, group across the entire result before paging. For consistent cards and pages use a read-only REPEATABLE_READ transaction with one clock read. Serialize amounts at scale 2 with `toPlainString()`.
- [x] **2 h** — Pin ages −1, 0, 1, 30, 31, 60, 61, 90, 91 and exclude estimates, notes, drafts, cancelled, paid and zero-debt rows. Compare SQL with `Invoice.getAmountDue()` on each eligible fixture. Re-run `./gradlew test --tests '*ReceivablesIT' --tests '*InvoiceSettlementIT'`. Verify no INSERTs or side effects on GET.

**Demo and rollback** — Show EUR and USD in one response, then the empty foreign-customer result. Removing the new read endpoint affects no writes.

## P5.1 · First usable screen · 8 h · week 2

**Branch** `codex/receivables-page`. Start with a native table, existing router and query client. No separate global store.

- [x] **2 h** — Add failing `F/api/receivables.test.ts` cases for a missing balance, numeric JSON, fractional cents, an unexpected currency on a row and an aggregate larger than 13 integer digits. Extend `frontend/scripts/generate-contract.mjs:25–53` for the new GET and its required string fields. Against a rebuilt disposable API run `corepack pnpm contract:generate && corepack pnpm contract:check`. Review `F/types/invoices.generated.ts` without hand edits.
- [x] **3 h** — Implement `F/api/receivables.ts`, `F/hooks/useReceivables.ts` and `F/lib/receivableFormat.ts`. Preserve strict per-invoice validation. Allow wider nonnegative aggregate strings with exactly two fractional digits. Format integer digits with `Intl.NumberFormat.formatToParts(BigInt(whole))`, preserve the two exact decimal digits and localized separator, and retain the currency code for unsupported codes. For a date-only ISO value, have `F/lib/format.ts:23–30` use UTC consistently on the queue and invoice detail. Leave actual timestamps in the user's local zone.
- [x] **3 h** — Wire `F/router.tsx`, `F/components/layout/AppShell.tsx`, `F/features/receivables/ReceivablesPage.tsx` and `F/i18n/locales/{en,de,fr}.json`. Render navigation, summaries, currency switcher, first 25 rows, previous/next and loading, empty and retry states. Link to `/invoices/:id`. Test `F/features/receivables/ReceivablesPage.test.tsx` and `F/lib/receivableFormat.test.ts` with `TZ=America/Los_Angeles corepack pnpm test:run src/api/receivables.test.ts src/lib/receivableFormat.test.ts src/features/receivables`. Expect Dec 18 and $99,999,999,999,999.99 in en-US.

**Demo and rollback** — Open `http://127.0.0.1:15173/receivables` in the interactive E2E stack as a synthetic issuer. Use the registration and draft steps in `E/invoice.spec.ts:17–60` with A–C from the spec, issue date 45 days ago, then send with `skipEmail` and apply A’s credit and cash using the existing settlement scenario. Switch EUR to USD, inspect C and return. Hide the route and navigation to roll back. The read-only recipient demo on port 18082 must reject issuer routes.

## P5.2 · Sort, bookmark and navigate · 8 h · week 3

**Branch** `codex/receivables-table`. Adopt TanStack Table for controlled sorting, pagination and responsive column visibility. Retain the week-two native markup and server order.

- [x] **2 h** — Write `F/features/receivables/filters.test.ts` and `ReceivablesTable.test.tsx`. Change currency, customer, bucket and sort on page 2. Expect page 0 and no previous row under a new heading. Assert Back restores the prior query and that malformed URL state normalizes to defaults.
- [x] **4 h** — Verify React peer compatibility, then pin a compatible `@tanstack/react-table` v8 release in `frontend/package.json` and `frontend/pnpm-lock.yaml`. Implement `filters.ts` and `ReceivablesTable.tsx` in the feature folder. Use Router search params as the sole filter state, `manualPagination`, `manualSorting` and controlled page index. Use `F/components/CustomerCombobox.tsx` and store only the customer ID in the URL. Never put a name, email, bearer token or private note there.
- [x] **2 h** — Wire the page. Add semantic column headers, `aria-sort`, labelled pager controls and a compact 390 px layout. Run `corepack pnpm install --frozen-lockfile && corepack pnpm type-check && corepack pnpm test:run src/features/receivables`. Expect 26 same-date invoices across two pages to yield 26 distinct IDs with stable source data.

**Demo and rollback** — Share a 31–60 day filter, reload and reverse the sort by keyboard. Revert to the native table if the dependency or layout fails. Retain the API.

## P5.3 · Connect the dashboard and invoice workflow · 8 h · week 4

**Branch** `codex/receivables-actions`. Use the shared summary instead of maintaining two definitions of past-due money.

- [x] **3 h** — In `T/dashboard/DashboardServiceTest.java` and `T/it/ReceivablesIT.java` make a SENT invoice due yesterday contribute to USD overdue before the sweep. Change `J/dashboard/DashboardService.java:67–87` to consume the shared summary for open and overdue money. Keep status counts and paid-month series intact. The existing `J/dashboard/dto/DashboardResponse.java:19–25` exposes numeric aggregates. Add computed `outstandingExact` and `overdueExact` decimal string properties alongside the old fields. Assert their JSON types and exact values in `ReceivablesIT`. Run `./gradlew test --tests '*DashboardServiceTest' --tests '*ReceivablesIT'`.
- [x] **3 h** — Add `F/features/receivables/InvoicePanel.tsx` and its component test. Reuse `useInvoice` and `useReminders` when a row is opened. Key by invoice ID and unmount on account/filter change. Keep history failure distinct from an empty history. If fresh detail contradicts the row, invalidate the queue. Delegate payment, credit, refund and manual resend to existing detail. Provide a keyboard return to the triggering row.
- [x] **2 h** — Read the exact fields in `F/api/dashboard.ts` and render them with the shared aggregate formatter. Compare the large fixture across both screens. Link the dashboard tile in `F/features/dashboard/DashboardPage.tsx` to `/receivables?currency=EUR&bucket=PAST_DUE` using the actual currency. Test `DashboardPage.test.tsx`, `ReceivablesPage.test.tsx` and `InvoicePanel.test.tsx` with `corepack pnpm test:run src/features/dashboard src/features/receivables`. Validate all three locales.

**Demo and rollback** — Open a tile before sweep, verify the same amount in the queue and inspect the last reminder. Revert the tile projection and link together if the two totals diverge.


## P5.4 · Freshness, session boundaries and release · 16 h · weeks 5–6

**Branch** `codex/receivables-release`. Existing invoice mutations already invalidate `['invoices']` (`F/hooks/useInvoices.ts:32–41`). Use that contract. Avoid a new socket protocol.

- [x] **3 h** — Write delayed-response and fake-clock tests in `F/hooks/useReceivables.test.tsx`. Use `['invoices','receivables',normalizedFilters]`, pass the AbortSignal and omit previous-page data across filter changes. Explicitly refetch on return, focus, UTC midnight and Refresh. Recalculate the midnight timer after wake. Clear the selection on removal and move to the last valid page once when the count shrinks. Check same-session late responses, A→B switching and logout with `corepack pnpm test:run src/hooks/useReceivables.test.tsx src/SessionBoundary.test.tsx`.
- [x] **3 h** — Extract reusable synthetic login and invoice helpers from `E/invoice.spec.ts:17–80` to `E/fixtures.ts`. Add `E/receivables.spec.ts`. Run the fixture's €90 → €40 → €70 workflow and USD control through real HTTP requests and the UI. Confirm no A data under B with the Phase 4 DOM observer pattern. Run `corepack pnpm e2e -g receivables`.
- [x] **2 h** — Add desktop and 390 px keyboard tests with axe. Assert filter restoration, focus after closing a panel, correct day in Los Angeles, no horizontal overflow, and no critical or serious automated violations. Exercise request failure and retry. Repeat `corepack pnpm e2e -g receivables`.
- [x] **4 h** — Week 6. Add `T/it/ReceivablesScaleIT.java` with synthetic 10,000-row data and a constant query-count assertion for page sizes 25 and 50. Compare `EXPLAIN (ANALYZE, BUFFERS)` for the first page and a selective filter against `R/db/changelog/0004-invoice.yaml:139–158`. Record 30 warm request samples after five warm-ups and the machine details. Target local p95 ≤ 500 ms. No index change without measured evidence. Run the full release gate below.
- [x] **4 h reserve** — Repair proven failures or repeat the release walkthrough from a clean disposable database. Capture the query plan, three locale checks, traces of interrupted responses and a short local demo recipe in `docs/phase5-evidence.md`. If unused, finish early.

**Week-six cut line** — Ship the authenticated read workflow independently. Require correct money, tenant isolation and functional tests before scheduling the worker. If the timing target is missed, record the observation, profile the query and spend the reserve before moving on. The week-six demo takes under a minute with the prepared fixture. Open EUR, select A, record €50, return, reverse €30 and show the reopened row and unchanged USD.

## P5.5 · Durable automatic reminder intents · 8 h · week 7

**Branch** `codex/reminder-outbox`. Scope is the scheduled AUTO_OVERDUE transition. Initial send, manual resend, Stripe and outbound webhooks stay on their current paths. The existing webhook listener starts after commit (`J/webhook/WebhookService.java:91–99`). Automatic mail requires the intent and transition in the same commit.

- [x] **2 h** — Add `T/it/ReminderOutboxIT.java`. Run `./gradlew test --tests '*ReminderOutboxIT'`. Require one unique job for concurrent sweeps, no job on rollback, no mail during the producer transaction, and no job on zero debt or prior settlement. Force one invoice to fail and confirm its neighbor commits.
- [x] **2 h** — Recheck `R/db/changelog/db.changelog-master.yaml:48–49`. If 0023 remains last, append `0024-reminder-outbox.yaml`. Add `reminder_job` with UUID id, tenant and invoice references, due date, kind, state, attempt count, next attempt, lease token, lease expiry, safe reason code, created and updated timestamps. Unique `(tenant_id,invoice_id,due_date,kind)`. Index `(tenant_id,state,next_attempt_at,id)` and expired leases. Enumerate tenant IDs with due jobs independently of invoice candidates so retries still run after all candidates transition to OVERDUE. Pass the tenant into every claim, eligibility read and conditional update. Store no PDF, token, recipient or rendered text. Add `J/invoice/reminder/{ReminderJob,ReminderJobs}.java`. Test both empty and previously migrated databases.
- [x] **3 h** — Add `J/invoice/reminder/OverdueTransition.java`. Keep `J/invoice/OverdueSweeper.java` as a nontransactional coordinator in outbox mode. Use a separate Spring bean for one transaction per candidate, lock by invoice and tenant, and recheck document, state, date and positive balance. Commit status, notification event and job together. Preserve existing eligibility, including the distinction between initial email suppression and the later sweep. No historical backfill or extra reminder on refund reopening. Use `app.reminders.mode=legacy|off|outbox` in `R/application.yml`. Default to legacy, set off in `docker/compose.demo.yml` and `docker/compose.e2e.yml`, and keep outbox mode disabled outside isolated tests until dispatch is ready.
- [x] **1 h** — Extend `T/invoice/{OverdueSweeperTest,InvoiceServiceOverdueTest}.java`. Run `./gradlew test --tests '*Overdue*Test' --tests '*ReminderOutboxIT' --tests '*InvoiceDeliveryIT'`. Demonstrate that disabling both producers leaves reminders untouched. Roll back via off mode. Keep the additive schema.

## P5.6 · Safe dispatch and failure recovery · 16 h · weeks 8–9

**Branch** `codex/reminder-worker`. Use Spring scheduling and short PostgreSQL transactions. Each claim is a tenant-scoped row lock using `FOR UPDATE SKIP LOCKED`, ordered by next attempt then UUID. No broker, live provider or bulk resend UI.

| Transition | Guard and result |
|---|---|
| PENDING → CLAIMED | A due row receives a fresh UUID lease for 60 s. Commit before doing work. A crashed claim can be reclaimed with a new token. |
| CLAIMED → SUPPRESSED | Re-read the invoice under tenant lock, then verify the job token. Suppress missing or deleted customer, missing address or public token, changed due date, wrong document, settled or cancelled invoice. Use the current scoped recipient. |
| CLAIMED → PENDING or FAILED | Only a confirmed transient preparation failure is retryable. Persist a bounded reason, wait 1 minute, then 5 minutes. After three failed preparations, stop. Count abandoned claims toward the cap. |
| CLAIMED → SENDING | Verify owner, expiry, positive balance and overdue status. Persist SENDING with a fresh 120 s deadline. Commit. Only that successful transition authorizes one transport call. |
| SENDING → ACCEPTED | On transport success, conditionally finalize using state, lease token and deadline and append exactly one `invoice_reminder` history record in the same transaction. |
| SENDING → UNKNOWN | A transport exception, expired send or crash after possible acceptance requires investigation. Do not requeue automatically. A stale completion updates zero rows and appends no history. |

- [x] **4 h** — Week 8. Add `T/it/ReminderWorkerIT.java` and implement claim/recovery in `ReminderJobs.java`. Use two real Postgres workers, a controllable clock and a barrier. Require distinct claims for independent jobs, exactly one active lease per job, zero acceptance by a stale owner, no tenant crossover and bounded recovery when a worker repeatedly dies.
- [x] **4 h** — Implement `J/invoice/reminder/{ReminderDispatch,ReminderWorker}.java`. Put transactional preparation and completion on separate proxied services from the unannotated network call. When locking both rows acquire invoice before job. Claim-only transactions never wait on an invoice. Handle each tenant independently. Verify with `./gradlew test --tests '*ReminderWorkerIT' --tests '*ReminderOutboxIT'`. Pause the mocked transport and require a concurrent payment to commit before releasing the mock.
- [x] **3 h** — Week 9. Add localized subject and body in `R/messages{,_de,_fr}.properties`. Build a trusted public link from `app.public-base-url` and the scoped public token. Reuse `J/email/EmailService.java:50–74,113–135,141–162` with no attachment for this mode. Bound network timeouts below the sending deadline. Remove recipient addresses and raw provider bodies from the relevant log and exception paths. Cover success, rejection, timeout, pre-dispatch settlement, deleted customer and changed address in `T/invoice/reminder/ReminderDispatchTest.java`.
- [x] **3 h** — Add `docker/compose.reminders.yml` for an isolated Mailpit drill, `docker/reminders/check.py` and `docs/reminder-operations.md`. Use an explicit test-only sweep schedule override, mode `outbox` and a synthetic uniquely addressed invoice created via the API. Use `app.reminders.worker-enabled` to independently pause claims while keeping the producer active. Start the drill on a fresh E2E project, keep the ordinary public edge unchanged, and expose no admin trigger. Run `docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml up --build -d --wait` then `python3 docker/reminders/check.py`. Require one matching mail across two sweeps, one history entry, no attachment and the current link. Check that PAID before preparation suppresses mail deterministically in the IT.
- [x] **2 h** — Run `./gradlew test --tests '*Reminder*' --tests '*Overdue*Test' --tests '*InvoiceDeliveryIT' --tests '*InvoiceSettlementIT'` and the full gate. Document tenant-scoped read-only inspection of FAILED/UNKNOWN and the decision procedure for uncertain sends. A user can still initiate an independent manual resend. State this limit explicitly.

**Demo and rollback** — Show the queued job while the worker is stopped, then start it and inspect one Mailpit message. In the failure drill a payment completes while mail stalls. Pause the producer and worker, wait for active leases, classify uncertain attempts and inspect pending jobs before reverting to legacy. Never mix producer modes or replay unknown jobs en masse.

## P5.7 · Observe the backlog · 8 h · week 10, optional

**Branch** `codex/reminder-observability`. Extend existing Actuator with the Boot-managed Prometheus registry. This is the first scope to cut if recovery work overruns.

- [x] **3 h** — Add `T/invoice/reminder/ReminderMetricsTest.java` and `J/invoice/reminder/ReminderMetrics.java`. Test backlog by bounded state, oldest due pending age in seconds, dispatch duration and attempts by outcome. Restart the worker and verify gauges recover from PostgreSQL. Never tag tenant, customer, invoice, job, address or public token. Add the managed registry to `backend/gradle/libs.versions.toml` and `backend/build.gradle`.
- [x] **3 h** — Add `R/application-observability.yml`, review `J/config/SecurityConfig.java:35–47,100–110`, and provision `docker/compose.observability.yml`, `docker/observability/prometheus.yml` and `docker/observability/grafana/`. Use a [separate private management port](https://docs.spring.io/spring-boot/3.4/reference/actuator/monitoring.html) with a dedicated scrape identity. Preserve application health probes in `docker/Dockerfile.backend:31`. Bind Grafana only to loopback. Pin verified images and keep credentials outside Git. Normal app and API-key users cannot read the scrape endpoint.
- [x] **2 h** — Add `T/it/ReminderMetricsIT.java`. Run `./gradlew test --tests '*ReminderMetrics*'` and add `-f docker/compose.observability.yml` to the reminder drill. Pause delivery, observe backlog age rise across two scrapes, resume, then verify depth returns to zero and UNKNOWN stays visible. Disable the overlay and repeat ordinary health and browser tests. Record screenshots and label inspection.

**Rollback** — Remove the observability overlay. Reminder dispatch must have no dependency on telemetry availability. When time is short, retain the SQL inspection runbook from P5.6.


## Release gate and schedule

Use Docker and the repository toolchain. Run the baseline first and repeat at weeks 6, 9 and 10 if the last milestone ships. Run the reminder drill separately from ordinary E2E. Confirm the project is disposable and its ports are free before starting. Only tear down the project created for this run.

```sh
(cd backend && ./gradlew check && python3 scripts/check-integration-results.py)
(cd frontend && corepack pnpm install --frozen-lockfile && corepack pnpm lint && corepack pnpm type-check && corepack pnpm test:run && corepack pnpm build)
docker compose -f docker/compose.e2e.yml up --build -d --wait
(cd frontend && corepack pnpm exec playwright install --only-shell chromium && corepack pnpm contract:check && corepack pnpm e2e)
docker compose -f docker/compose.e2e.yml down -v
./docker/demo/local.sh start
./docker/demo/local.sh check
git diff --check
```

Expect successful commands, zero missing or skipped IT suites, no unreviewed contract drift, six original browser scenarios plus the new ones, and the existing €80 recipient demo with no collection or issuer access. Record demo state before starting it and restore a previously stopped stack after checking it. The previous [baseline](../../phase4-review-2026-12-18.md#final-verification) is historical. The [recorded results](../../phase5-evidence.md) cover the local environment. No public deployment was attempted.

```mermaid
flowchart LR
  A["P5.0 · API"] --> B["P5.1 · First screen"]
  B --> C["P5.2 · Controlled table"]
  C --> D["P5.3 · Dashboard and actions"]
  D --> E["P5.4 · Week-six release"]
  E --> F["P5.5 · Durable intents"]
  F --> G["P5.6 · Delivery and recovery"]
  G -. Optional .-> H["P5.7 · Operations"]
```

| Week | Milestone | Hours | Cumulative | Evidence at the end of the week |
|---:|---|---:|---:|---|
| 1 | P5.0 | 8 | 8 | Authenticated fixture and exact aging query |
| 2 | P5.1 | 8 | 16 | Clickable issuer screen and generated contract |
| 3 | P5.2 | 8 | 24 | Shareable filters, stable order and paging |
| 4 | P5.3 | 8 | 32 | Dashboard and details agree |
| 5 | P5.4 | 8 | 40 | Settlement, refund and identity-switch browser tests |
| 6 | P5.4 | 8 | 48 | **First independent release**, including 4 h contingency |
| 7 | P5.5 | 8 | 56 | Atomic intent, worker disabled |
| 8 | P5.6 | 8 | 64 | Concurrent claims and stale-worker tests |
| 9 | P5.6 | 8 | 72 | Mailpit drill, failure recovery and operator runbook |
| 10 | P5.7 | 8 | 80 | Optional monitoring or recovery buffer |

**Cost and cuts** — Local services on existing hardware add $0/month in paid hosting and APIs. Image versions, hardware capacity and any hosted costs require fresh verification before use. No provisioning is included. Beyond the week-six reserve, move P5.7 first. If delivery cannot be verified in the remaining time, keep the new mode disabled and release the week-six feature alone. No cut may remove money, isolation, rollback or duplicate-send tests.

### Decisions to record during implementation

| ADR title | Decision to verify |
|---|---|
| Calendar aging | Derive debt age from a single UTC date and use workflow status for lifecycle reporting. |
| Exact aggregate formatting | Keep per-invoice precision strict and preserve arbitrarily wider aggregate strings through presentation. |
| URL-owned table state | One canonical URL drives table state and the session-scoped query key. |
| Automatic reminder transaction | Persist the intent with the status transition and avoid external I/O under an invoice lock. |
| Ambiguous email acceptance | Stop automatic retries after a possible handoff and expose an investigation path. |
| Operational telemetry | Keep bounded metrics on a private endpoint with an optional local viewer. |

# Phase 5 · Local verification and operating decisions

**18–19 December 2026 · Asia/Ho_Chi_Minh** · [Scope and fixture](phase5-receivables.md) · [Plan](superpowers/plans/2026-12-18-phase5-roadmap.md) · [Reminder operations](reminder-operations.md) · [Monitoring](observability.md)

The signed-in app now lists open invoices by customer, currency and age. A receipt reduces outstanding debt. A credit reduces the amount owed without adding cash. A refund can reopen the same aging bucket. The new reminder producer and worker require explicit activation. The separate [recipient demo](http://127.0.0.1:18082/i/example-eur-100) still shows a single example with €80 due.

All runs used the Phase 4 working tree over `497ad66`, synthetic data and loopback ports. No production data, DNS, public endpoint, paid service, live payment or external delivery was used. The week and branch labels in the plan are estimates and suggested names. The work stayed in the existing checkout.

[Desktop · English](images/receivables-desktop.png) · [Mobile · French](images/receivables-mobile.png) · [Worker paused](images/reminders-paused.png) · [Worker resumed](images/reminders-resumed.png)

## Try it locally

1. Keep the restricted demo separate. Start the ordinary disposable project below only if `invoice-e2e` is absent and ports 15173, 18080 and 18026 are free.
2. Use [Register](http://127.0.0.1:15173/register) with a synthetic account and EUR default. Add a fictional customer. Create a €100 invoice due 31 days ago and choose to skip the initial email. Issue a €20 credit note and record €30 cash. Send a €40 invoice due today and a $70 invoice due yesterday, also skipping mail.
3. Open [EUR overdue](http://127.0.0.1:15173/receivables?currency=EUR&bucket=PAST_DUE). The cards show €90 open, €50 past due and €40 current. Select 31–60 and use **Details** to see the breakdown. Use the invoice number to record €50. Go back, reopen the invoice and refund €30 against the new receipt. Open EUR debt moves from €90 to €40 to €70. USD stays at $70.
4. For an automated run, use the [browser tests](../frontend/e2e/receivables.spec.ts). Each test registers its own account. Keep the two [Mailpit](reminder-operations.md) and [monitoring](observability.md) drills separate from this stack. Each starts with a fresh temporary database.

```sh
docker compose -f docker/compose.e2e.yml up --build -d --wait
(cd frontend && corepack pnpm contract:check && corepack pnpm e2e -g receivables)
# Only on the disposable project created above, after the walkthrough
docker compose -f docker/compose.e2e.yml down -v
```

## Review by milestone

### P5.0 · Aging and authorization

Five initial HTTP cases failed before the route existed. The first focused `ReceivablesIT` and `InvoiceSettlementIT` run then passed 11 cases. [HTTP tests](../backend/src/test/java/com/invoicebuilder/it/ReceivablesIT.java) cover A–E, the tenant boundary, mismatched customer ownership, roles and API keys, same-date pagination, all five aging bands and excluded documents. The SQL balance matches the invoice domain calculation. GET performs projections only.

Review exposed HTTP 200 for a blank customer ID. Spring also padded short UUID groups. The controller now rejects blank, repeated and noncanonical filters instead of widening a query. Invalid customer associations never return the foreign name. The tenant comes from authentication.

### P5.1 · Exact amounts and dates

The old contract check reported a missing GET. The generated [types](../frontend/src/types/invoices.generated.ts) came from the rebuilt API. The initial frontend run failed 18 cases and passed one. The focused rerun passed 19. A large aggregate lost a cent through floating point and a date appeared one day early in Los Angeles. [Formatting](../frontend/src/lib/receivableFormat.ts) now uses integer digits and exact two-digit fractions. Invoice amounts still enforce 13 integer digits. Only aggregate strings can exceed this width.

An adversarial database fixture showed that one historical `1?!` currency could block valid EUR invoices. The old code stays visible with separate open and past-due amounts in a warning. It cannot become a filter or a dashboard link. No legacy record was rewritten or converted. New inputs still require three ASCII letters.

### P5.2 · Table and navigation

Six navigation checks and one mobile case failed during implementation. The focused rerun passed 31 cases in six files. TanStack Table and table-core are pinned to 8.21.3. The URL drives server pagination and sorting. A UUID breaks due-date ties. The 26-row fixture exercises both pages. Filter changes reset page and selection. An invalid last page is corrected after settlement.

Review reproduced a lost USD bookmark after login. The login redirect previously used the pathname alone. An E2E test now enters through a signed-out USD, 1–30, newest-first link and verifies the restored URL and balance. Accessibility checks found a mismatch between visible bucket counts and accessible labels. Counts are now separate descriptions.

### P5.3 · Dashboard and invoice actions

A pre-sweep SENT invoice was omitted from overdue money. The exact-field assertion also failed on `99999999999999.99`. The shared [projection](../backend/src/main/java/com/invoicebuilder/receivables/ReceivablesQuery.java) now ages both views by UTC date. Status counts retain lifecycle semantics. Dashboard clients still receive the original numeric fields alongside the two exact strings. The first combined backend run passed 16 cases. The frontend run went from 11 failures to 29 passes.

Fresh detail can invalidate a stale row. A failed history request offers its own retry. The panel preserves keyboard focus and reflects partial payment while open. After navigating back to an invoice, payment and reversal actions wait for fresh ledger data.

### P5.4 · Concurrent reads and session isolation

A controlled [PostgreSQL test](../backend/src/test/java/com/invoicebuilder/it/ReceivablesScaleIT.java) commits payment from another connection between the totals and the page. At READ COMMITTED it returned a positive total with zero rows. At REPEATABLE READ both queries saw the original €100 and the next request saw no debt. No write lock is needed for the queue.

The browser held A's refresh response after the server answered, signed out, signed in as B, opened B's empty list and released A's response. The test awaits completion and watches DOM mutations for A's customer. No A row appeared. Other tests cover aborted reads, a late 401, two tabs, a delayed response across midnight, focus after sleep and retry after HTTP 503. Tracing stayed off because traces can contain credentials.

The 30-second cache could retain stale detail, receipts or reminder history. A same-day focus could also join a request issued before a payment. Five focused regressions now cover these cases and UTC refresh of the dashboard. A subsequent production-build browser test exposed another gap. A 50 ms suppression window dropped a second focus after a committed receipt. A deterministic test observed two GETs instead of three. Only synchronous wake events are coalesced now.

### P5.5 · Atomic reminder intents

Three outbox tests initially failed against the old producer. The first milestone run passed 15 cases. [Migration 0024](../backend/src/main/resources/db/changelog/0024-reminder-outbox.yaml) ran on a fresh database and a populated 0023 fixture. It adds a composite tenant and invoice reference, plus a unique intent per tenant, invoice, due date and kind. It does not backfill existing overdue invoices.

Two concurrent sweeps created one job. A forced status rollback left no orphan job and another eligible invoice still progressed. A skipped initial email can still produce an automatic reminder. A refund that directly reopens an overdue invoice does not generate a second intent. Blank reminder mode failed the binding regression and now prevents startup. An absent setting keeps `legacy`. The demo and ordinary browser stack set `off`.

### P5.6 · Handoff and recovery

The first worker tests exposed an ambiguous SQL timestamp. Review then reproduced stale completion after waiting on the job lock and an old recipient read during a concurrent customer deletion. Finalization checks the clock after locking. Preparation locks the active, scoped customer until commit. The mail transport runs after the transaction ends. A payment committed during a blocked send.

The [worker tests](../backend/src/test/java/com/invoicebuilder/it/ReminderWorkerIT.java) exercise competing workers, stale leases, retries after one and five minutes, the three-attempt cap, suppression, history rollback and isolation between tenants. An interrupt-resistant test transport blocked its neighbor before the total timeout was added. The worker now waits at most 60 seconds within a 120-second sending lease. Four occupied slots pause new claims while recovery continues.

The Mailpit drill found exactly one link-only email and one history entry after two extra sweeps. The public link returned the live €25 fixture. No static amount or attachment was present. The acceptance record proves transport acceptance only. A provider can still accept a timed-out send. `UNKNOWN` never retries automatically. Manual resend is separate and requires operator judgment. See the [investigation and rollback procedure](reminder-operations.md#inspect-one-authorized-tenant).

Nginx previously logged a synthetic link marker once. After replacing the access format, the same request logged zero occurrences. The SPA sends a no-referrer policy. Dev JDBC bind tracing is off. A regression checks public exception logs for link and address markers. The first integrated backend run exposed a clock spy race between `instant()` and `getZone()`. An isolated, thread-safe test clock replaced the spy in both reminder suites.

### P5.7 · Operational visibility

The focused tests passed four metrics cases and two real HTTP integration cases. Prometheus and Grafana use pinned image digests. Compose 2.19.1 initially attached Grafana only to the internal network, leaving port 13000 unavailable. Explicit endpoints fixed both network attachments. The private endpoint uses a separate identity. Tenant, invoice, customer, job, address and link values are absent from metric labels.

In the integrated [outage drill](../docker/observability/check.py), 28 bounded series were present. Pending age rose from 2.3 to 7.2 seconds. Stopping Mailpit produced one UNKNOWN with no accepted history. After restart, the next pending job aged from 2.2 to 7.2 seconds. Resuming claims yielded one ACCEPTED, one retained UNKNOWN and zero pending age. PostgreSQL contained one history row. The overlay and its temporary credentials were removed before ordinary E2E verification.

## Performance and query plan

The machine was an Apple M1 Pro with 32 GiB RAM on macOS 15.5. Docker reported 10 CPUs. The production-profile container used Java 21 with PostgreSQL 16. Scripts used pnpm 10.18.2 and Node 24.23.0. The browser was Chromium 161.0.8219.4.

Run `python3 docker/receivables/benchmark.py` only on the ordinary disposable stack. It requires reminder mode `off`, creates a new tenant with 10,000 synthetic invoices and checks 25 returned rows and €500,000.00 outstanding on every read. Five warm-ups precede 30 serial authenticated HTTP requests on loopback. Timing includes reading and decoding JSON. The nearest-rank p95 is the 29th sorted value.

| Local sample | Median | p95 | Maximum |
|---|---:|---:|---:|
| Week-six workflow | 20.1 ms | 29.8 ms | 31.2 ms |
| Integrated repeat | 16.0 ms | 23.7 ms | 24.0 ms |

The integrated sample in milliseconds, in request order, was

```text
12.1  14.7  12.3  12.6  16.1  22.6  23.7  12.4  23.3  16.2
13.3  24.0  12.7  12.7  14.3  22.4  23.0  23.3  15.9  22.6
16.4  12.6  22.2  16.0  14.9  14.6  22.5  22.4  22.3  14.7
```

The first scale setup attempted to insert invoices before the JPA customer flush. Flushing the fixture corrected the foreign-key error. The [scale suite](../backend/src/test/java/com/invoicebuilder/it/ReceivablesScaleIT.java) records `EXPLAIN (ANALYZE, BUFFERS)` in its Gradle XML. With explicit EUR, sizes 25 and 50 both executed two projection queries for the full tenant and the selective customer. Omitting currency can also read the tenant preference. The final suite recorded these plans at size 25.

| Scope | Summary | First page |
|---|---|---|
| 10,000 entries | Invoice tenant and doc-type index, quicksort, 8.719 ms | Tenant index and customer join, top-N heapsort, 12.583 ms |
| 20 entries for one customer | Tenant and customer indexes, quicksort, 1.476 ms | Filtered join, quicksort, 3.594 ms |

Both measurements were below the 500 ms local target. No additional aging index was justified. The fixture does not establish production throughput, cold database latency or contention at higher concurrency.

## Reproduction and release checks

- The Phase 4 baseline used existing backend build results. XML verified 38 integration tests in 11 suites. Vitest passed 101 and Chromium passed six.
- At the receivables cut, an isolated backend snapshot passed 257 tests including 46 integration cases. The frontend passed 155 and Chromium passed nine against a disposable API. The integrated release adds bookmark recovery and live ledger re-entry.
- P5.6 focused checks included `ReminderWorkerIT`, `ReminderOutboxIT`, `ReminderMigrationIT`, delivery, settlement and email tests. With P5.7, receivables and Stripe refund tests included, the final focused backend run passed 85, zero skipped. The final wake and panel run passed 17, followed by three successful browser repeats of the rapid refocus case.
- The app used the existing dependency cache with the Gradle wrapper in offline mode. The repository-local Playwright browser cache was reused. The frozen install, lint, TypeScript, production build and contract checks are part of the ordinary release verification.

```sh
(cd backend && ./gradlew --offline test --tests '*Reminder*' --tests '*Overdue*Test' \
  --tests '*InvoiceDeliveryIT' --tests '*InvoiceSettlementIT' --tests '*EmailServiceTest' \
  --tests '*Receivables*' --tests '*StripeRefundIT')
(cd backend && ./gradlew --offline check && python3 scripts/check-integration-results.py)
(cd frontend && corepack pnpm install --frozen-lockfile && corepack pnpm lint && \
  corepack pnpm type-check && corepack pnpm test:run && corepack pnpm build)
# With the ordinary disposable project running
(cd frontend && corepack pnpm exec playwright install --only-shell chromium && \
  corepack pnpm contract:check && corepack pnpm e2e)
./docker/demo/local.sh start
./docker/demo/local.sh check
git diff --check
```

For focused frontend reproduction, run `TZ=America/Los_Angeles corepack pnpm test:run src/features/receivables src/features/dashboard src/hooks/useReceivables.test.tsx src/api/receivables.test.ts src/lib/receivableFormat.test.ts src/SessionBoundary.test.tsx` from `frontend/`. The page and dialog were checked with keyboard and axe. English, German and French showed identical amounts with localized separators at 1360 and 390 px. The browser confirmed the UTC due date in Los Angeles. Screen-reader sessions and other browser engines remain untested.

## Final results

| Gate | Verified outcome |
|---|---|
| Java 21 and Gradle | 306 passed across 56 suites. The XML guard verified all 76 integration tests in 17 suites. Zero failures, errors, missing IT reports or skips. |
| Frontend | Frozen install, ESLint, type-check and production build passed. Vitest passed 163 tests in 27 files. Existing React Router future-flag notices remain. |
| Browser and contract | The generated contract matched. Chromium passed 11 of 11 on a fresh ordinary stack, six prior cases and five receivables cases. Five cold contexts reached the recipient balance in a median 380 ms. |
| GET side effects | Global PostgreSQL statistics changed after fixture seeding, so that sample could not isolate the requests. Temporary statement triggers on all 22 public tables of the disposable database then recorded zero inserts, updates or deletes during four authenticated GETs covering EUR, USD, overdue and customer filters. The temporary schema and triggers were removed. |
| Monitoring rollback | Both liveness and readiness gave HTTP 200. Anonymous metrics and Prometheus requests gave 401 on the ordinary API. The application and demo both reported reminder mode `off`. |
| Demo | The original local demo was running. Its rebuilt stack passed the HTTPS, assets, route-denial and €80 probes. Chromium verified one unauthenticated invoice GET, no buttons, no page errors and no horizontal overflow on English desktop and on English, German and French mobile. The issuer route, queue API and monitoring endpoints returned 404 on the demo. |
| Repository | `git diff --check`, untracked text whitespace and local documentation targets were checked. Existing working-tree files were preserved. No commits, staging, pushes or remote deployment. |

## Rollback boundaries

The queue is read-only. Remove the queue navigation and dashboard links together if an older client is needed. An older backend lacks exact dashboard fields, so deploy a compatible client first. No historical amounts were converted. An actual production downgrade was outside this local exercise.

The new reminder path is opt-in. The legacy producer retains its original synchronous behavior. Never mix producers between instances. Stop work, quiesce transport and inspect pending and uncertain jobs before changing modes. Keep the additive table for investigation. The [operator guide](reminder-operations.md#roll-back) covers manual review. The [monitoring overlay](observability.md#remove-the-overlay) can be removed independently.

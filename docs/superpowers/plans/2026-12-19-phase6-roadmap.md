# Phase 6 · Cash activity and bank transfer review implementation plan

> **Direction A · P6.0–P6.8 implemented and verified locally on 19 December 2026** · The issuer walkthrough and the recipient demo stay on loopback. See the [implementation and test record](../../phase6-evidence.md) for actual milestones, parallel work, fixes and known limits. The week and hour labels below are the original estimates.

**Goal** — Explain receipts and reversals for a selected period, then compare a local statement against recorded bank transfers without changing the books.

**Architecture** — Add one bounded tenant-scoped read model to the Spring application. The authenticated React view loads that snapshot and sends a minimal projection to a disposable browser worker. The worker owns statement parsing, candidate indexes and result pagination.

**Tech stack** — Java 21, Spring JDBC, PostgreSQL 16, React 19, TypeScript, TanStack Query and Table, Zod, Vitest, Testcontainers and Playwright. The local review uses a dedicated module worker, the browser build of `csv-parse` 7.0.3 and dev-only `fast-check` 4.11.1.

**Spec** — Read [scope, trade-offs, API, rules and acceptance fixture](../../phase6-cash-reconciliation.md) first. The [Phase 5 results](../../phase5-evidence.md#final-results) are the historical comparison. See [performance measurements](../../phase6-measurements.md) for the local evaluation of the targets below.

## Global constraints

- 8 focused hours per week × 10 weeks = 80 hours. First complete release at 48 hours. The last 8 hours protect release quality. US$0/month additional paid services.
- Use the working tree over `497ad66`, including untracked work. Follow [AGENTS.md](../../../AGENTS.md). Only branch or commit when requested. Suggested branches use `codex/`. Keep changes per milestone separable and use conventional commits when authorized.
- The issuer walkthrough uses the disposable loopback stack and synthetic files. The existing recipient demo continues to expose only its example. No external email, bank access, Stripe requests, deployment, remote analytics or real statements.
- Reuse current report access. Scope reads and joins by authenticated tenant. No file endpoint, new permissions, accounting writes, match persistence, payment commands, automated reminders or changes to existing exports. No schema migration planned. The current master ends at `0024` (L/db.changelog-master.yaml:50–51).
- All monetary server math uses `BigDecimal`. Keep two-place strings on the wire and exact strings or integer minor units in TypeScript. Keep currencies separate. Dates are calendar dates. Reversal timestamps use UTC boundaries.
- Every milestone includes its own failing test, implementation, focused rerun and adversarial review. Resolve reproduced defects before moving on. Record command, pass/fail/skip counts, observed failure, fix and rollback check in `docs/phase6-evidence.md` during implementation. Product copy and keyboard states ship in en/de/fr together.

## Review focus

1. A January receipt reversed after midnight UTC in February belongs to two different activity periods. Its current reversal warning must never rewrite January's totals. P6.0.
2. Duplicate IDs, equal partial receipts and colliding lines can otherwise claim a payment twice. Classification must be invariant to input order. P6.3.
3. A file picker, delayed HTTP response and queued worker message may span identity changes or a second comparison. Retire the old work immediately. P6.4 and P6.5.
4. An oversized, truncated or malformed input can make a nonunique candidate look unique. Reject the incomplete run before exposing suggestions. P6.0, P6.2 and P6.7.
5. A later reversal, refresh failure or focus change can leave a stale candidate visible. Refresh from a complete new snapshot and fence every result by generation. P6.4 and P6.5.

## File and interface map

Paths below are repository-relative. `J` = `backend/src/main/java/com/invoicebuilder`, `T` = `backend/src/test/java/com/invoicebuilder`, `L` = `backend/src/main/resources/db/changelog`, `F` = `frontend/src`, `R` = `F/features/reports/cashActivity`, `E` = `frontend/e2e`. A suffix `.test.ts(x)` means a sibling test for the named module. Run Gradle commands in `backend/` and pnpm in `frontend/`.

| Unit | Files to create or extend | Contract |
|---|---|---|
| Activity read | New `J/reporting/CashActivityQuery.java`, `CashActivityService.java`, `dto/CashActivityResponse.java`. Extend `J/reporting/ReportController.java` and `J/common/exception/ErrorCode.java`. | `CashActivityService.read(LocalDate from, LocalDate to)` returns `CashActivityResponse`. `CashActivityQuery.events(UUID tenant, LocalDate from, LocalDate to)` returns a bounded list of nested `CashEvent` records. `CashTotals` uses the spec's field names. |
| Report view | New `F/api/cashActivity.ts`, `F/hooks/useCashActivity.ts`, `R/CashActivityPage.tsx`, `R/CashTable.tsx`. Extend `F/features/reports/ReportsPage.tsx`, `F/router.tsx`, `F/i18n/locales/{en,de,fr}.json`, lazy `statement.{en,de,fr}.json` and `frontend/scripts/generate-contract.mjs`. | `getCashActivity(range: Range, signal: AbortSignal): Promise<CashActivity>` parses the generated type with Zod. `Range` has `from` and `to`. `useCashActivity(range)` owns the report query. |
| Worker | New `R/statement/{protocol,parse,match,review,statement.worker}.ts`. | `parseStatement(text, mapping?)` returns validated `BankRow[]` or a typed error. `classify(rows, receipts, range)` returns `ReviewIndex`. `preview` reads headers for explicit mapping. `start` carries `runId`, `File`, `Range`, optional `mapping` and `Receipt[]`. `page` carries `runId`, `requestId`, view, filter and zero-based page. Replies carry matching IDs and typed counts, visible rows or safe error codes. |
| Review UI | New `R/useStatementReview.ts`, `R/StatementReview.tsx`, `R/ReviewTable.tsx`, `R/ReceiptCoverage.tsx` and `R/ColumnMapping.tsx`. | `useStatementReview(range, report)` coordinates `start(file, mapping?)`, `preview`, `requestPage` and `cancel`. Refresh uses the report query subscription. Keep the file outside React Query and global stores. The component receives a discriminated state of idle, loading, ready or error. |
| Evidence | New `T/it/CashActivityIT.java`, `T/it/CashActivityScaleIT.java`, sibling Vitest suites, `E/cashFixture.ts`, `E/cashActivity.spec.ts`, `E/cashActivityScale.spec.ts`, `docs/phase6-measurements.md` and `docs/phase6-evidence.md`. Extend `docker/demo/probe.py` and `README.md`. | Reuse `E/fixtures.ts:17–91`, `T/it/IntegrationTestBase.java` and existing verification scripts. Generate synthetic rows in tests. Keep traces off. |

## P6.0 · Event dates and cash totals · week 1 · 8 h

**Suggested branch** `codex/cash-activity-read`. Deliver the backend slice before file work. Use one event query instead of joining independent CSV pages.

- [x] **1 h** Run the baseline gate below. Confirm the current schema and working tree. Walk through the [synthetic February fixture](../../phase6-cash-reconciliation.md#acceptance-fixture) and record whether full invoice numbers are plausible references. Treat real-world coverage as unknown.
- [x] **2 h** Write `T/it/CashActivityIT.java` against the proposed GET. Run `./gradlew test --tests '*CashActivityIT'` and capture the missing endpoint. Pin January €100 net, February €330 and $40 net across eight events, March −€10, an empty tenant, equal partials and a fully paid invoice. Include a credit note that contributes no cash.
- [x] **2 h** Implement `CashActivityQuery.events` using the spec's tenant-qualified `UNION ALL`, half-open UTC timestamp bounds and correlated reversal flag. Bind parameters. Check 23:59:59.999Z versus midnight and two reversals of one receipt. Return at most 10,001 rows internally.
- [x] **2 h** Implement the DTO, service and controller above. Expose `GET /api/v1/reports/cash-activity` in the existing report envelope. Validate single ISO parameters, 1–31 days, complete associations, exact signed totals, `no-store` and the two 422 errors. Reject oversized results without returning a prefix.
- [x] **1 h** Repeat the IT with `--tests '*ExportServiceTest' --tests '*InvoiceSettlementIT'`. Check anonymous 401, owner/admin/member, API key, foreign tenant collisions, malformed joins and unchanged counts after GET. Capture red and green results.

**Demo and rollback** — Query the two adjacent periods, show a reversal with its parent outside the window and confirm the original CSV endpoint is unchanged. Remove the new read path independently.

## P6.1 · A useful report before importing a file · week 2 · 8 h

**Suggested branch** `codex/cash-activity-view`. Reuse the existing protected SPA and table controls.

- [x] **2 h** Add `F/api/cashActivity.test.ts` and `R/CashActivityPage.test.tsx`. Reject missing fields, numeric money, invalid dates, mismatched scope and more than 10,000 events. Test −0.01, a total above 13 integer digits, a USD/EUR split and a 422 range error. Capture the failing run with `corepack pnpm test:run src/api/cashActivity.test.ts src/features/reports/cashActivity`.
- [x] **2 h** Extend the operation and decimal allowlists in `frontend/scripts/generate-contract.mjs:25–56` for `CashEvent.amount` and `CashTotals.received/reversed/net`. Against the rebuilt API run `corepack pnpm contract:generate && corepack pnpm contract:check`. Review the generated diff. Implement Zod validation in `F/api/cashActivity.ts`. Render a negative sign separately from the exact magnitude via `F/lib/receivableFormat.ts`.
- [x] **3 h** Implement the hook, page and table. Key by `['reports','cash-activity',from,to]` under the session client, pass the signal, use zero stale time and omit previous-range data. Add a protected lazy route at `/reports/cash-activity` and a link from Reports. Provide a UTC month-to-date picker, 25-row table, per-currency summaries, read time, invoice link, empty state and retry in all three locales.
- [x] **1 h** Rerun the focused tests with `TZ=America/Los_Angeles`. Add an authenticated smoke in `E/cashActivity.spec.ts` using dates relative to the current clock. Run `corepack pnpm e2e -g 'cash activity'` on the disposable stack.

**Demo and rollback** — Open Reports, drill into a paid invoice and explain a negative month. Confirm the original tax view and downloads still work. Remove the new route and entry link together if necessary.

## P6.2 · Parse one statement locally · week 3 · 8 h

**Suggested branch** `codex/statement-worker`. Introduce one CSV tokenizer inside a dedicated worker. Package choice and alternatives are in the [technology decisions](../../phase6-cash-reconciliation.md#technology-decisions).

- [x] **2 h** Write `R/statement/parse.test.ts`. Fail on inconsistent headers, broken quotes, invalid UTF-8, oversized input, 10,001 rows, fractional cents, zero, exponents and impossible dates. Accept BOM, CRLF, quoted commas, escaped quotes, custom invoice prefixes and literal IDs with leading zeros. Run `corepack pnpm test:run src/features/reports/cashActivity/statement/parse.test.ts` before implementation.
- [x] **1 h** Check the browser entry, license, type declarations and production build for `csv-parse` against Papa Parse. Pin one verified version in `frontend/package.json` and `frontend/pnpm-lock.yaml`. Default to `csv-parse/browser/esm/sync`. Reject a dependency that requires server polyfills in the main application chunk.
- [x] **3 h** Implement `protocol.ts`, `parse.ts` and `statement.worker.ts`. Guard file size before reading, decode UTF-8 with fatal errors, and bound record size, column width and logical rows during parsing. Read field strings verbatim. Stop on the first invalid record. Reject partial files with a code and row number only. Inject no credentials into the worker.
- [x] **2 h** Rerun the parser tests, frozen install, type-check and production build. Create a test-only Vite entry in `frontend/e2e/worker-harness.html` and exercise it in Chromium outside the production routes. Verify the small CSV and cancellation by terminating the worker while busy. Confirm the emitted production asset again in P6.4. Keep the report usable if worker creation fails.

**Checkpoint** — Nine CSV data records parse, including two copies of T3. The parser never calls the API. If the worker build is incompatible, keep the report and postpone statement support.

## P6.3 · Explain every proposed pair · week 4 · 8 h

**Suggested branch** `codex/transfer-matching`. Keep the matcher pure and independent of the UI. Use generated tests for collisions and ordering.

- [x] **2 h** Write `R/statement/match.test.ts` using the nine-line fixture. Expect two candidates, one ambiguous, two duplicate, one reversal review, two unmatched and one excluded. Add two distinct bank IDs competing for one receipt, duplicate IDs with conflicting values, an unrelated card payment and two equal partial payments. Run `corepack pnpm test:run src/features/reports/cashActivity/statement` and capture failure.
- [x] **3 h** Implement `match.ts` with indexed groups for transaction IDs and exact tuples. Do not consume the first hit. Count all matching lines and receipts before pairing. Keep a bounded explanation for each row and an index for filtered slices. No per-row scan of the entire ledger and no row-by-row HTTP calls.
- [x] **2 h** Pin a compatible dev-only `fast-check`. Add `R/statement/match.property.test.ts` with at least 500 generated cases per property. Check order independence, conservation of input rows, one-use-per-receipt, immunity to a different currency and no candidate after a colliding line is added. Keep a reproducible seed and a minimized failure fixture.
- [x] **1 h** Rerun both suites. Compare the indexed implementation with a simple independent exhaustive matcher on small inputs. Wire the index into the worker's start and page handlers.

**Checkpoint** — Shuffle both sides, preserve identical classifications by logical identity, reject all greedy ties. Disable the comparison action if the invariant suite fails.

## P6.4 · Usable review and cancellation · week 5 · 8 h

**Suggested branch** `codex/statement-review`. Expose suggestions with reasons. No confirmation action or background record creation.

- [x] **2 h** Add `R/useStatementReview.test.tsx` and `R/StatementReview.test.tsx` with a controllable worker. Cover A → B during file selection, run 1 → run 2, a late error, a stale page, cancellation, a same-user token refresh and a later reversal. Verify failures with `corepack pnpm test:run src/features/reports/cashActivity`.
- [x] **2 h** Implement the coordinator in `useStatementReview.ts`. Increment the generation before canceling. Use a fresh report refetch, require scope equality and check session plus generation at each asynchronous boundary. Only send transfer receipts to the worker. Ignore old slices by `requestId`. On refresh start, hide suggestions and retire the worker. On success rematch the in-memory file using the new snapshot directly. Never start a refetch loop. Use `F/hooks/useUtcRefresh.ts` with a stable query key for focus and UTC rollover.
- [x] **2 h** Create `StatementReview.tsx` with a labeled file control, Compare, Cancel, Clear, status counts, reason filters and a 25-row table. Use the Vite module worker constructor. Localize labels, explanations and live announcements. Display source positions, expected facts and a read-only link to the recorded invoice where applicable.
- [x] **2 h** Hook the page into report refresh and session cleanup. On an error, make old suggestions unavailable. Terminate the worker on exit and clear file state, including on back/forward cache page hide. Rerun component and session tests plus `corepack pnpm build`. Open the Docker production build, verify the worker loads and compare the sample in all locales.

**Demo and rollback** — Compare, inspect T2, cancel a larger file, then compare a replacement. A stale worker must not repaint the table. Remove the statement panel to fall back to cash activity.

## P6.5 · First independent release · week 6 · 8 h

**Suggested branch** `codex/reconciliation-release`. Protect this checkpoint before optional work.

- [x] **2 h** Extend `E/cashActivity.spec.ts` and reuse `E/fixtures.ts`. Generate real invoice numbers and relative dates from synthetic API fixtures. Test paid, duplicate, ambiguous and missing receipts. Compare again after another tab records a reversal. Preserve strict accounting fixtures at fixed dates in the backend IT.
- [x] **2 h** Use synthetic file-only markers and a delayed response across sign-out. Observe DOM changes, requests, WebSocket frames, browser storage and console output without recording credentials or traces. Require zero marker leakage and zero ledger mutations during comparison. Test a 10,000-row input, cancellation and worker recreation on the production build.
- [x] **2 h** Run keyboard, focus-return and axe checks at 390 and 1360 px. Verify en/de/fr and Los Angeles dates. Extend `docker/demo/probe.py:63–74` to deny both new paths. Verify the €80 recipient stays anonymous.
- [x] **2 h** Run the release gate below. Record counts, three localized screenshots with synthetic data, known limits and regression fixes. If a release check fails, spend optional hours on it before adding features.

**60-second demo** — Show February's net activity. Compare the sample, explain why a paid invoice matches, why T2 has two choices and why T4 needs review. Cancel and sign out. The second user starts with no file, counts or errors. This is the first cut line at 48 hours.

## P6.6 · Find recorded transfers missing from the statement · week 7 · 8 h

**Suggested branch** `codex/receipt-coverage`. Included in the approved scope. Reverse the existing index without another database call.

- [x] **2 h** Extend `match.test.ts` and the property suite. Seven eligible receipts must partition into two PAIRED, four REVIEW and one NO_LINE. Include a bank receipt with a competing duplicate line and an unrelated non-bank method.
- [x] **4 h** Extend `ReviewIndex` and `protocol.ts` with the receipt-side view. Implement `R/ReceiptCoverage.tsx` with filters, receipt counts, original amounts by currency and invoice links. Distinguish a missing line from a line that exists but needs review.
- [x] **2 h** Run the matcher and component suites plus `corepack pnpm e2e -g 'cash activity'`. Navigate both directions, change filters and confirm one report fetch for the comparison. Verify every payment ID appears once in coverage.

**Demo and rollback** — Find the €60 receipt whose apparent statement counterpart is USD. Remove the receipt-side tab independently.

## P6.7 · Explicit column mapping · week 8 · 8 h

**Suggested branch** `codex/statement-columns`. Included in the approved scope. Handle a second layout without guessing a bank's locale.

- [x] **2 h** Add failing `R/ColumnMapping.test.tsx` and parser cases for reordered headers, missing assignments, reused columns, duplicate headings, a quoted delimiter, ignored extra columns and a replacement file with identical headings.
- [x] **4 h** Extend `protocol.ts` and `parse.ts` with a local header preview, user-selected comma or semicolon delimiter and a one-to-one mapping by column index. Implement `R/ColumnMapping.tsx`. Allow at most 32 columns. Validate the whole file after confirmation. Keep ISO dates and dot decimals. Clear mapping on replacement or exit. No inferred dates, presets, XLSX or saved profiles.
- [x] **2 h** Run `corepack pnpm test:run src/features/reports/cashActivity` and exercise both layouts in Chromium. Match the canonical nine outcomes with no extra network calls for header preview. Reject the same column assigned twice.

**Demo and rollback** — Map a reordered synthetic file by keyboard, compare, clear. Removing mapping leaves the original five-column format working.

## P6.8 · Measure and release · weeks 9–10 · 16 h

**Suggested branch** `codex/reconciliation-verification`. Keep the measurements reproducible and the release local.

- [x] **3 h · week 9** Add `T/it/CashActivityScaleIT.java`. Generate a 10,000-event tenant and a second tenant. Check the exact limit, the 10,001 rejection and one projection statement. Capture `EXPLAIN (ANALYZE, BUFFERS)` for broad and narrow periods. Run `./gradlew test --tests '*CashActivityScaleIT'`. Only propose an index after a measured miss. Recheck the changelog before allocating any new number.
- [x] **3 h · week 9** Add `E/cashActivityScale.spec.ts` and an opt-in measurement script at `frontend/scripts/measure-reconciliation.mjs`. Run `corepack pnpm e2e -g 'cash scale'` for deterministic limits. Use the measurement protocol below to compare identical synthetic data on the main thread and in the worker.
- [x] **2 h · week 9** Review worst-case equal keys, high reversal counts, large quoted records and repeated start/cancel cycles. Fix measured bottlenecks or lower both advertised and enforced limits together. Record the observed limits and repeat the affected gates.
- [x] **4 h · week 10** Repeat the full gate from a clean disposable database. Review tenant isolation, legacy codes, midnight boundaries, cancellation, keyboard behavior and failure after an apparently successful match. Confirm the ordinary issuer and the restricted demo remain isolated.
- [x] **4 h · week 10** Reserve for fixes and retests. Finish `README.md` and `docs/phase6-evidence.md` with a synthetic walkthrough, before/after measurements and limitations. If unused, finish early.

**Rollback** — Remove optional mapping first, then coverage. Retain the report if comparison cannot meet safety checks. No stored statements or schema changes to unwind.

## Measurement protocol

Run the opt-in script with `node scripts/measure-reconciliation.mjs` from `frontend/` against the disposable production build, with synthetic data and the same Chromium revision throughout. On a fresh instance use `--warm-small` to repeat the 24 small report reads before import. See [both release runs](../../phase6-evidence.md#measurements). Report machine, browser, build, row count, byte count and raw timings. Use a deterministic fixture generator and unmeasured setup. Record a cold run separately. For each comparison, collect 30 serial samples after five warm-ups. Use the 29th sorted value for p95.

| Metric | Proposed acceptance |
|---|---|
| Report HTTP, including JSON decode and validation | p95 ≤ 1,000 ms on loopback for 10,000 events. Exactly one complete activity read per comparison start. |
| Compare to first painted result page | p95 ≤ 2,000 ms for 10,000 statement rows and 10,000 events, including snapshot fetch. Mark start at Compare and finish after the first painted page. Report parse, match, transfer and rendering separately. |
| Responsiveness | Schedule Cancel after worker start on a deliberately busy fixture. p95 ≤ 150 ms from the scheduled input to a cleared view. No later result may reappear. Record [main-thread long tasks](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming) where supported, including the cost of passing the ledger to the worker. |
| Benefit and cleanup | Compare identical parser and matcher code in a test-only inline harness. Require identical classifications. Record input delays, worker chunk bytes and live workers after 20 start/cancel cycles. Target zero workers after every clear. |

Keep correctness gates in CI. Hardware-specific timings belong in evidence. A miss warrants profiling before adopting virtualization, a second runtime or a database index. No new production test route.

## Verification and handoff

Run the baseline first and repeat after weeks 6 and 10. Follow the [contributor guide](../../../AGENTS.md#verification). Check `git status --short --branch`, `docker compose -f docker/compose.e2e.yml ps -a` and ports 15173, 18080 and 18026. If another session owns the stack, leave it intact. Run from the repository root.

```sh
(cd backend && ./gradlew check && python3 scripts/check-integration-results.py)
(cd frontend && corepack pnpm install --frozen-lockfile && corepack pnpm lint && \
  corepack pnpm type-check && corepack pnpm test:run && corepack pnpm build)
docker compose -f docker/compose.e2e.yml up --build -d --wait
(cd frontend && corepack pnpm exec playwright install --only-shell chromium && \
  corepack pnpm contract:check && corepack pnpm e2e)
# Only tear down the disposable project created for this run
docker compose -f docker/compose.e2e.yml down -v
./docker/demo/local.sh check
git diff --check
```

Require no missing or skipped integration suites, no unreviewed contract drift, all previous browser scenarios and new cases passing, and no unexpected untracked outputs. For a changed build run `./docker/demo/local.sh start` before the demo check, using only its dedicated synthetic database. Preserve the prior running state. Do not expose the interactive app through the recipient proxy. The accepted result includes the evidence file and known limitations. It does not imply live bank compatibility.

## Dependencies, budget and cuts

```mermaid
flowchart LR
  A["P6.0 · Activity API"] --> B["P6.1 · Report"]
  B --> E["P6.4 · Review"]
  C["P6.2 · Parser"] --> D["P6.3 · Matching"] --> E
  E --> F["P6.5 · Week 6 release"]
  F -. optional .-> G["P6.6 · Receipt coverage"]
  F -. optional .-> H["P6.7 · Mapping"]
  F --> I["P6.8 · Measure and release"]
  G -. if included .-> I
  H -. if included .-> I
```

| Week | Milestone | Hours | Cumulative | Exit |
|---:|---|---:|---:|---|
| 1 | P6.0 | 8 | 8 | Event query handles cross-month reversals |
| 2 | P6.1 | 8 | 16 | Signed-in cash report with three locales |
| 3 | P6.2 | 8 | 24 | Cancellable local parser |
| 4 | P6.3 | 8 | 32 | Deterministic, tested classifications |
| 5 | P6.4 | 8 | 40 | Review, refresh and safe cancellation |
| 6 | P6.5 | 8 | 48 | **Independent local release** |
| 7 | P6.6 | 8 | 56 | Reverse coverage, optional |
| 8 | P6.7 | 8 | 64 | Second layout, optional |
| 9 | P6.8 | 8 | 72 | Measured limits and improvements |
| 10 | P6.8 | 8 | 80 | Full gate, documentation and reserve |

Cut column mapping first, then receipt coverage. Move freed hours directly to the failing milestone, leaving the week-six scope unchanged. If safety checks still fail, ship the report alone. Never cut tenant isolation, exact money, complete-input checks, cancellation or the recipient boundary. No paid API, cloud infrastructure or scheduled job is needed.

## Implementation decisions

| Decision | Rationale to preserve |
|---|---|
| Event date over receipt cohort | Each movement belongs to its own period. Keep the old export intact. |
| Bounded snapshot | A single complete projection makes uniqueness meaningful and avoids mixed pages. |
| Local worker | Source rows stay on the device. Compare measured responsiveness with inline parsing. |
| Reciprocal, exact matching | Only unique pairs earn a suggestion. Reversed receipts and ties require review. |
| Ephemeral review | No posting, retained files or durable links until identity, retention, authorization and concurrency requirements are agreed. |

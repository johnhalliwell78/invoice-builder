# Phase 6 · Cash activity and local statement review

**19 December 2026 · Direction A** · [Scope and exact rules](phase6-cash-reconciliation.md) · [Milestones](superpowers/plans/2026-12-19-phase6-roadmap.md) · [Local timings](phase6-measurements.md)

The issuer can explain net cash by currency and check bank transfers against a synthetic statement. The comparison suggests pairs. It does not post a payment, edit an invoice, save a match or send email. The file stays in a browser tab. The [recipient example](http://127.0.0.1:18082/i/example-eur-100) remains a separate read-only invoice with €80 due.

[Statement rows in English](images/cash-activity-en.png) · [Receipt coverage in German](images/cash-activity-de.png) · [Mobile review in French](images/cash-activity-fr.png)

## Try it locally

Use the disposable issuer project only when `invoice-e2e` and ports 15173, 18080 and 18026 are free. Its PostgreSQL and Redis storage is temporary. The restricted recipient project uses its own database. Only synthetic accounts and files were used for this release.

```sh
docker compose -f docker/compose.e2e.yml ps -a
docker compose -f docker/compose.e2e.yml up --build -d --wait
```

1. [Register a synthetic issuer](http://127.0.0.1:15173/register) with EUR as the default. Create a fictional customer. Issue an invoice for €100 with no tax or discount, skipping the email. Record one €100 bank transfer and note its booking date and the complete generated invoice number.
2. Open [Reports → Cash activity](http://127.0.0.1:15173/reports/cash-activity). The initial period is the UTC month through today. Select a period containing the receipt and apply the dates. A paid invoice remains visible. Use its number to open the invoice.
3. Save the sample below as UTF-8. Replace the example date and invoice number with the ones from step 1. Choose the file, then **Compare**. Expect one candidate, one unmatched line in USD, and one excluded debit. **Receipt coverage** should show one paired transfer. Clear the result and compare again with an additional copy of T1. Both copies become duplicates and the receipt needs review.
4. In another tab record a partial refund of €10 against the receipt. Return to the report or select **Refresh**. With the original three rows, T1 now needs reversal review. If the period includes both movements, EUR received is €100, reversed is €10 and net cash is €90. A refund booked in a later period changes that period's net. The earlier receipt still carries a warning.
5. Use **Clear** or **Cancel** to release the file and terminate the worker. Changing the date, leaving the page, signing out or switching identity also retires the review. The next issuer starts with an empty picker.

```csv
transaction_id,booked_on,reference,amount,currency
T1,2026-12-19,INV-2026-0001,100.00,EUR
T2,2026-12-19,INV-2026-0001,100.00,USD
T3,2026-12-19,DEBIT,-10.00,EUR
```

For a second layout select **Map columns**, choose the semicolon and press **Preview headers**. Assign ID → Transaction ID, Date → Booking date, Invoice → Reference, Amount → Amount and Code → Currency. Leave Memo unused. Compare validates the entire file. Replacing a file clears the mapping even when the headers are identical.

```csv
Code;Amount;Invoice;Date;ID;Memo
EUR;100.00;INV-2026-0001;2026-12-19;T1;"example; only"
```

After testing, tear down only the disposable project started for this walkthrough.

```sh
docker compose -f docker/compose.e2e.yml down -v
```

## What the numbers mean

- `GET /api/v1/reports/cash-activity?from=2026-02-01&to=2026-02-28` returns one complete read with `Cache-Control: no-store`. Existing authenticated report access applies, including same-tenant API keys. The server derives the tenant and qualifies both branches and all associations. No endpoint receives a statement.
- Receipts use their recorded calendar date. Reversals use their own UTC day. Credits change debt and do not enter cash totals. The existing payment CSV still groups reversals with their original receipts. The report measures recorded movements and excludes bank fees, conversions and payout timing.
- The [fixed February fixture](phase6-cash-reconciliation.md#acceptance-fixture) produces €100 net in January, €360 received, €30 reversed and €330 net in February, plus $40 net in USD, then −€10 in March. Its eight February events yield seven bank receipts. Nine lines give two candidates, one ambiguous, two duplicates, one reversal review, two unmatched and one excluded. Coverage gives two paired, four review and one missing line. The browser fixture uses today's dates and a same-day €10 reversal, so screenshots show €350 and $40 net.
- A pair needs an exact full invoice number, date, currency and two-place amount. The line and receipt must each have a single counterpart and the receipt must be unreversed. Repeated transaction IDs anywhere in the file block those lines. Positive duplicates still compete with other lines. Equal partial payments stay ambiguous. A manual payment has no verified bank identifier. The invoice number worked in generated examples. Real-world reference coverage is unknown.

## Limits and recovery

| Condition | Behavior |
|---|---|
| 1–31 inclusive days, at most 10,000 events across all currencies and methods | Invalid dates or repeated bounds return 400. A 10,001st movement gives 422 `ACTIVITY_RANGE_TOO_LARGE`. Shorten the period. A single day above the cap is unsupported. |
| Inconsistent ledger or invalid snapshot | A broken association, unusable currency, unknown method or invalid amount blocks the report. The client checks dates, identifiers, signs and every total with integer cents. A failed refresh removes previous suggestions. |
| 5 MiB, 10,000 rows, 4,096 Unicode code points per logical record | UTF-8 with optional BOM. The header is record 1. Syntax counts toward record width, the terminating newline does not. Standard input has five exact headers. Mapped input accepts 5–32 distinct headers. Errors use a reason and a record number when available. No partial suggestions. |
| IDs, references and money | Up to 128 characters for a transaction ID and 50 for an exact reference. ISO date, uppercase three-letter currency, up to 13 integer digits and exactly two decimals. No zero amounts, exponents, grouping, FX, date tolerance, fuzzy matching or automatic posting. |
| Browser worker unavailable | The report is still usable. Compare and mapping need a module worker. No fallback uploads. A fresh read or tab wake rematches an active comparison. This is a snapshot and has no live bank feed. |

## Verification by milestone

The starting point was a working tree over `497ad66` with 240 existing changed or untracked paths. The pre-change checks used the cached Java build and verified 76 integration tests in 17 suites, 163 Vitest cases and 11 Chromium scenarios. The 8 h × 10 week roadmap is the original allocation. Its week labels describe the scope and dependencies. Implementation time was not tracked against a ten-week calendar. Implementation and focused checks ran in parallel by area. Full browser checks ran at the first integrated release and again after the optional work.

| Stage | Failure or risk reproduced | Fix and verification |
|---|---|---|
| P6.0 | Nine requests to the absent endpoint returned 404. An early test mistook the word “events” in an error detail for a partial result. | Verified JSON properties instead. Ten HTTP cases plus export and settlement checks passed 20/20. They cover UTC boundaries, multiple reversals, cancelled invoices, the unchanged export, all roles, API key access, unauthorized requests and invalid joins. |
| P6.1 | Missing modules, absent route link and a missing OpenAPI operation failed first. Two localized assertions normalized a nonbreaking space. | Generated and reviewed the contract from the rebuilt API. Checked decimal strings, amounts over 13 integer digits and exact negative cents in three locales. Preserved the actual separator in tests. 33/33 focused checks and the paid-invoice smoke passed in Los Angeles time. |
| P6.2 | A missing parser failed first. An oversized incomplete record returned a column error. | Validated widths during tokenization. 47/47 initial cases passed. A production harness verified a small file, an invalid record, cancellation and replacement. Pinned `csv-parse` 7.0.3 for its typed browser ESM entry and field bounds. The comparison with Papa Parse favored a single typed dependency. |
| P6.3 | The initial matcher import failed. A greedy first hit would assign either of two equal partial receipts. | Grouped IDs and exact tuples before deciding either direction. The engine passed 59/59 checks, including 10,000 equal tuples. `fast-check` 4.11.1 runs in tests only. The expanded suite runs six properties × 500 examples at seed `20261219` against a separate exhaustive matcher and invariants. |
| P6.4 | 17 coordinator and panel tests failed against stubs. Sharing an error handler by chained assignment also failed the TypeScript build. | Installed typed worker handlers separately. The 17 cases passed, then 19 including wake and debit regressions. Session tests, replacement, stale replies, same-user token renewal, page hide, retry and reversal refresh are covered. |
| P6.5 | An early parser-only build could not populate the statement rows. Later focused release runs overlapped failing tests for mapping and UTF-8. | Rebuilt with the completed matching worker. The first integrated browser run passed 16/16. Synthetic markers were checked in requests, WebSocket frames, console, DOM after logout and browser storage. One report GET per comparison, no business writes. A different issuer could not see a delayed result. |
| P6.6 | The missing reverse view failed a UI case and four engine checks. Shrinking identified a single receipt with no eligible lines. | Kept the minimized regression. Engine passed 64/64. On Chromium all seven payment IDs appeared once. Switching direction and filtering to the €60 receipt needed no extra report read. |
| P6.7 | Three UI tests and 15 parser cases for the new layout failed first. Native arrow-key behavior did not commit the selected option on macOS. | Added explicit positions and delimiter, rejected reused assignments and reset on replacement. The engine passed 79/79 before review fixes. Native keyboard type-ahead selects the numbered option. Both layouts produced the nine expected outcomes with no report read for preview. |
| P6.8 | A malformed first row masked overflow. A fresh 10,000-row tenant exposed a slow join. | Counted all 10,001 rows before mapping inconsistencies. Bounded the activity relation before enrichment. The final targeted Java run passed 34/34, including three scale cases, settlement, refunds and exports. [Measurements](#measurements) explain both rounds of query optimization. |

### Independent review and retests

- A timestamp with offset `+99:99` passed schema validation and could break date formatting. The client now requires a valid UTC instant. A second regression showed mixed UUID case could hide a contradictory reversal. UUIDs are normalized before comparing associations. The API suite passed all 26 cases.
- Bad bytes in ignored columns could lose the logical record number. A NUL after a closing quote could conceal malformed CSV. Two UTF-8 and six NUL regressions failed before checking the original bytes of each field. A simulated short file read could hide a competing row. It now returns `READ` even when the prefix is valid. The 71 parser cases passed. The short read was simulated, with no observed native browser truncation.
- Independent local checks compared 113,622 edited CSV cases with a strict grammar and 650 generated sets against an exhaustive matcher before and after shuffling. Both sides of tied and unique 10,000-row fixtures paged correctly.
- A click on a previous table during a fast refresh could reach the new worker before its index existed. The pending page number then prevented the ready message from displaying. A regression failed with an extra page request. The callback now carries the generation of the rendered table. All 37 coordinator, panel, mapping and session checks passed. Four of nine extra mounted scenarios initially reproduced the race. All nine and six more identity-change scenarios passed after the fix. These extra checks used a controllable worker in jsdom.
- On a 390 px screen the French Clear action wrapped onto another row. Grouped both actions and verified alignment, keyboard return, translation keys, interpolation variables, viewport width and axe results. Review translations ship with the lazy issuer page. The Vite entry fell from 501.09 kB to 490.52 kB. The CSV tokenizer appears only in the worker asset. The harness is absent from the application build.
- A repeat measurement after growing small tables exposed intermittent three-second report reads. The [query](../backend/src/main/java/com/invoicebuilder/reporting/CashActivityQuery.java) now opts only this statement out of server plan reuse. Independent review of the driver and regression test led to counting only this query's generic plans, before and after import. The [scale test](../backend/src/test/java/com/invoicebuilder/it/CashActivityScaleIT.java) failed again in a separate copy with that one setting removed. It observed eight generic executions over twelve small reads. With the setting enabled it passed, including the next 10,000-event snapshot.
- A rebuild of the restricted demo returned 502. Caddy could not resolve the backend, which was attached only to the data network. Explicit network priorities in [the demo configuration](../docker/compose.demo.yml) restored the shared application network on Docker Compose 2.19.1. A further backend rebuild, two probes and network inspection confirmed the intended attachments. Host bindings remain on loopback. The probe also requires 404 for the issuer page and its API, with and without valid API dates.

## Measurements

Two runs used the final production build and 10,000 unique synthetic lines against 10,000 recorded transfers. The first followed the full browser suite. The second used a fresh temporary database and 24 one-event report requests before a new tenant was loaded. No manual statistics refresh or service restart occurred between import and comparison. The [raw samples, earlier misses and definitions](phase6-measurements.md) include the first trial separately and 30 serial samples per series after five warm-ups. The p95 is the 29th sorted value. All times below are milliseconds on this machine.

| Metric | After browser suite | After small reads | Target |
|---|---:|---:|---:|
| Report on entry through XHR load end, once | 193.6 | 194.8 | — |
| First Compare through paint, once | 297.6 | 266.4 | — |
| Complete report on Compare, p95 | 183.9 | 162.8 | ≤ 1,000 |
| Compare through paint, p95 | 282.8 | 266.3 | ≤ 2,000 |
| Cancel through cleared view, p95 | 34.8 | 33.8 | ≤ 150 |
| Worker file read and parse, p95 | 42.3 | 43.1 | — |
| Worker matching, p95 | 10 | 9.4 | — |
| Worker startup and message overhead, p95 | 16.7 | 16.1 | — |
| Result rendering, p95 | 49.3 | 48.4 | — |
| Timer drift with worker, p95 | 4.5 | 4.4 | — |
| Timer drift inline, p95 | 38.9 | 39.1 | — |

Every Compare made one fresh report request. The production worker and inline harness agreed on counts and the first page. In the harness, worker and inline results also agreed across all 400 pages on each side. Each final run compared 36 times and cancelled another 36 times, including setup trials. At most one worker was live, none remained after Clear or Cancel and no late result appeared. No long tasks were observed in the recorded Compare samples. Worker startup has a cost. The benefit here is lower main-thread delay and the ability to interrupt parsing. Timings are local observations and are excluded from CI thresholds.

### Query plans

The final implementation uses the existing indexes. No schema change, database-wide planner setting or new runtime service is required. Measurements here are individual PostgreSQL executions. Browser p95 values below include application and browser processing.

1. Before bounding the event relation, a fresh import caused an invoice join to discard 50,005,000 pairs. The query took 4,278.032 ms, then 30.534 ms after statistics were updated. The bounded prototype took 68.441 ms before the update. A separate test found that looking up 10,000 equal partials by invoice took 2,897.617 ms. Keeping payment ID as the lookup key reduced that measurement to 56.338 ms.
2. A fresh end-to-end repeat still exceeded the targets. Separate PostgreSQL reproductions prepared a plan on small tables, then inserted 10,000 rows. With only the invoice table analyzed beforehand, a cached plan spent 2,744.595 ms using only tenant ID to look up payments. With neither table analyzed, one plan discarded 50,585,000 invoice pairs and took 11,590.151 ms. Planning the latter query after import took 42.901 ms. These experiments establish a failure mode. The original browser outliers did not have per-request plans attached.
3. The report now sets `PGStatement.setPrepareThreshold(0)` on its own prepared statement. Spring still binds the values and the service reads a single transaction snapshot. The project already used pgjdbc 42.7.4. Moving it from runtime-only to implementation makes the statement interface available at compile time. The trade-off is planning work on each report. All other statements retain their existing settings.
4. Ten thousand later reversals of ten thousand receipts on one invoice led to 10,000 scans of 10,000 invoice index entries. Using payment ID for the reversal lookup and checking the invoice association separately took 48.893 ms, down from 923.849 ms before statistics were updated. After `ANALYZE` the two times were 101.155 ms and 118.484 ms respectively. A separate regression checks 9,999 later reversals, one unflagged payment and unchanged earlier cash totals.
5. A second stress case read a one-event period 24 times before importing a different tenant. Even when warm p95 passed, the first Compare occasionally took over 2.7 s. In a diagnostic repeat with `auto_explain` enabled only in the temporary E2E database, an actual report request took 2,620.596 ms in PostgreSQL. It used `idx_invoice_tenant_doc_type`, discarding an average of 5,000 invoice rows per event. Both enrichment joins now use equality on the exact row ID and check tenant identity with `IS NOT DISTINCT FROM`. These columns are non-null. The source filters still use the authenticated tenant and broken associations still fail the entire report. Recreated the disposable database without diagnostic settings before the final measurements.

[CashActivityScaleIT](../backend/src/test/java/com/invoicebuilder/it/CashActivityScaleIT.java) verifies one report statement and a 10,001-event rejection. Each of two tenants has 5,000 payments and 5,000 reversals concentrated on 500 payments. For one tenant the complete February read gives €5,000 received, €50 reversed and €4,950 net. A second fixture uses a single invoice. The table gives the top-level buffer counts and execution times of the separate `EXPLAIN (ANALYZE, BUFFERS)` executions in the final Gradle test XML.

| Period and fixture | Events | Shared buffer hits | Execution ms |
|---|---:|---:|---:|
| February, two tenants, before explicit statistics update | 10,000 | 85,809 | 53.947 |
| February, same data after `ANALYZE` | 10,000 | 26,487 | 355.525 |
| First day only after `ANALYZE` | 200 | 2,084 | 38.322 |
| One invoice, February 2–28, equal partials | 10,000 | 100,384 | 58.544 |
| Same invoice with 9,999 reversals dated March 1 | 10,000 | 120,536 | 70.061 |

The analyzed February plan spent 308.577 ms in JIT compilation. The first-day plan spent 25.236 ms there. None of these plans spilled to disk. These single executions illustrate how statistics and compilation affect the result. The browser benchmark uses a different distribution with one receipt per invoice.

## Final results

| Check | Observed locally |
|---|---|
| Backend | Java 21.0.2, Gradle 8.10.2. `./gradlew --offline check` passed. The XML reports contain 319 tests across 58 suites. The integration report check confirmed 89 of those tests across all 19 expected suites. Zero skips, failures or errors. |
| Frontend | pnpm 10.18.2 frozen install, ESLint, type check, 308 Vitest cases in 36 files and Vite production build passed. The main entry is 490.52 kB. The lazy cash page is 32.98 kB. The statement worker is 57,951 bytes. |
| Contract | Generated from the rebuilt API. Reviewed the new cash operation, response types and string money fields. `contract:check` passed against the final API. The generated client was never hand-edited. |
| Browser | 18/18 Chromium cases on a fresh disposable database, including 11 earlier scenarios and 7 new cases. The new checks include an isolated second issuer, delayed sign-out, a later reversal, both layouts, the 10,000-row limit, keyboard use, focus return and axe scans at 390 and 1360 px in en/de/fr. Date-sensitive coverage includes America/Los_Angeles. |
| Recipient | Local HTTPS and loopback checks passed. Chromium at 1360 px in English and 390 px in en/de/fr showed €80 due, one anonymous invoice GET and no review assets, issuer controls, file input or horizontal overflow. |

Gradle reports existing deprecation notices for version 9 and a global repository initialization warning. Vitest reports React Router future flags. No checks were waived. The browser checks use Chromium and simulated viewports. Other engines, physical screen readers, bank-specific files and real bank connections have not been tested. All demo and test data were synthetic. No public deployment or paid service was used.

## Reproduce

Use Java 21 and the wrapper in `backend/`. Use Node 24 for the optional measurement script and the pnpm version in the manifest. Run only on a free disposable project as described in the [contributor guide](../AGENTS.md#verification). The local runs used a populated Gradle cache with `--offline`. Omit that flag for a first install.

```sh
(
  cd backend &&
  ./gradlew test --tests '*CashActivityIT' --tests '*CashActivityScaleIT' \
    --tests '*InvoiceSettlementIT' --tests '*StripeRefundIT' --tests '*ExportServiceTest' &&
  ./gradlew check && python3 scripts/check-integration-results.py
)
(
  cd frontend &&
  corepack pnpm install --frozen-lockfile &&
  corepack pnpm lint && corepack pnpm type-check &&
  TZ=America/Los_Angeles corepack pnpm test:run src/api/cashActivity.test.ts src/features/reports/cashActivity &&
  corepack pnpm test:run && corepack pnpm build
)
docker compose -f docker/compose.e2e.yml up --build -d --wait
(
  cd frontend &&
  export PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.pw" &&
  corepack pnpm exec playwright install --only-shell chromium &&
  corepack pnpm contract:check && corepack pnpm e2e &&
  node scripts/measure-reconciliation.mjs
)
docker compose -f docker/compose.e2e.yml down -v
./docker/demo/local.sh check
git diff --check
```

Use `corepack pnpm e2e -g 'cash activity|cash scale'` from `frontend/` for the seven focused cases. To reproduce the small-table stress test, start a separate fresh instance of the disposable project using the same images. Run `node scripts/measure-reconciliation.mjs --warm-small` in place of the browser suite and ordinary benchmark with the same Chromium path. This performs 24 single-event report reads before seeding another synthetic tenant. The script checks the database's temporary storage, creates fixtures and removes the temporary inline build. Remove only the E2E project created for that run. No test uses the recipient database for seeding or timing.

## Rollback

Remove manual mapping first, then receipt coverage, if only those features need to be withdrawn. Removing the comparison panel, worker and their dependencies leaves the cash report usable. To withdraw the whole feature, remove its route, report entry, query, translations, endpoint and contract allowlist entries, then regenerate the client against the rebuilt API. Revert the driver dependency scope if the report is removed. The recipient proxy can continue to deny the paths. There are no uploaded files, saved matches, ledger changes or database migrations to undo.

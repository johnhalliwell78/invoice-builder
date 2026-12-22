# Phase 6 · Cash activity and bank transfer review

**Approved direction A · 19 December 2026** · [Implementation and verification](phase6-evidence.md) · [Ten-week implementation plan](superpowers/plans/2026-12-19-phase6-roadmap.md) · [Previous release](phase5-evidence.md)

**Decision** — The read-only cash activity report compares an operator's local statement CSV with recorded bank transfers. Someone closing February should be able to answer three questions. What came in? What was reversed in February? Which transfers need a human check?

One developer has 8 hours per week for 10 weeks. Week 2 delivers a useful report, week 6 a complete comparison with one CSV format, and week 10 a tested local release. The budget includes review and fixes. Incremental paid infrastructure and API spend is **US$0 per month**. The existing demo remains a separate, read-only recipient example. Use synthetic data only.

## Why this direction

| Theme | What the operator gets | Stack and estimate | Main constraint |
|---|---|---|---|
| **A · Cash activity and statement review** | A period report, suggested pairs, explanations for exceptions and a second view of receipts missing from the file | Existing Spring and PostgreSQL, dedicated Web Worker, csv-parse, fast-check. 48 h first release, 24 h improvements, 8 h reserve | A manual receipt has no bank transaction identifier. Exact field equality can only suggest a pair. |
| **B · Shared collections queue** | Assign a follow-up, record a promise date, resolve conflicting edits and see updates in another browser | Add a versioned follow-up record, optimistic locking and tenant-scoped STOMP notifications. Estimate 56–72 h plus reserve | Stronger if several operators regularly duplicate outreach. Requires write permissions, assignment lifecycles and recovery from missed notifications. |
| **C · Recurring statement ingestion** | Schedule recurring files from several sources, retry jobs and retain an import audit | A separate Go ingestion service and durable job storage, compared with a Spring Batch job in the existing backend. Estimate 96–128 h even before bank integration | Cross-service identity, retained files, retries, deployment and deletion rules exceed this cycle. A separate runtime needs an independently operated workload. |

All three could be prototyped locally. Estimates are planning judgments. There are no usage data establishing the frequency of either manual matching or duplicate outreach. Validate A in week 1 with a synthetic example. If actual statement descriptions rarely contain an invoice number, review the exception rate before spending time on column mapping. Never relax the matching rule to improve a demo.

[Phase 5](phase5-receivables.md#expansion-options-after-the-80-hours) estimated 24–32 h for a comparison prototype. Here 32 h cover the file workflow in weeks 3–6. The other 48 h buy an independently usable cash report, reverse coverage, optional format mapping, scale measurements and release reserve.

## What the current code permits

Reviewed the local working tree, including untracked Phase 5 files, over `497ad66` on 19 December. The [last recorded gate](phase5-evidence.md#final-results) had 306 backend tests, 163 frontend tests and 11 browser scenarios. Those results are historical. Phase 6 has no implementation or benchmark yet.

Paths use `J` for `backend/src/main/java/com/invoicebuilder`, `L` for `backend/src/main/resources/db/changelog` and `F` for `frontend/src`.

| Source inspected | Consequence for the design |
|---|---|
| `J/receivables/ReceivablesQuery.java:22–39` filters positive balances in SENT, VIEWED and OVERDUE. `J/payment/PaymentService.java:64–88,279–294` records receipts and reversals separately. | A fully paid invoice still has real receipts. Read payment events. A credit note and an outstanding amount are never bank entries. |
| `J/reporting/ExportService.java:99–140` filters each payment by its own date, then emits its reversals. `J/reporting/ReportController.java:65–75` exposes that CSV. | A receipt on 31 January with a reversal on 1 February can put both rows in the January export and omit the reversal from February. This follows from code inspection. Test the boundary on PostgreSQL. Keep the existing export contract intact. |
| `J/payment/Payment.java:34–55`, `J/payment/dto/PaymentRequest.java:13–24` and `F/features/invoices/RecordPaymentDialog.tsx:28–51` expose a date, amount, method and optional note for manual receipts. `L/0018-stripe.yaml:34–46` and `J/payment/PaymentRepository.java:19–28` reserve a globally unique processor reference. | A bank row ID detects duplicates inside the selected file only. Never infer a reference from a free-text note or put a bank row ID in the Stripe lookup. |
| `L/0004-invoice.yaml:133–136` scopes invoice number uniqueness by tenant. `J/invoice/InvoiceNumberGenerator.java:45–48,87–89` allows a custom prefix. `J/payment/PaymentReversal.java:34–62` links each reversal to its payment and invoice. | Match a whole invoice number. A single invoice may have several equal partial receipts. A later reversal makes a proposed pair worth reviewing. |
| `F/features/reports/ReportsPage.tsx:15–40,63–75` offers tax reporting and downloads. `F/api/invoices.ts:275–290` reads receipts and reversals per invoice. | Add a dedicated Reports view with its own short date range. Use one bounded response to avoid per-invoice fetches and partial matches. |
| `F/store/authStore.ts:26–43`, `F/App.tsx:35–45` and `F/api/client.ts:83–99` retire identities and reject late HTTP results. `F/hooks/useInvoices.ts:32–41` invalidates report queries. | Reuse session identity and report invalidation. Worker messages need their own identity and run checks. |
| `J/config/SecurityConfig.java:101–112`, `J/apikey/ApiKeyAuthenticationFilter.java:57–65` and `J/reporting/ReportController.java:26–45` define authenticated report access. `docker/demo/Caddyfile:14–40` limits the recipient surface. | Preserve report access for existing authenticated roles and same-tenant API keys. The browser-only feature has no upload endpoint. The recipient demo denies the new route and API. |

## Product contract

### 1. Cash activity

On the signed-in `/reports/cash-activity` route, default to the current UTC month through today. The operator explicitly selects `from` and `to`. The range comes from the operator, independently of any file. Show receipts, reversals and net activity **per currency**, the read time, a refresh button, and a 25-row activity table linking to invoice detail. Explain that this measures events booked in the app. It excludes bank fees, FX, credit notes and payout timing.

Add `GET /api/v1/reports/cash-activity?from=2026-02-01&to=2026-02-28` with the existing `ApiResponse` envelope and `Cache-Control: no-store`. Require exactly one valid ISO date per parameter, inclusive and ordered, at most 31 calendar days. Bad input returns 400. A complete result includes `from`, `to`, `readAt` (UTC request time), `events` and `totals`. An empty result has two empty arrays. Reject more than 10,000 events with 422 `ACTIVITY_RANGE_TOO_LARGE` and no partial totals. Ask for a shorter period. An oversized single day remains unsupported.

| Field | Exact meaning |
|---|---|
| `CashEvent.eventId, paymentId, invoiceId, invoiceNumber` | UUIDs and the stored invoice number. A receipt uses its payment UUID for both event and payment. A reversal uses its own UUID and its original payment UUID. Key a row by kind and event ID. |
| `kind, method, occurredOn, amount, hasReversal` | `RECEIPT` or `REVERSAL`, original payment method, ISO date, positive amount string with two fractional digits, and whether the original payment has any reversal visible at read time, including outside the period. |
| `currency` | The invoice currency. Never relabel corrupt historical data with the tenant default. An unusable in-scope currency or inconsistent association blocks comparison with 422 `ACTIVITY_DATA_INCONSISTENT` and no private details. |
| `CashTotals.currency, received, reversed, net` | Separate sums per currency. Positive magnitudes for received and reversed, signed net = received − reversed. Use `BigDecimal` and two-place plain strings. Accept totals wider than a single invoice. Normalize zero to `0.00`. |

Use one parameterized `UNION ALL` statement. Start each branch with `TenantContext.require()` and scope every joined ID to its tenant. Qualify reversals by payment and invoice together. Guard broken relationships with scoped left joins and reject incomplete associations without disclosing foreign fields. Receipts use `payment.paid_on`. Reversals use `payment_reversal.created_at` from UTC midnight inclusive to the midnight after `to` exclusive. Include paid and cancelled invoices with actual cash movements. Use `EXISTS` for the reversal flag so multiple reversals cannot multiply a receipt. Order by event date, kind and UUID, fetch at most 10,001, then derive totals from the complete bounded result. No customer, note, address, provider identifier, public token or file content in the payload.

### 2. Statement preview

One synthetic account and one file per run. Use UTF-8 with optional BOM, comma delimiter, LF or CRLF and standard quoted fields. Accept up to **5 MiB, 10,000 data records and 4,096 characters per record**. Reject empty data, broken encoding, malformed quotes, duplicate or missing headers, extra cells and missing required values. Return a local reason and logical record number. Never echo arbitrary source text into an error. The first version accepts exactly five columns in this order.

```csv
transaction_id,booked_on,reference,amount,currency
T1,2026-02-02,INV-2026-0001,100.00,EUR
T2,2026-02-03,INV-2026-0002,50.00,EUR
T3,2026-02-04,INV-2026-0003,25.00,EUR
T3,2026-02-04,INV-2026-0003,25.00,EUR
T4,2026-02-05,INV-2026-0004,75.00,EUR
T5,2026-02-06,INV-2026-0005,40.00,USD
T6,2026-02-07,INV-2026-0099,99.00,EUR
T7,2026-02-07,INV-2026-0006,60.00,USD
T8,2026-02-01,INV-2026-0098,-30.00,EUR
```

Require a nonempty case-sensitive ID of at most 128 characters, a real calendar day, a reference of 1–50 characters, three uppercase ASCII currency letters and a nonzero decimal with an optional minus sign, at most 13 integer digits and exactly two fractional digits. Use one zero before the point for a sub-unit amount. Reject other leading zeros in amounts. Reject exponents, grouping, whitespace padding and implicit locale conversion. Keep leading zeros in IDs. No approximate matching, splitting, date tolerance, conversion or auto-posting.

**Classification order**

1. Validate the entire file before producing any suggestion. Count transaction IDs across the full file. Every repeated ID is `DUPLICATE`, including conflicting copies.
2. Remaining negative entries and dates outside the window are `EXCLUDED` with a reason. The activity table still shows cash reversals.
3. Group positive in-period lines and `BANK_TRANSFER` receipts by the exact tuple of full reference, date, currency and amount. Use structured keys. Include duplicated positive lines in collision counts so they cannot free a competing receipt.
4. For a nonduplicate eligible line, no matching receipt gives `UNMATCHED`. Multiple receipts or competing lines give `AMBIGUOUS`. A unique pair whose receipt has any reversal gives `REVIEW_REVERSED`. Only the remaining reciprocal one-to-one pair is `CANDIDATE`. A candidate is a suggestion. Two rows never claim the same receipt.
5. Optional reverse view groups each bank receipt once as `PAIRED`, `REVIEW` or `NO_LINE`. PAIRED needs a CANDIDATE. REVIEW means some eligible line has that key but none is a candidate. NO_LINE means no positive in-period line has that key. Show reversal state separately. Card, cash, PayPal, other methods and reversal events are outside this denominator.

### Acceptance fixture

Use the CSV above with the matching fixed-date database fixture. In an interactive run, substitute the generated invoice numbers and dates from that run. The invoice suffixes below abbreviate the fixture only. All receipts use BANK_TRANSFER. The February report includes eight events. Seven receipts occur in February and one reversal refers to a January receipt.

| Invoice | Booked facts | Expected statement outcome |
|---|---|---|
| 0098 | 31 Jan €100 received, 1 Feb €30 reversed | T8 excluded as a debit. January net €100. The reversal reduces February net. |
| 0001 | 2 Feb €100 received, now fully paid | T1 candidate even though the invoice is absent from open debt. |
| 0002 | Two distinct receipts of €50 on 3 Feb | T2 ambiguous. |
| 0003 | 4 Feb €25 received | Both T3 entries duplicate. |
| 0004 | 5 Feb €75 received, 1 Mar €10 reversed | T4 review. March net −€10. The later reversal does not change February totals. |
| 0005 | 6 Feb $40 received | T5 candidate in USD. |
| 0006 | 7 Feb €60 received | T7 has USD and remains unmatched. This receipt has no corresponding line. |
| 0099 | No receipt | T6 unmatched. |

February is **€360 received, €30 reversed, €330 net**, plus **$40 received, $0 reversed, $40 net**. Nine input rows produce two candidates, one ambiguous row, two duplicates, one reversal review, two unmatched and one excluded. Seven bank receipts yield two paired, four review and one without a line. Repeat with a different tenant holding an identical invoice number. Its data must have no effect.

### 3. Alternative headers and reverse coverage

**Map columns** accepts a user-selected comma or semicolon separator and 5–32 unique, nonempty headings. **Preview headers** inspects a bounded prefix in a worker. Assign one distinct column per field. **Compare** validates every record, including the widths and encoding of unused columns, before returning rows. All five data fields follow the same rules as the standard format. Replacing the file discards the mapping.

**Receipt coverage** includes each bank-transfer receipt once, with its original amount, reversal warning and payment ID. A reversal affects net cash and matching eligibility. It never becomes a second receipt. Switching views, filtering and paging reuse the current result index.

### 4. Session and data lifetime

The file stays in the browser. Pass the selected `File` to one page-owned module worker. Bound memory before parsing. Keep the result index there and send counts plus 25-row slices to React. The main thread alone requests a complete report for the operator-selected dates. The worker receives only the fields needed to match. Use a new generation for each refresh. Keep the file reference in the mounted view only while comparison is active. No network, storage or analytics calls from the worker. Keep file names, statement samples, statement IDs, mappings, contents and hashes out of URLs, query keys, caches, logs, crash reports, persistent storage and telemetry. Render all file values as plain text. A match can link only to an invoice ID from the tenant-scoped response.

Start comparison with a fresh scoped report. Retain the same file only for an explicit refresh or revalidation in this session and period. Label results with the read time. A refresh invalidates the previous result immediately and rematches the selected file against the next complete snapshot. A failed refresh disables suggestions. A same-session token rotation retains ownership. New file, cancel, date change, unmount, sign-out and identity change invalidate the run, abort outstanding work, terminate the worker and clear the input. A late page, error or progress message must match both the active session and the run. Mark idle results as a snapshot. No claim of real-time synchronization.

## Technology decisions

Official references checked 19 December 2026. See the [local measurements](phase6-evidence.md#measurements) for the pinned versions, worker asset and throughput.

| Choice | Why it earns a place |
|---|---|
| [Dedicated worker through Vite](https://vite.dev/guide/features.html#web-workers) and [termination](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate) | Parsing and grouping compete with rendering. A worker lets Cancel discard a synchronous parse. Compare it with the same algorithm on the main thread. Verify the emitted asset with the repository's Vite 6 build. |
| [csv-parse browser ESM](https://csv.js.org/parse/distributions/browser_esm/) with [strict options](https://csv.js.org/parse/options/) | A tokenizer handles quoted delimiters and record boundaries that string splitting loses. Use the browser sync entry inside the worker if the cap and bundle checks pass. Compare with Papa Parse before pinning one parser. Never enable automatic numeric casting. |
| [fast-check](https://fast-check.dev/docs/introduction/what-is-property-based-testing/) with Vitest | Example fixtures alone miss collisions and ordering bugs. Generate paired and adversarial inputs, replay seeds and shrink failures. Dev-only dependency. |
| [One PostgreSQL statement](https://www.postgresql.org/docs/16/transaction-iso.html#XACT-READ-COMMITTED) with Spring JDBC | A single read sees one consistent snapshot. Combining independently fetched pages can omit a competing receipt. A second service or local SQL engine would add a second data boundary for a bounded comparison. |

Keep the current React SPA, TanStack Query and Table, Zod, Java 21, PostgreSQL, Testcontainers and Playwright. No dependency upgrade, migration, remote analytics, hosted demo or bank connection is assumed. Reconsider retained reconciliation links only after validating demand, stable account identity, permissions, retention, revalidation and duplicate protections.

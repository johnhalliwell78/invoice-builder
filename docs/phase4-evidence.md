# Explain every balance · local verification

**2026-12-18** · [Phase 4 plan](superpowers/plans/2026-12-18-phase4-roadmap.md) · [demo guide](demo.md)

The working tree is based on `497ad6615342fc9e34be7000bf59ae0e25ddfc9c`. The [snapshot](codebase-snapshot-2026-12-18.md) describes that commit. The results below apply to the local changes. No public deployment was attempted. The machine was an Apple M1 Pro running macOS 15.5 (`sysctl -n machdep.cpu.brand_string`, `sw_vers -productVersion`). The implementation keeps both the demo and the interactive test stack on loopback. Incremental paid infrastructure and API cost is $0.

## Post-review checks

The [milestone review and regression record](phase4-review-2026-12-18.md) documents the subsequent fixes. The final run passed 249 backend tests, including 38 integration cases, 101 frontend tests and six Chromium scenarios. The earlier measurements below remain the pre-review reference.

## Initial validation record

Run frontend commands in `frontend/` with the version in `package.json`, backend commands in `backend/` and Compose commands at the root. Commands and assertions below are the evidence for each result.

| Check | Result and scope |
|---|---|
| `./gradlew check` with Docker | 224 tests across 43 test classes. 25 integration cases across nine IT classes. Zero skipped, errors or failures in `build/test-results/test/TEST-*.xml`. Gradle also ran JaCoCo. Deprecation warnings remain for a future major upgrade. |
| `corepack pnpm install --frozen-lockfile`, `lint`, `type-check`, `test:run` and `build` | Passed. 64 Vitest cases across 16 files. React Router future-flag notices remain. No registry or tarball URLs in the lockfile. The old local lockfile had returned HTTP 401 in a clean Docker build. |
| `corepack pnpm contract:generate && corepack pnpm contract:check` | Four operations generated from the local API. Repeating the check succeeds. Renaming `amountDue` in a disposable copy failed the diff gate. A separate check also failed when required fields were optional in the running schema. |
| `docker compose -f docker/compose.e2e.yml up --build -d --wait`, then `corepack pnpm e2e` | Five Chromium scenarios with production bundles, PostgreSQL, Redis and local Mailpit. See [the browser spec](../frontend/e2e/invoice.spec.ts). A fresh Compose project and a rebuild were exercised. GitHub-hosted execution is **UNVERIFIED**. |
| `./docker/demo/local.sh start`, `reset` and `check` | HTTPS probe found the expected page, assets and €80 due, and rejected 25 disallowed route/method combinations. Repeating the seed retained the URL. Inserting a second tenant inside an uncommitted transaction caused the expected refusal, then the probe passed again. The midnight UTC trigger itself is **UNVERIFIED**. |
| Locale catalogs | A recursive key and interpolation comparison of `frontend/src/i18n/locales/{en,de,fr}.json` found 432 leaf strings per language and no differences in keys or placeholder sets. Language quality beyond the checked screens is **UNVERIFIED**. |

## Regression checks and decisions

### P4.0 · Build and trust boundaries

An authenticated, separate GET for a draft with a line failed with HTTP 500 on a detached lazy collection. The service now initializes lines while it owns the transaction. [InvoiceHttpIT](../backend/src/test/java/com/invoicebuilder/it/InvoiceHttpIT.java) uses distinct HTTP requests and checks the public customer boundary even for inconsistent historical references. The smoke scenario sends through the built app and checks a single Mailpit message with a PDF MIME part. A separate browser context opens the token from the invoice response without bearer or refresh traffic. This test does not decode the QR or verify delivery through a third-party mail provider.

The sample is a pre-viewed synthetic document, with only a fixed token reachable through [the edge](../docker/demo/Caddyfile). A separate [loopback override](../docker/compose.demo.local.yml) provides a browser URL without changing system trust. The [seed](../docker/demo/seed.sql) refuses unexpected data. Use the [local instructions](demo.md) to reproduce or stop it.

### P4.1 · Session ownership

Five failing cases at the previous boundary included stale responses and late refresh success or failure. [The client tests](../frontend/src/api/client.test.ts) cover a late 401, parallel expiry and changed cookie owner. [The app test](../frontend/src/App.test.tsx) covers same-user rotation and disposal of the previous client. The browser observes DOM additions during a same-tab account switch, checks server denial for the other tenant and forces the refresh failure path. It does not establish server-side single-use rotation across tabs or message-broker authorization.

### P4.2 · Monetary wire contract

[The generator](../frontend/scripts/generate-contract.mjs) follows references from invoice list, detail, public detail and draft preview. Three read fields are required decimal strings. Preview returns four strings. [Runtime tests](../frontend/src/api/invoices.test.ts) cover missing, numeric or over-precise balances, signed discount lines and malformed totals. A missing value is never interpreted as a zero payable balance.

**Rollout requirement.** Existing consumers of numeric `creditedAmount` must accept strings before switching. Keep the frontend and backend versions paired for rollback. Other existing numeric fields retain their wire format. The generated slice coexists with handwritten types for the rest of the API. Invoice CSV now inserts Credited and Overpayment before Balance. Review positional CSV importers before release.

### P4.3 · One invoice, two orders

A €100 invoice remained SENT when the €20 credit came first and the €80 receipt came second. Concurrent issuance could also credit twice. The provider stub exposed a request for 9,900 minor units on €119 face value, €19 credit and €20 paid. The intended request was 8,000.

| Operation | Cash | Issued credit | Due | Excess |
|---|---:|---:|---:|---:|
| Send €100 | €0 | €0 | €100 | €0 |
| Credit €20 first | €0 | €20 | €80 | €0 |
| Alternatively receive €80 first | €80 | €0 | €20 | €0 |
| Complete either order | €80 | €20 | €0 | €0 |
| Reverse €30 cash | €50 | €20 | €30 | €0 |

[Settlement IT](../backend/src/test/java/com/invoicebuilder/it/InvoiceSettlementIT.java) covers both orders, locking, currency, customer and tenant guards. [Checkout tests](../backend/src/test/java/com/invoicebuilder/stripe/StripeCheckoutServiceTest.java) cover stale and in-flight amounts. The browser verifies PAID after both orders and €30 due after a manual reversal in both views. A grouped read from the disposable database found two invoices with €50 cash and €20 credit and two issued €20 notes.

[InvoiceRepository](../backend/src/main/java/com/invoicebuilder/invoice/InvoiceRepository.java) groups currencies separately. The revenue series counts net cash on currently PAID invoices by settlement month. It is not a cash-flow statement. [PDF tests](../backend/src/test/java/com/invoicebuilder/pdf/InvoicePdfGeneratorBrandingTest.java) and [CSV tests](../backend/src/test/java/com/invoicebuilder/reporting/ExportServiceTest.java) exercise corresponding projections. An already distributed checkout URL may still exist at the provider. Verify historical balances and outstanding sessions before enabling collection.

### P4.4 · Keyboard and accessibility

The initial browser run flagged low contrast on the draft badge and toast and a missing count in the notification button's accessible name. The revised [smoke test](../frontend/e2e/invoice.spec.ts) opens Send with Enter, wraps Tab in both directions, closes with Escape, verifies restored focus and submits. Axe reported zero violations under the configured tags in the final run. The scans exercise the send dialog, sent detail, recipient page, credit edit and payment dialog. Results cover only the tested states and configured tags. Screen-reader behavior and full WCAG conformance remain **UNVERIFIED**.

**Responsive check.** The smoke test also runs the recipient scan at 390 px and checks the inline unit-price label and viewport width. Fresh Chromium contexts on the local demo showed €80.00 in English at both 1280 and 390 px, plus 80,00 € in German and French at 390 px. Each loaded only the allowed invoice API GET, reported no console errors and exposed no button. Compare the [desktop](images/recipient-desktop.png) and [mobile](images/recipient-mobile.png) captures.

### P4.5 · Refunds

The original path acknowledged a larger signed cumulative total on the same charge without recording the next increment. [StripeRefundIT](../backend/src/test/java/com/invoicebuilder/stripe/StripeRefundIT.java) now exercises signed €20 then €50, duplicate and reversed deliveries, concurrent deliveries, a missing ID and a legacy charge reference. The charge-specific sum and event ID answer different questions. Manual reversals and disputes reduce remaining cash without advancing the processor refund total.

**Before any live use**, reconcile previously acknowledged events against the processor and check historical invoice states. No data repair or live replay ran. Avoid two generations of reversal writers. Tests use synthetic signed payloads and a checkout stub. Real provider collection and refunds are **UNVERIFIED**.

### P4.6 · Draft preview

[Preview tests](../backend/src/test/java/com/invoicebuilder/invoice/InvoicePreviewControllerTest.java) exercise per-line rounding. Two €0.05 lines at 10% tax yield €0.12. HTTP tests compare preview and save and reject a null item, a line overflow and a total overflow with HTTP 400. The shared [calculator](../backend/src/main/java/com/invoicebuilder/invoice/InvoiceCalculator.java) checks storage precision. [Component tests](../frontend/src/features/invoices/InvoiceWorkflow.test.tsx) exercise a late response, a failed request and a background refetch while editing.

### P4.7 · Recipient rendering

Reproduce with `corepack pnpm e2e -g performance` against the disposable stack. The scenario warms the same one-line €100 invoice once, then uses five fresh Chromium contexts, one worker, 1280 × 800, en-US and UTC, without artificial throttling. A page-side animation frame marks the first nonzero-height balance containing €100.00. This includes browser work and network time. Browser and samples come from the test output.

| Run | Chromium | Samples in milliseconds | Median |
|---|---|---|---:|
| Calibration | 161.0.8219.4 | 380, 400, 380, 388, 380 | 380 ms |
| Repeat | 161.0.8219.4 | 395, 388, 425, 383, 385 | 388 ms |
| Clean Compose run | 161.0.8219.4 | 371, 375, 381, 447, 373 | 375 ms |
| Final responsive layout | 161.0.8219.4 | 368, 377, 376, 377, 378 | 377 ms |

The **1,200 ms** ceiling rounds three times the calibration median up to the next 100 ms. It leaves scheduling headroom on shared runners and catches a substantial regression. Re-evaluate only with comparable runner evidence. Five local samples do not establish production p95, field performance or an improvement over the earlier release.

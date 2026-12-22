# Phase 4 · Explain every balance

> **For agentic workers** — execute one milestone at a time, one checkbox at a time. Claude Code can use `superpowers:executing-plans`. Start with a failing test. Review each milestone adversarially before marking its steps complete.

**Goal.** An issuer and a recipient can explain exactly why a €100 invoice with €80 cash and €20 credit is settled, in either order. Refunding €30 of that cash reopens €30. Protect that explanation across account changes, keyboard navigation and deployments.

**Architecture.** Keep the React SPA, Spring application, PostgreSQL and Redis ([snapshot](../../codebase-snapshot-2026-12-18.md) §2). Compute receivables on the server. Pass decimal strings through a generated read contract and validate them at runtime. Use a separate client cache for each authenticated session. Exercise built images against a disposable Compose stack with Mailpit. Expose one synthetic recipient page through a separate HTTPS edge.

**Local status · 2026-12-18.** Checked steps refer to implementation and local tests in the [evidence record](../../phase4-evidence.md). Calendar dates are planning checkpoints. The [browser shortcut](http://127.0.0.1:18082/i/example-eur-100) uses the local override. The HTTPS probe runs separately. Hosted Actions, direct provider payments, the overnight trigger and screen-reader review remain unverified.

## Global constraints

- **Evidence.** R1–R13 and H1–H10 refer to the [baseline findings at `497ad66`](../../codebase-snapshot-2026-12-18.md) §§8–10. Resolve historical lines with `git show 497ad66:<path>`. For implementation evidence, record the checkout, commands, results and exceptions in [Phase 4 evidence](../../phase4-evidence.md). Local HTTPS and deployment instructions are the release scope. Cloud provisioning, DNS changes and public release require a separate decision.
- **Paths.** Expand `J/` to `backend/src/main/java/com/invoicebuilder/`, `T/` to `backend/src/test/java/com/invoicebuilder/`, `F/` to `frontend/src/` and `E/` to `frontend/e2e/`. Paths and Compose commands are repo-relative. Run Gradle in `backend/` and pnpm in `frontend/`. Use `corepack pnpm` if the system shim differs from `frontend/package.json:69`.
- **Workflow.** Branch names below are proposed review boundaries. Use one branch per feature and conventional commits. Pair the regression with the implementation, check the nearest failure mode and inspect the diff. Never include credentials, raw traces, private notes or real invoices. Maintain English, German and French strings, interpolation and labels. No framework upgrade or platform migration is planned (H10).
- **Invariants.** Keep tenant-scoped reads and locks, narrow token lookups, per-line BigDecimal rounding, separate currency totals, and distinct event and financial idempotency checks (snapshot §7). Reuse existing rows for settlement and reversals. Any new Liquibase changelog starts at `0024` after `backend/src/main/resources/db/changelog/0023-webhook.yaml`. Never rewrite applied migrations.
- **Verification.** Run `./gradlew test` with Docker and check `backend/build/test-results/test/` for skipped integration tests. Run `pnpm lint && pnpm type-check && pnpm test:run && pnpm build` and the browser gate below. Keep real payment collection disabled pending reconciliation and separate review.
- **Versions.** Pins below are implementation choices from the referenced manifests. VERIFY compatibility on the target CI runner, image architecture and host before promotion. External references checked 2026-12-18.

**Browser gate** — use only the disposable `invoice-e2e` project. Run a targeted test during development and the complete suite at handoff.

```sh
docker compose -f docker/compose.e2e.yml up --build -d --wait
(
  cd frontend
  corepack pnpm exec playwright install --only-shell chromium
  corepack pnpm contract:check
  corepack pnpm e2e
)
docker compose -f docker/compose.e2e.yml down -v
```

For incremental delivery, start with the smoke scenario. Add settlement fields to assertions as P4.2–P4.3 land and include the preview endpoint in generation with P4.6. Keep all assertions enabled once the features are combined.

---

## P4.0 Foundation · 16 h

**Goal.** Reproduce a clean install, prove a real invoice send and make a restricted local HTTPS example available by **2027-01-01**. H1–H3, R5 and R8 identify gaps between local development, image builds and a cold browser.

**Design and choices.** Use the reviewed pnpm lock over manifest-only caching. Choose [Playwright browser contexts](https://playwright.dev/docs/browser-contexts) (`@playwright/test` 1.66.1, `frontend/package.json:45`) over Cypress to isolate payer and issuer in one scenario. Use [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https) (2.11.9-alpine, `docker/compose.demo.yml:114`) over separate Nginx certificate renewal jobs. Stay on loopback for this release. The optional deployment guide keeps the existing Compose topology on one VM. A separate managed database would add expense and lifecycle work to a disposable fixture. Exclude public writes, user accounts, external mail, Stripe and real data.

- [x] **2 h · `chore/frozen-install`** — review `.gitignore`, `frontend/pnpm-lock.yaml`, `docker/Dockerfile.frontend` and `.github/workflows/ci-frontend.yml`. Remove private registry references and freeze both installs. Verify `pnpm install --frozen-lockfile && pnpm build` and `docker build -f docker/Dockerfile.frontend frontend`.
- [x] **3 h · `feat/invoice-smoke`** — reproduce a detached line collection across separate requests in `T/it/InvoiceHttpIT.java`. Fetch lines before the transaction ends in `J/invoice/InvoiceService.java`. Check PDF storage ownership in `docker/Dockerfile.backend`. Run `./gradlew test --tests '*InvoiceHttpIT'` and verify an attachment in the next step.
- [x] **3 h · `feat/invoice-smoke`** — wire `docker/compose.e2e.yml`, `.github/workflows/ci-e2e.yml`, `frontend/playwright.config.ts` and `E/invoice.spec.ts`. Rebuild both images and run `pnpm e2e -g smoke`. Retain sanitized service status on failure. Hosted runner confirmation stays separate from this local check.
- [x] **6 h · `feat/restricted-demo`** — configure `docker/compose.demo.yml`, `docker/compose.demo.local.yml`, `docker/demo/{Caddyfile,seed.sql,probe.py,local.sh}` and [the runbook](../../demo.md). Use one pre-viewed fixture because the first GET may change status (snapshot §5B). Test startup, manual reseed and foreign-tenant refusal from the runbook. Run `python3 docker/demo/probe.py` before and after reset.
- [x] **2 h · `chore/demo-runbook`** — verify [the local URL](https://localhost:18443/i/example-eur-100) against `docs/demo.md`. Run `docker compose -f docker/compose.demo.yml config --quiet` and `python3 docker/demo/probe.py` with the rehearsal environment. Record the trust boundary and document DNS, pricing, image digests, memory checks and rollback for optional later use. No public host or system trust changes.

**Acceptance and demo (45 s).** Show a saved draft line after a fresh GET, send it, find one PDF in Mailpit and open its recipient view in another context. Open the seeded URL after reset. Require one synthetic invoice and denied private, registration, checkout and arbitrary-token requests. If any denial fails, stop the edge and restore the prior tested images and matching seed. The local probe trusts only the disposable Caddy root for that process. A normal browser can warn about this certificate.

## P4.1 Session ownership · 6 h

**Goal.** Keep one user's invoice and customer data out of the next user's session in the same tab (R4).

**Design and choices.** Reuse Zustand and TanStack Query. Replace the client and remount observers on logout or identity change. Per-key prefixes alone leave forms and new cache keys vulnerable to omissions. Keep the cache on same-user refresh. Tie network retries and socket callbacks to their originating session. No database or API change. Backend refresh-token rotation and cross-tab cookie races remain separate work (R9).

- [x] **4 h · `feat/session-boundary`** — add `F/App.test.tsx` and `F/api/client.test.ts`. Update `F/{App.tsx,store/authStore.ts,api/client.ts,hooks/useNotificationSocket.ts}`, `F/components/AnonymousRoute.tsx` and `F/features/auth/OAuth2CallbackPage.tsx`. Run `pnpm test:run src/App.test.tsx src/api/client.test.ts` with simultaneous 401s, delayed responses and a changed cookie owner.
- [x] **2 h · `feat/session-boundary`** — add a same-page DOM observer and forced refresh failure in `E/invoice.spec.ts`. Run `pnpm e2e -g account`. Check B cannot read A's invoice directly.

**Acceptance and demo (40 s).** Populate A's customer list, sign out and immediately reopen that list as B. Zero A rows should appear, even briefly. Force refresh failure and observe the login route. Two simultaneous expired requests share one refresh. Discard late successes and failures so they can neither restore A nor sign out B.

## P4.2 Invoice wire contract · 8 h

**Goal.** Detect a broken balance before either view can mistake missing data for zero (R1, R11).

**Design and choices.** Use [openapi-typescript](https://openapi-ts.dev/introduction) (7.13.0, `frontend/package.json:60`) over a full generated SDK. Retain separate authenticated Axios and anonymous recipient transports. Generate only invoice list, detail, public detail and their referenced schemas, extending to preview in P4.6. Use Zod for the wire values that TypeScript cannot check at runtime. Scope the decimal-string guarantee to `creditedAmount`, `amountDue` and `overpayment` plus the preview response.

- [x] **4 h · `feat/invoice-contract`** — describe the fields in `J/invoice/dto/{InvoiceResponse,InvoiceListItem,PublicInvoiceResponse}.java`. Expose read-only accessors in `J/invoice/Invoice.java`. Update `T/it/InvoiceHttpIT.java`. Verify actual JSON with `./gradlew test --tests '*InvoiceHttpIT'`. Rebuild, then use `frontend/scripts/generate-contract.mjs` and `frontend/package.json` to produce `F/types/invoices.generated.ts` via `pnpm contract:generate && pnpm contract:check`.
- [x] **4 h · `feat/invoice-contract`** — connect `F/types/api.ts` and `F/api/invoices.ts` to generated fields. Add malformed-input cases in `F/api/invoices.test.ts` and enforce drift checks in `.github/workflows/ci-e2e.yml`. Run `pnpm test:run src/api/invoices.test.ts && pnpm type-check`. Rename a required money field in a disposable generated copy, require `pnpm contract:check` to fail there and confirm a clean rerun on the original.

**Acceptance and demo (30 s).** Show server JSON beside the generated type. Demonstrate rejection of a missing, numeric or over-precise balance and a clean repeat generation. Changing `creditedAmount` from number to string can affect existing clients. Review consumers first, deploy the compatible pair together and restore both on incompatibility.

## P4.3 Settlement in either order · 12 h

**Goal.** Stop collecting a credited amount and keep issuer and recipient balances consistent after cash, credit and reversal (R1, R3).

**Design and choices.** Reuse the invoice row and a tenant-scoped pessimistic lock. Replacing the ledger with event sourcing would require a separate historical reconciliation. For an active invoice, compute `net = total − net cash − issued credit`, `due = max(net, 0)` and `overpayment = max(−net, 0)`. Estimates and credit notes carry no collectible balance. A draft credit has no effect. Lock the note before its source, recheck state, customer and currency, and allow only the dedicated issue action. Record actual cash on late external success, including any excess. Keep `paidAt` empty for credit-only settlement. Exclude automatic refunds and historical data repair.

- [x] **4 h · `feat/invoice-settlement`** — align `J/invoice/{Invoice,InvoiceService,PublicInvoiceController}.java` and `J/payment/PaymentService.java`. Add order permutations, source mismatches and simultaneous issuance in `T/it/InvoiceSettlementIT.java`. Exercise generic send and payment guards with `./gradlew test --tests '*InvoiceSettlementIT' --tests '*InvoiceServiceCreditNoteTest' --tests '*InvoiceServiceSendTest' --tests '*PaymentServiceTest'`.
- [x] **2 h · `feat/invoice-settlement`** — use server due in `J/stripe/StripeCheckoutService.java`. In `T/stripe/StripeCheckoutServiceTest.java` stub the provider, change the due amount while a link is open and exercise zero due. Run `./gradlew test --tests '*StripeCheckoutServiceTest'`. For €119 less €20 cash and €19 credit require 8,000 cents.
- [x] **2 h · `feat/invoice-settlement`** — reconcile open and settled totals by currency in `J/invoice/InvoiceRepository.java`, invoice CSV in `J/reporting/ExportService.java` and PDF in `J/pdf/InvoicePdfGenerator.java` with `backend/src/main/resources/messages*.properties`. Run `./gradlew test --tests '*InvoiceSettlementIT' --tests '*ExportServiceTest' --tests '*InvoicePdfGeneratorBrandingTest'`. Preserve the distinction between settlement month and gross cash movements.
- [x] **4 h · `feat/invoice-settlement`** — share `F/features/invoices/SettlementRows.tsx` across `InvoiceDetailPage.tsx`, `InvoiceListPage.tsx` and `F/features/public/PublicInvoicePage.tsx`. Restrict linked edits in `F/router.tsx` and `F/features/invoices/InvoiceFormPage.tsx`. Refresh payments, audit and aggregates through `F/hooks/useInvoices.ts` and add browser assertions to `E/invoice.spec.ts`. Run `pnpm test:run InvoiceWorkflow PublicInvoicePage && pnpm e2e -g settlement`.

**Acceptance and demo (60 s).** Credit €20 against €100, pay the remaining €80, then show the reverse order. Expect `PAID`, €80 cash, €20 credit, zero due and zero excess on both views. Two issuers racing the same note produce one effect. Reject wrong-currency edits and extra manual cash. A still-payable stale provider link can collect excess outside the app. Block a second link, surface excess and keep real charges disabled.

## P4.4 Keyboard and accessible actions · 6 h

**Goal.** Let a keyboard user send a draft and verify what remains due without losing focus or encountering untranslated controls (R12).

**Design and choices.** Use [axe in Playwright](https://playwright.dev/docs/accessibility-testing) (`@axe-core/playwright` 4.14.1, `frontend/package.json:43`) over a separate Storybook environment to check the built screens and real dialogs. Pair automated checks with keyboard assertions. No schema changes, design system rewrite or claim of full [WCAG 2.2](https://www.w3.org/TR/WCAG22/) conformance.

- [x] **3 h · `feat/billing-keyboard`** — contain and restore focus in `F/components/Modal.tsx`, label `F/components/CustomerCombobox.tsx`, `F/features/invoices/{ProductAutocompleteInput,RecordPaymentDialog,RefundPaymentDialog}.tsx` and update `F/i18n/locales/{en,de,fr}.json`. Run `pnpm test:run Modal CustomerCombobox ProductAutocompleteInput InvoiceWorkflow PublicInvoicePage`. Exercise Tab, Shift+Tab, Escape and selection.
- [x] **3 h · `feat/billing-keyboard`** — add scans and keyboard assertions to `E/invoice.spec.ts`. Run `pnpm e2e -g smoke` on the send dialog, sent detail and recipient page. Record findings in `docs/phase4-evidence.md`. Track any outstanding manual zoom, screen-reader and translation checks separately.

**Acceptance and demo (45 s).** Open Send with Enter. Wrap to the last and first controls, close with Escape, verify focus on Send, reopen and submit. Require zero violations for the configured A/AA tags on each scanned state. Avoid false confidence from automated results by reviewing the focus order and translated names separately.

### Week-six release checkpoint · 2027-01-29 · 48 h

**Cut line.** P4.0 through P4.4 must stand on their own. Open the local read-only example, switch accounts in the interactive stack, settle in both orders and show the keyboard regression test. Retain a failing baseline, a passing run and a decision record in `docs/phase4-evidence.md`. If work stops here, keep processor collection disabled and do not claim refund or draft-preview parity.

---

## P4.5 Signed partial refunds · 10 h

**Goal.** Apply only the newly refunded amount even when two signed events for the same charge arrive concurrently, in reverse order or more than once (R2).

**Design and choices.** Keep Stripe signature verification, event IDs and the append-only reversal rows. A single charge ID as a unique reversal key discards later partial refunds. An event ID on its own allows repeated cumulative amounts under different events. Under the tenant invoice lock, sum processor refunds for this payment and charge, including legacy unsuffixed references. Apply only a positive cumulative delta with a distinct external reference. Keep disputes and manual reversals separate from the processor subtotal while enforcing the total unreversed cash limit. No new queue, public API or processor calls. Dispute lifecycle expansion is outside scope.

- [x] **4 h · `feat/partial-refunds`** — add signed fixture sequences to `T/stripe/StripeRefundIT.java` using `T/stripe/StripeSignatures.java`. Exercise duplicates, later larger amounts, smaller late deliveries and concurrent events. Run `./gradlew test --tests '*StripeRefundIT' --tests '*StripeWebhookServiceTest'`.
- [x] **4 h · `feat/partial-refunds`** — implement the locked subtotal in `J/payment/{PaymentService,PaymentReversalRepository}.java`. Extend `T/payment/PaymentReversalTest.java` with validation and remaining-cash checks. Run `./gradlew test --tests '*PaymentReversalTest' --tests '*StripeRefundIT' --tests '*InvoiceSettlementIT'`.
- [x] **2 h · `feat/partial-refunds`** — review replay and reopen results in `T/stripe/StripeRefundIT.java` and `F/features/invoices/{RefundPaymentDialog.tsx,InvoiceWorkflow.test.tsx}`. Verify `./gradlew test --tests '*StripeRefundIT'` and `pnpm test:run InvoiceWorkflow`. Record reconciliation limits in `docs/phase4-evidence.md`.

**Acceptance and demo (40 s).** Start from €100 card cash. Signed cumulative €20 then €50 creates €20 and €30 reversals. A replay adds zero. Receiving €50 first leaves the same €50 cash and €50 due. Show that a previously credited amount survives a cash reversal. Historical events acknowledged before the fix require separate review. Never replay live events blindly or mix old and new reversal writers.

## P4.6 Server-calculated draft preview · 8 h

**Goal.** Show the same per-line rounding a saved invoice will use, even during rapid edits (R11).

**Design and choices.** Reuse the server calculator over a second browser decimal library because duplicated tax and discount rules can diverge. Accept validated lines and a flat discount on authenticated `POST /api/v1/invoices/preview-totals`. Compute on a transient draft without persistence, numbering, mail or payment side effects. Return decimal-string subtotal, tax, discount and total. Hide stale results immediately, debounce requests, cancel previous ones and ignore late responses. Offline estimation and currency-specific precision changes are excluded.

- [x] **3 h · `feat/draft-totals`** — exercise `T/invoice/InvoicePreviewControllerTest.java`. Share line mapping from `J/invoice/InvoiceService.java` with `J/invoice/InvoicePreviewController.java` and reuse `J/invoice/InvoiceCalculator.java`. Run `./gradlew test --tests '*InvoicePreviewControllerTest'` for rounding, invalid lines and ignored client totals.
- [x] **2 h · `feat/draft-totals`** — extend `frontend/scripts/generate-contract.mjs`, `F/types/invoices.generated.ts` and `F/api/invoices.ts`. After rebuilding the backend, run `pnpm contract:generate && pnpm contract:check && pnpm test:run src/api/invoices.test.ts`. Reject malformed totals.
- [x] **3 h · `feat/draft-totals`** — implement debounced rendering in `F/features/invoices/InvoiceFormPage.tsx` and cover delayed responses in `F/features/invoices/InvoiceWorkflow.test.tsx`. Run `pnpm test:run InvoiceWorkflow && pnpm e2e -g settlement`. Check that a refresh cannot clobber unsaved edits.

**Acceptance and demo (30 s).** Two €0.05 lines at 10% tax show €0.10 subtotal, €0.02 tax and €0.12 total. Change a line twice, resolve the first request last and show only the latest result. On failure show a translated unavailable state and leave final recomputation to save. Remove the optional preview before accepting an inaccurate fallback.

## P4.7 Recipient performance budget · 6 h

**Goal.** Detect when the recipient has to wait materially longer to see a balance (R11, snapshot §7).

**Design and choices.** Use the existing Playwright browser and a fixed synthetic invoice. A bundle-size guard alone misses slow data fetching, and a low-volume local demo cannot supply representative field telemetry. Warm the first view once. Measure navigation to the first animation frame containing the €100.00 balance with nonzero layout height in each of five fresh Chromium contexts at 1280 × 800, en-US, UTC. Hold origin, fixture and browser build constant. No tracking SDK, customer identifiers or load testing of public services.

- [x] **3 h · `chore/recipient-performance`** — add an isolated five-run scenario in `E/invoice.spec.ts` and stabilize conditions in `frontend/playwright.config.ts`. Run `pnpm e2e -g performance`. Record all five samples, the median, browser and machine details in `docs/phase4-evidence.md`.
- [x] **3 h · `chore/recipient-performance`** — choose a millisecond ceiling from that baseline (1,200 ms for the initial run) and record the margin and rationale in `docs/phase4-evidence.md`. Enforce it in `E/invoice.spec.ts` under `.github/workflows/ci-e2e.yml`. Repeat `pnpm e2e -g performance` and confirm the full `pnpm e2e` gate includes it.

**Acceptance and demo (30 s).** Display the five measurements and compare their middle sorted value with the published ceiling. Fail the scenario on a missing balance or a median above the threshold. Keep local and hosted measurements separate. Investigate variance before changing the budget. These samples establish a synthetic regression signal only.

## Dependencies

```mermaid
flowchart LR
  A["P4.0 Foundation"] --> B["P4.1 Session ownership"]
  A --> C["P4.2 Wire contract"]
  B --> D["P4.3 Settlement"]
  C --> D
  D --> E["P4.4 Keyboard"]
  E --> K["Week 6 release"]
  K --> F["P4.5 Refunds"]
  K --> G["P4.6 Preview"]
  C --> G
  K --> H["P4.7 Performance"]
  F --> V["Final verification"]
  G --> V
  H --> V
```

## Calendar and cut line

Start **2026-12-18**. Each week ends at the next Friday boundary. Estimates include the milestone's tests, review and follow-up fixes.

| Week | End | Allocation | Cumulative hours |
|---|---|---|---:|
| 1 | 2026-12-25 | P4.0 frozen build 2 h, fresh GET and browser gate 6 h | 8 |
| 2 | 2027-01-01 | P4.0 local HTTPS fixture 6 h, deployment guide 2 h | 16 |
| 3 | 2027-01-08 | P4.1 session ownership 6 h, P4.2 contract 2 h | 24 |
| 4 | 2027-01-15 | P4.2 contract 6 h, P4.3 settlement 2 h | 32 |
| 5 | 2027-01-22 | P4.3 settlement 8 h | 40 |
| **6** | **2027-01-29** | **P4.3 settlement 2 h, P4.4 keyboard 6 h. Release cut line.** | **48** |
| 7 | 2027-02-05 | P4.5 signed refunds 8 h | 56 |
| 8 | 2027-02-12 | P4.5 signed refunds 2 h, P4.6 preview 6 h | 64 |
| 9 | 2027-02-19 | P4.6 preview 2 h, P4.7 performance 6 h | 72 |
| 10 | 2027-02-26 | Reserve for fixes, repeated clean verification and documentation 8 h | 80 |

**Total** = (16 + 6 + 8 + 12 + 6) + (10 + 8 + 6) + 8 = **80 h = 8 h/week × 10 weeks**. If the foundation slips by up to 8 h, retain a hand-checked JSON fixture for settlement and move the equivalent generator work to the reserve. An 8 h slip yields 24 h foundation + 24 h core + 8 h deferred + 24 h extensions. Reforecast before accepting a larger delay. Cut the optional preview first if additional scope must move. Preserve negative access tests and financial guards.

## Running costs

**Selected local release** — $0 incremental hosting, $0 paid AI and $0 paid add-ons per month, assuming existing hardware and CI allowance. No public infrastructure is needed. The [deployment guide](../../demo.md) documents an optional future host.

**Optional estimate** — [AWS Lightsail Small Linux with public IPv4](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-bundles.html), checked 2026-12-18, lists 2 vCPU, 2 GB RAM and 60 GB storage for **US$12/month**. Reusing one host with Compose leaves at most $8 for tax, DNS and usage under the **$20/month** all-in ceiling. VERIFY regional price, transfer, effective spend controls, host memory and DNS before provisioning. Capacity is **UNVERIFIED**. Stay local if the cap or isolation cannot be maintained.

## ADRs to write

| Title | Decision |
|---|---|
| Reproducible browser gate | Freeze the reviewed lockfile and test both images with disposable services and separate browser identities. |
| Local recipient demo | Permit one pre-viewed synthetic document through the HTTPS edge and reset it transactionally. |
| Session ownership | Recreate UI caches at identity boundaries and reject stale refreshes and retries. |
| Monetary wire format | Generate a narrow OpenAPI contract and validate decimal strings at the API boundary. |
| Settlement and issuance | Lock note then invoice, separate cash and credit, and expose due and excess explicitly. |
| Cumulative processor refunds | Deduplicate events separately from the positive delta per charge under the invoice lock. |
| Draft arithmetic | Share the server calculator and render only the latest validated preview. |
| Browser quality thresholds | Combine keyboard and axe checks with a repeatable five-run recipient performance budget. |

# Invoice Builder · working tree after Phase 6

19 December 2026 · [Previous snapshot](codebase-snapshot-2026-12-18.md) · [Phase 6 evidence](phase6-evidence.md) · [Phase 7 options and proposed plan](superpowers/plans/2026-12-19-phase7-roadmap.md)

## Summary

- The local build now spans settlement, receivables, reminder operations and browser-only statement review. The four flows below explain where edits meet irreversible actions.
- **The best next test is two editors saving the same draft.** A row lock protects a transaction. It cannot tell which earlier document a person reviewed. The HTTP contract carries no such information.
- A stale full update could overwrite a newer price, even if the second editor changed only the notes. This is a source-based prediction. Runtime reproduction and real-world frequency are **UNVERIFIED**.
- One form and one write service cover invoices, estimates and credit notes. Closing that gap would improve all three while leaving cash, credit and reminder accounting intact.
- Keep the issuer exercise on a disposable loopback stack. The restricted example remains a separate recipient-only demo.

## Evidence boundary

Observed before these planning documents, on `main` at `497ad66`. `git rev-parse --short HEAD`, `git rev-list --count HEAD` and `git status --porcelain=v1 -uall | cut -c1-2 | sort | uniq -c` showed 71 commits, 132 modified tracked paths and 156 untracked paths. `git diff --cached --name-only` was empty. The tree includes uncommitted Phase 4–6 work. A clean checkout of that commit alone is a different baseline. In particular, `git status --short -- AGENTS.md frontend/pnpm-lock.yaml frontend/src/types/invoices.generated.ts` lists all three as untracked and `git ls-files 'frontend/e2e/**'` is empty. Use `git ls-files -co --exclude-standard` when auditing it.

Paths below use `J` for `backend/src/main/java/com/invoicebuilder`, `T` for `backend/src/test/java/com/invoicebuilder`, `R` for `backend/src/main/resources`, `L` for `R/db/changelog`, `F` for `frontend/src` and `E` for `frontend/e2e`. Line numbers address this working tree. Findings describe implementation, while [Phase 6 checks](phase6-evidence.md#final-results) are historical results. No application, database or browser test was run for this planning pass.

## Architecture and run targets

```mermaid
flowchart LR
  UI[Authenticated React SPA] -->|JSON and session refresh| API[Spring Boot]
  UI -->|minimal receipt data and local file| W[Dedicated statement worker]
  W -->|suggestions| UI
  Public[Anonymous browser] -->|invoice token| API
  API --> DB[(PostgreSQL)]
  API --> Redis[(Redis)]
  API --> Files[PDF and logo files]
  API --> Mail[Local Mailpit]
  API -->|personal notifications| UI
  S[Recurring and reminder jobs] --> API
  API -. configured only .-> Stripe[Checkout]
  Stripe -. signed events .-> API
  API -. signed deliveries .-> Hooks[Configured endpoints]
```

- **Issuer** — `docker/compose.e2e.yml:1-31,48-62` defines PostgreSQL and Redis on temporary storage, Mailpit on `127.0.0.1:18026`, API on `18080` and UI on `15173`. [Compose verification](../AGENTS.md#verification) is for a disposable project. No listener was started here.
- **Recipient** — [Local demo](demo.md) and `docker/demo/probe.py:15-16,63-93` specify a single example and a deny list. No editor, identity selection or reset controls belong there. External hosting and hosted payment readiness remain **UNVERIFIED**.
- **Delivery** — `.github/workflows/ci-e2e.yml:13-37` builds and checks a separate browser target. `docker/Dockerfile.frontend:11` and `.github/workflows/ci-frontend.yml:49` use frozen installs. CI definitions alone do not establish a published instance.

## Module map and product inventory

| Area | Working implementation | Representative coverage | Remaining boundary |
|---|---|---|---|
| Identity and tenant | `J/auth/AuthService.java:109-161`, `J/tenant/TenantContext.java:13-37`, `F/App.tsx:11-45` | `T/it/RefreshRotationIT.java`, `E/invoice.spec.ts:67-103` | Session changes must also retire delayed form work. |
| Products, customers and editor | `F/features/invoices/InvoiceFormPage.tsx:84-169`, `J/invoice/InvoiceService.java:161-228` | `F/features/invoices/InvoiceWorkflow.test.tsx:138-151`, `T/it/InvoiceHttpIT.java` | The test preserves a dirty input on refetch. It ends before a conflicting submit. |
| Delivery, PDF and recipient | `J/invoice/InvoiceService.java:109-125,480-498`, `J/invoice/PublicInvoiceController.java:59-84` | `T/it/InvoiceDeliveryIT.java`, `E/invoice.spec.ts:4-63` | No document revision is required on Send. |
| Payments, credits and reversals | `J/invoice/InvoiceService.java:418-456`, `J/payment/PaymentService.java:138-200,218-287` | `T/it/InvoiceSettlementIT.java`, `T/it/PaymentConcurrencyIT.java`, `T/stripe/StripeRefundIT.java` | Issuing credits changes debt. Reversals change cash. The editor should never write either directly. |
| Recurrence and reminders | `J/recurring/RecurringInvoiceService.java:164-203`, `R/application.yml:103-107`, `L/0024-reminder-outbox.yaml:1-22` | `T/it/RecurringSweepIT.java`, `T/it/ReminderWorkerIT.java` | Generated draft and optional send are separate transactions. The reminder worker is opt-in. |
| Receivables | `J/receivables/ReceivablesResponse.java:10-36`, [Phase 5 evidence](phase5-evidence.md) | `T/it/ReceivablesIT.java`, `E/receivables.spec.ts` | Aging rows do not define a follow-up owner or promise date. |
| Cash activity | `J/reporting/CashActivityQuery.java:35-64`, `F/features/reports/cashActivity/statement/match.ts:77-115`, [data boundary](phase6-cash-reconciliation.md) | `T/it/CashActivityScaleIT.java`, `E/cashActivity.spec.ts` | A local comparison produces suggestions. Retention or booking would require separate decisions. |
| API keys, notifications and webhook delivery | [Integration contract](integrations.md), `J/notification/NotificationService.java:37-63`, `J/webhook/WebhookService.java:97-122` | `T/notification/NotificationServiceTest.java`, `T/webhook/WebhookSenderBackoffTest.java` | External write clients must be inventoried before changing required request fields. |

## Document model

Abridged relationships from `L/0001-tenant.yaml:7`, `L/0002-app-user.yaml:7-23`, `L/0003-customer.yaml:7-23`, `L/0004-invoice.yaml:7-36`, `L/0005-invoice-line-item.yaml:7-24`, `L/0015-estimate.yaml:7-22`, `L/0017-payment.yaml:7-32`, `L/0020-payment-reversal.yaml:7-40` and `L/0021-credit-note.yaml:7-24`. Ordered lines belong to one document. The invoice table holds all three document types.

```mermaid
erDiagram
    TENANT ||--o{ APP_USER : has
    TENANT ||--o{ CUSTOMER : owns
    TENANT ||--o{ INVOICE : issues
    CUSTOMER ||--o{ INVOICE : receives
    INVOICE ||--o{ INVOICE_LINE_ITEM : contains
    INVOICE ||--o{ PAYMENT : receives
    PAYMENT ||--o{ PAYMENT_REVERSAL : reverses
    INVOICE o|--o{ INVOICE : credits
    INVOICE o|--o| INVOICE : converts
```

The state graph comes from `J/invoice/InvoiceStatus.java:26-71`. Only `DRAFT` is editable. Conversion creates another document (`J/invoice/InvoiceService.java:305-347`). Issuance locks the note before its source and applies debt relief (`J/invoice/InvoiceService.java:418-456`).

```mermaid
flowchart LR
    D[DRAFT] -->|invoice| S[SENT]
    S --> V[VIEWED]
    S --> O[OVERDUE]
    V --> O
    S & V & O --> P[PAID]
    S & V & O --> C[CANCELLED]
    D -->|estimate| ES[SENT]
    ES --> EV[VIEWED]
    ES & EV --> A[APPROVED]
    ES & EV --> X[DECLINED]
    ES & EV --> C
    D -->|issue credit note| N[SENT and applied]
```

## Four flow checks

1. **Login and refresh** — `J/auth/AuthController.java:58-80` calls `J/auth/AuthService.java:109-161`. `J/auth/RefreshTokenService.java:60-79` consumes a token under lock. `F/store/authStore.ts:16-40` holds the access token in memory. `F/api/client.ts:18-37,42-117` coordinates refresh and checks the session. `F/hooks/useSessionMutation.ts:12-36` checks the owner before dispatch and around asynchronous invalidation.
2. **Invoice to payment** — `J/invoice/InvoiceService.java:161-194,480-498` creates and sends. `J/invoice/PublicInvoiceController.java:59-84` resolves a recipient token. `J/stripe/StripeCheckoutService.java:123-166` prepares checkout. `J/stripe/StripeWebhookService.java:101-135,209-219,282-290` verifies signed events, records event IDs and calls external payment or reversal paths. `J/payment/PaymentService.java:138-175,273-287,326-342` records external references and publishes notifications. `J/notification/NotificationService.java:37-63` broadcasts after commit, consumed by `F/hooks/useNotificationSocket.ts:20-54`. No live provider call is needed for the plan.
3. **Recurring invoice** — `J/recurring/RecurringInvoiceSweeper.java:36-49` selects a tenant context. `J/recurring/RecurringInvoiceRunner.java:35-51` creates a draft and advances the schedule in a new transaction. `J/recurring/RecurringInvoiceService.java:173-203` sends separately by ID. A human edit in between those transactions is an important test case.
4. **Outbound webhook** — `J/webhook/WebhookService.java:97-122` queues deliveries after commit. `J/webhook/WebhookSender.java:28,46-109` polls, checks the destination, signs the body and handles retry with a cap. A failure between the business commit and the listener can still lose an event. See also `T/webhook/WebhookSignatureTest.java` and `T/webhook/WebhookUrlValidatorTest.java`.

## Findings ranked for the next local feature

The ranking reflects possible impact in this scope. No production incidence or deployed behavior is inferred.

| Priority | Observation and consequence | First check or mitigation |
|---|---|---|
| High | `J/invoice/InvoiceRepository.java:22-34` serializes mutations. `J/invoice/InvoiceController.java:88-93` and `J/invoice/dto/InvoiceRequest.java:18-42` receive no read revision. `J/invoice/InvoiceService.java:196-228` replaces fields and lines. A later submit from an older tab could replace the first editor's total. | Reproduce with sequential requests against a single old snapshot, then race two transactions. Compare the read revision under the existing tenant lock. |
| High | `J/invoice/InvoiceController.java:95-107,152-156` and `J/invoice/InvoiceService.java:418-456,469-498` can act on the current draft by ID. The issuer might send, delete or apply a different version from the one shown. | Pin the version visible when the action opens. Test both lock orders and unchanged cash, credit, audit and delivery counts on rejection. Include recurring auto-send. |
| High | `F/features/invoices/InvoiceFormPage.tsx:142-207` preserves dirty values but submits a complete body, navigates on success and replaces a closed draft with a generic error. `F/features/invoices/SendInvoiceDialog.tsx:56-79` resets from preview data. | Freeze the accepted base with its revision. Test delayed saves, an intervening close, a late preview and an identity change. |
| Medium | `J/invoice/InvoiceService.java:156-159,681-695` and `J/invoice/Invoice.java:116-135` load the parent and initialize lazy lines. `J/invoice/InvoiceService.java:223-225,740-759` rebuilds line entities. Separate statements and unstable line IDs complicate comparison. | Check actual SQL and interleave a writer. Fetch the editor snapshot together. Compare the ordered business values as a group. |
| Medium | `frontend/scripts/generate-contract.mjs:25-36` currently selects one operation at a time and assigns an entire path. Adding another method for the same path would replace the previous method. `J/config/SecurityConfig.java:71-77` lists allowed headers explicitly. | Assert every selected method and required header against the rebuilt OpenAPI document. Test the browser preflight before calling the contract complete. |

## Existing engineering controls and open gaps

- `J/invoice/InvoiceCalculator.java:22-64` computes discounted lines and taxes in `BigDecimal`. `J/invoice/InvoicePreviewController.java:37-45` uses that implementation on a transient document. Preserve rounding, signed adjustments and exact string comparison. Use separate currencies for all balances.
- `F/router.tsx:116-137,172-193,236-247` mounts one editor for three document types. `F/features/invoices/InvoiceFormPage.tsx:29-68,173-184,385-425` validates decimal input and previews through the API. The two-tab check needs to include this shared editor.
- `backend/scripts/check-integration-results.py:6-24` derives the expected suites from test sources. `docs/phase6-evidence.md:129-139` records 319 backend tests including 89 integrations in 19 suites, 308 frontend tests and 18 Chromium cases. A read-only sum of `tests`, `failures`, `errors` and `skipped` across `backend/build/test-results/test/TEST-*.xml` confirmed 319 cases in 58 suites, including 89 in 19 IT suites, with zero failures, errors or skips. The saved browser status (`frontend/test-results/.last-run.json`) is passed. The individual frontend and browser counts above come from the release record. Fresh test counts, cross-browser behavior and accessible use with a screen reader are **UNVERIFIED** for Phase 7.
- `L/db.changelog-master.yaml:50-51` ends at `0024-reminder-outbox.yaml`. Check the last include again before reserving `0025`. Preserve existing migration checks and the [contributor workflow](../AGENTS.md).

## Dependency and documentation drift

Upstream pages consulted **19 December 2026**. The table records releases displayed by the project pages. Compatibility with this project still needs testing. Recheck the resolved versions and peer ranges at implementation time. No framework migration is part of the proposed feature.

| Component | Working tree | Upstream reference | Upgrade concern |
|---|---|---|---|
| Backend | Java 21 (`backend/build.gradle:12-13`), Boot 3.4.0 (`backend/gradle/libs.versions.toml:3`) | [Spring Boot 4.2.1](https://spring.io/projects/spring-boot), retain Java 21 | High. Isolate changes to HTTP binding, JPA and OpenAPI from the new precondition. |
| Build and integration | Gradle 8.10 (`backend/gradle/wrapper/gradle-wrapper.properties:3`, `docker/Dockerfile.backend:4`), Testcontainers 1.20.4 (`backend/gradle/libs.versions.toml:26`) | [Gradle 9.9.4](https://gradle.org/releases/), [Testcontainers 2.0.5](https://github.com/testcontainers/testcontainers-java/releases/tag/2.0.5) | High. Verify runner, image and expected IT suites independently. |
| View | React 19.2.5, React Hook Form 7.75.0 (`frontend/pnpm-lock.yaml:50-58`) | [React 19.3](https://react.dev/versions), [RHF 7.94.0](https://github.com/react-hook-form/react-hook-form/releases/tag/v7.94.0) | Medium. Recheck form resets, focus and Strict Mode lifetimes. |
| Navigation | React Router 6.30.3 (`frontend/pnpm-lock.yaml:62-64`) | [Router 8.5.5 and maintained releases](https://reactrouter.com/changelog) | High. Validate blocking on the current data router first. |
| Validation and build | Zod 3.25.76, TypeScript 5.9.3, Vite 6.4.2 (`frontend/pnpm-lock.yaml:74-76,147-155`) | [Zod 4.4.3](https://github.com/colinhacks/zod/releases/tag/v4.4.3), [TypeScript 7.1.2](https://github.com/microsoft/TypeScript/releases/tag/v7.1.2), [Vite 8.4.4](https://github.com/vitejs/vite/releases/tag/v8.4.4) | High. Check resolver errors, generated types, lazy chunks and the worker separately. |

The Phase 6 run lists Gradle 8.10.2 (`docs/phase6-evidence.md:133`). The checked wrapper points to 8.10. Record `./gradlew --version` in the next authorized run. The July plan still calls browser smoke the next milestone (`docs/superpowers/plans/2026-07-23-production-readiness.md:49`). The present tree includes the job and suite. The [December 18 snapshot](codebase-snapshot-2026-12-18.md#10-hypothesis-verdicts) describes an earlier state. Retain it as history.

### Earlier hypotheses revisited

| ID | Current verdict | Evidence or scope |
|---|---|---|
| H1 · frozen lock | Refuted locally, checkout risk remains | `git status -uall --short -- frontend/pnpm-lock.yaml` shows `??`. `git check-ignore -v frontend/pnpm-lock.yaml` found no ignore rule. A frozen install was recorded in `docs/phase6-evidence.md:134`. |
| H2 · public deployment | Partial | [Demo instructions](demo.md#publish-after-provisioning) describe a future operation. Remote state is **UNVERIFIED** and outside this request. |
| H3 · no E2E | Refuted | `.github/workflows/ci-e2e.yml:13-37`, `E/invoice.spec.ts:4-63` and `docs/phase6-evidence.md:136`. |
| H4 · live socket | Partial | `docs/spec-alignment.md:21-24` documents a gap. `E/cashActivity.spec.ts:49-57` observes frames. A successful notification round trip is **UNVERIFIED** by that observation alone. |
| H5 · application scoping | Confirmed for the schema reviewed | `J/tenant/TenantContext.java:13-37`, `J/invoice/InvoiceRepository.java:22-40`. `rg -i -e 'row level security' -e 'create policy' backend/src/main/resources/db/changelog` found no migration matches. Externally applied policies are **UNVERIFIED**. |
| H6 · local files | Confirmed | `J/pdf/PdfStorage.java:34-45`, `J/tenant/LogoStorage.java:46-72`. Shared storage is outside this local plan. |
| H7 · account recovery and MFA gap | Confirmed for app-owned flows | `J/auth/AuthController.java:45-89`, `F/router.tsx:35-68`. Search `rg -i -e 'forgot.?password' -e 'password.?reset' -e 'reset.?password' -e 'email.?verification' -e 'verify.?email' -e 'passkeys?' -e '\bmfa\b' -e '\bwebauthn\b' backend/src/main/java frontend/src -g '!*.json'` returned no implementation matches. External identity provider features are **UNVERIFIED**. |
| H8 · no outbox | Partial | Reminder outbox exists (`L/0024-reminder-outbox.yaml:1-22`), legacy delivery is the default (`R/application.yml:103-107`). Send invokes email in its transaction (`J/invoice/InvoiceService.java:480-498`). See flow 4 for the webhook gap. |
| H9 · metrics and tracing | Partial | Default health/info (`R/application.yml:74-83`), private reminder metrics under a separate profile (`R/application-observability.yml:5-22`). `rg -i -e opentelemetry -e micrometer-tracing -e otel backend/build.gradle backend/gradle/libs.versions.toml` found no dependency. |
| H10 · version drift | Confirmed | The comparison above identifies several major changes. Upgrading all of them together would make regressions harder to attribute. |

## What would change the recommendation

First establish the stale-submit behavior with a real HTTP fixture. If an existing mechanism prevents that update, or operators routinely coordinate receivables but never edit overlapping drafts, reassess the shared follow-up queue. If external clients cannot adopt required preconditions, cost a compatibility rollout before enabling any automatic save. [The Phase 7 proposal](superpowers/plans/2026-12-19-phase7-roadmap.md) spells out the alternative scopes and checks.

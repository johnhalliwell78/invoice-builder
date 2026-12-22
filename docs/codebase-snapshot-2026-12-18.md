# Invoice Builder · system snapshot · 2026-12-18

## 1. TL;DR

- The core is a React SPA and one Spring application with PostgreSQL, scheduled work and Redis throttling (`F/router.tsx:8-23`, `backend/build.gradle:26-42`, `J/InvoiceBuilderApplication.java:9-12`, `J/common/ratelimit/RateLimitService.java:21-46`).
- The strongest verified design is real transaction isolation per recurring schedule plus database-backed concurrency tests (`T/it/RecurringSweepIT.java:51-76`, `T/it/PaymentConcurrencyIT.java:36-83`).
- Keep real charges disabled. Credits change settlement in one order only, and a second partial refund can disappear. See R1–R3.
- Test a fresh detail GET and same-tab account changes before sharing a URL. Both are **UNVERIFIED** at runtime (R4–R5).
- A fresh frontend image lacks its required lockfile. Delivery definitions end at image publication (H1–H2).
- Counts below describe tracked source. No build, live checkout, live socket or deployment was exercised.

**Scope.** `date +%F` → 2026-12-18. `git log -1 --format=%H` → `497ad6615342fc9e34be7000bf59ae0e25ddfc9c`. `git log --date=short --format='%ad %h %s'` covers 71 commits from May 2 to August 2, 2026 (`git log --oneline | wc -l`). `git ls-files | wc -l` → 384 at inspection. “Shipped” means present on `main`, without a production claim.

**Citation key.** Paths below are repo-relative. For short paths expand `J/` to `backend/src/main/java/com/invoicebuilder/`, `T/` to `backend/src/test/java/com/invoicebuilder/`, `R/` to `backend/src/main/resources/`, `D/` to `backend/src/main/resources/db/changelog/`, `F/` to `frontend/src/` and `P/` to `docs/superpowers/plans/`. R plus a number denotes a risk. H plus a number denotes a hypothesis. External sources accessed 2026-12-18.

## 2. Architecture and delivery boundary

```mermaid
flowchart LR
  User[Issuer browser] --> SPA[React SPA]
  Payer[Recipient browser] --> SPA
  SPA -->|REST and public token| App[Spring Boot]
  SPA <-->|SockJS and STOMP| App
  App -->|JPA and Liquibase| DB[(PostgreSQL)]
  App -->|rate limits| Redis[(Redis)]
  App -->|logo and PDF| Disk[Local files]
  App -->|SMTP or SendGrid| Mail[Mailpit in dev or provider]
  App -->|optional session| Stripe[Stripe Checkout]
  Payer -->|redirect| Stripe
  Stripe -->|signed webhook| App
  App -->|scheduled HTTPS fetch| FX[FX provider]
  App -->|signed POST| Target[Subscriber]
  CI[Actions on main] -. intended build and push .-> GHCR[GHCR]
```

- **Development.** `Makefile:11-12` starts infrastructure. `Makefile:22-26` and `Makefile:33-43` define local tier commands. Vite listens on 5173 with API and WebSocket proxy rules, though clients default directly to 8080 (`frontend/vite.config.ts:26-40`, `F/api/client.ts:5-14`, `F/hooks/useNotificationSocket.ts:11-30`). See the module map and flows for the runtime edges.
- **Containers.** `Makefile:47-48` selects the app profile. Postgres, Redis and Mailpit expose host ports. The backend runs the dev profile and the frontend targets localhost. Only Postgres mounts persistent data (`docker/docker-compose.yml:1-91`). The runtime runs as user `app`, with ownership set on the JAR only. Verify writable storage before PDF or logo operations (`docker/Dockerfile.backend:17-27`, `R/application-dev.yml:14-16`). Nginx serves static assets with an SPA fallback (`frontend/nginx.conf:1-21`).
- **Delivery.** Separate path-filtered workflows intend to push GHCR images on main after their build jobs. Neither deploys them. Docker-only edits miss both path filters (`.github/workflows/ci-backend.yml:3-14`, `.github/workflows/ci-backend.yml:108-146`, `.github/workflows/ci-frontend.yml:3-14`, `.github/workflows/ci-frontend.yml:69-110`). Successful publication and any external infrastructure are **UNVERIFIED**.

## 3. Module map

| Module | Responsibility and entry | Key implementation | Test evidence | Boundary or caveat |
|---|---|---|---|---|
| tenant | Settings and logos, `J/tenant/TenantController.java:37-78` | `J/tenant/TenantContext.java:15-37`, `J/tenant/TenantService.java:38-69` | `T/tenant/TenantServiceTest.java:43-63`, `T/tenant/LogoStorageTest.java:41-75` | Owner/admin writes. File storage is outside the DB transaction. |
| auth | Register, login, rotate, logout, profile, `J/auth/AuthController.java:45-89` | `J/auth/AuthService.java:75-157`, `J/auth/oauth2/OAuth2ClientConfig.java:34-69` | No auth test package (`git ls-files 'backend/src/test/*/auth/*'`) | Local owner active immediately. Google and GitHub configuration is conditional. |
| config | Security chain and sockets, `J/config/SecurityConfig.java:95-120` | `J/config/WebSocketConfig.java:29-45`, `J/config/ClockConfig.java:11-13` | `T/config/StompAuthChannelInterceptorTest.java:35-81` | Method security enabled at `J/config/SecurityConfig.java:31-33`. CONNECT sets identity only on valid JWT. |
| user | Team and invitations, `J/user/UserController.java:27-70`, `J/user/PublicInviteController.java:19-40` | `J/user/UserService.java:86-112`, `J/user/UserService.java:130-204` | `T/user/UserServiceTest.java:123-173` | Owner transfer has a service-side actor check. |
| customer | Tenant customer directory, `J/customer/CustomerController.java:29-45` | `J/customer/CustomerService.java:52-87`, `D/0003-customer.yaml:47-49` | `F/components/CustomerCombobox.test.tsx:82-114`, fixture `T/it/IntegrationTestBase.java:73-84` | Soft deletion affects scheduled invoices. |
| product | Catalog and lookup, `J/product/ProductController.java:29-47` | `J/product/ProductService.java:59-78` | `T/product/ProductServiceTest.java:53-99` | See `F/features/invoices/ProductAutocompleteInput.tsx:43-69` for selection UX. |
| invoice | Document lifecycle, `J/invoice/InvoiceController.java:62-106`, `J/invoice/InvoiceController.java:137-180` | `J/invoice/InvoiceService.java:134-215`, `J/invoice/InvoiceStatus.java:26-58` | `T/it/EstimateConvertIT.java:29-74`, `T/invoice/InvoiceServiceCreditNoteTest.java:129-223` | Batch name lookup, one document table, distinct transition rules. |
| payment | Receipts and reversals, `J/invoice/InvoiceController.java:109-134` | `J/payment/PaymentService.java:68-97`, `J/payment/PaymentService.java:234-282` | `T/it/PaymentConcurrencyIT.java:36-95`, `T/payment/PaymentReversalTest.java:108-190` | Append-only records plus cached amount paid. |
| stripe | Public checkout and callback, `J/stripe/StripePublicController.java:36-57` | `J/stripe/StripeCheckoutService.java:124-179`, `J/stripe/StripeWebhookService.java:98-132` | `T/stripe/StripeCheckoutServiceTest.java:94-135`, `T/stripe/StripeWebhookServiceTest.java:99-151`, `T/it/StripePaymentIT.java:30-75` | Both secrets gate checkout (`J/config/AppProperties.java:64-67`). IT calls service directly. |
| recurring | Schedule, toggle and generate, `J/recurring/RecurringInvoiceController.java:32-49` | `J/recurring/RecurringInvoiceRunner.java:41-70` | `T/recurring/RecurringInvoiceServiceTest.java:79-92`, `T/it/RecurringSweepIT.java:51-76` | Advances a failed period separately. |
| webhook | Manage subscriptions, `J/webhook/WebhookController.java:25-47` | `J/webhook/WebhookService.java:97-120`, `J/webhook/WebhookSender.java:46-98` | `T/webhook/WebhookUrlValidatorTest.java:15-52`, `T/webhook/WebhookSignatureTest.java:9-24`, `T/webhook/WebhookSenderBackoffTest.java:11-19` | Helper tests leave end-to-end delivery open. |
| apikey | Mint and revoke credentials, `J/apikey/ApiKeyController.java:26-54` | `J/apikey/ApiKeyService.java:52-69`, `J/apikey/ApiKeyService.java:97-127` | `T/apikey/ApiKeyServiceTest.java:56-68` | Hash stored, secret returned on creation. See R6. |
| notification | Personal bell, `J/notification/NotificationController.java:34-60` | `J/notification/NotificationService.java:37-67` | `T/notification/NotificationServiceTest.java:28-55` | Missing user skips persistence and push. |
| audit | Tenant activity and entity history, `J/audit/AuditController.java:32-46` | `J/audit/AuditService.java:33-48` | `T/audit/AuditServiceTest.java:53-61` | Catching runtime exceptions alone cannot guarantee transaction isolation. |
| reporting | Tax summary and CSV, `J/reporting/ReportController.java:39-83` | `J/reporting/InvoiceLineItemReportRepository.java:30-48`, `J/reporting/ExportService.java:63-138` | `T/it/TaxSummaryIT.java:28-64`, `T/reporting/CsvWriterTest.java:31-48` | Currency/rate groups, negative credits, streamed export with explicit thread context. |
| dashboard | KPI tiles, trends and activity, `J/dashboard/DashboardController.java:12-25` | `J/dashboard/DashboardService.java:49-115` | `T/dashboard/DashboardServiceTest.java:64-85` | Series are zero-filled. Aggregate semantics need revision (R1). |
| currency | Rate API, `J/currency/CurrencyController.java:13-27` | `J/currency/CurrencyRateService.java:39-74`, `J/currency/HttpCurrencyRateProvider.java:25-41` | `T/currency/CurrencyRateServiceTest.java:31-64` | Scheduled reference data, independent of tenant (`D/0008-currency-rate.yaml:7-31`). |
| pdf | Preview and download, `J/invoice/InvoiceController.java:206-218` | `J/pdf/InvoicePdfGenerator.java:79-101`, `J/pdf/InvoicePdfGenerator.java:265-276`, `J/pdf/PdfStorage.java:26-35` | `T/pdf/InvoicePdfGeneratorBrandingTest.java:85-104` | Branding and QR, byte smoke test only. |
| email | Delivery from `J/invoice/InvoiceService.java:522-547` | `J/email/EmailService.java:66-84`, `J/email/EmailService.java:128-162` | `T/email/EmailServiceTest.java:28-55` | SMTP or SendGrid. An absent recipient can skip sending. |
| common | Success and error envelopes, throttling | `J/common/dto/ApiResponse.java:10-18`, `J/common/exception/GlobalExceptionHandler.java:84-94`, `J/common/ratelimit/RateLimitFilter.java:50-72` | `T/common/ratelimit/RateLimitServiceTest.java:37-69` | Redis failure is fail-open (`J/common/ratelimit/RateLimitService.java:34-46`). |
| SPA shell | Lazy pages, auth and server cache, `F/router.tsx:8-23`, `F/App.tsx:10-29` | `F/store/authStore.ts:16-48`, `F/hooks/useInvoices.ts:31-54` | `F/components/NotificationBell.test.tsx:1-25` | Zustand auth and TanStack Query server data have different lifetimes. |
| SPA workflow | Draft, detail, recipient, reports, `F/router.tsx:60-64`, `F/router.tsx:90-234` | `F/features/invoices/InvoiceFormPage.tsx:138-167`, `F/features/invoices/InvoiceDetailPage.tsx:82-162` | `F/features/public/PublicInvoicePage.test.tsx:79-142`, `F/features/invoices/SendInvoiceDialog.test.tsx:1-30` | Handwritten types at `F/types/api.ts:79-121` and `F/api/invoices.ts:20-36`. |

## 4. Domain model

Core relationships. Dashed lines below are logical associations without a declared FK in the cited change. The graph omits nonessential references and indexes.

```mermaid
erDiagram
  tenant ||--o{ app_user : employs
  app_user ||--o{ refresh_token : rotates
  app_user ||--o{ notification : receives
  tenant ||--o{ customer : owns
  tenant ||--o{ product : lists
  tenant ||--o{ invoice : scopes
  customer ||--o{ invoice : receives
  invoice ||--o{ invoice_line_item : contains
  invoice ||--o{ invoice_reminder : records
  invoice o|--o{ invoice : credited_or_converted_link
  customer ||--o{ recurring_invoice : scheduled_for
  tenant ||--o{ recurring_invoice : schedules
  invoice ||--o{ stripe_checkout_session : offers
  invoice o|..o{ stripe_event : referenced_by
  invoice ||--o{ payment : collects
  payment ||--o{ payment_reversal : offsets
  invoice ||--o{ payment_reversal : reconciles
  tenant ||--o{ api_key : issues
  tenant ||--o{ webhook_endpoint : configures
  webhook_endpoint ||--o{ webhook_delivery : queues
  tenant ||..o{ audit_log : scopes
```

- `D/db.changelog-master.yaml:2-49` orders 24 changesets, 0000–0023. Next available number at this revision is **0024**. Base identity and contacts are in `D/0001-tenant.yaml:21-57`, `D/0002-app-user.yaml:17-30`, `D/0003-customer.yaml:17-23`, `D/0009-refresh-token.yaml:17-38`. Audit, notification and global FX appear at `D/0006-audit-log.yaml:16-40`, `D/0007-notification.yaml:17-28` and `D/0008-currency-rate.yaml:7-31`.
- One table stores all three documents. Number uniqueness is per tenant, public tokens are unique, and line ownership follows the document (`D/0004-invoice.yaml:17-46`, `D/0004-invoice.yaml:100-104`, `D/0004-invoice.yaml:133-136`, `D/0005-invoice-line-item.yaml:17-52`). Changes 0010–0014 add template/branding, reminders, invites and products (`D/db.changelog-master.yaml:22-31`, `D/0012-invoice-reminder.yaml:17-28`, `D/0014-product.yaml:17-23`).
- Separate estimate and credit counters and self-links live in `D/0015-estimate.yaml:10-26` and `D/0021-credit-note.yaml:7-28`. Schedules snapshot JSONB lines (`D/0016-recurring-invoice.yaml:17-43`, `D/0016-recurring-invoice.yaml:87-88`). Payment, event, session and reversal constraints are in `D/0017-payment.yaml:17-34`, `D/0018-stripe.yaml:9-46`, `D/0019-stripe-session.yaml:10-31`, `D/0020-payment-reversal.yaml:17-73`. Integration credentials and delivery state follow in `D/0022-api-key.yaml:17-45` and `D/0023-webhook.yaml:17-121`.

**Document transitions** (`J/invoice/InvoiceStatus.java:26-66`). The nodes with prefixes distinguish document types.

```mermaid
flowchart TB
  subgraph Invoice
    ID[DRAFT] --> IS[SENT]
    IS --> IV[VIEWED]
    IS --> IO[OVERDUE]
    IV --> IO
    IS --> IP[PAID]
    IV --> IP
    IO --> IP
    IS --> IC[CANCELLED]
    IV --> IC
    IO --> IC
    IP -. reversal .-> IS
    IP -. previously viewed .-> IV
    IP -. past due .-> IO
  end
  subgraph Estimate
    ED[DRAFT] --> ES[SENT]
    ES --> EV[VIEWED]
    ES --> EA[APPROVED]
    EV --> EA
    ES --> EN[DECLINED]
    EV --> EN
    ES --> EC[CANCELLED]
    EV --> EC
  end
  subgraph CreditNote
    CD[DRAFT] --> CS[SENT]
  end
  EA -. creates linked draft once .-> ID
  CS -. issue can settle source .-> IP
```

An approved estimate retains its status and gains a link (`J/invoice/InvoiceService.java:288-347`). Positive cash blocks cancellation (`J/invoice/InvoiceService.java:585-598`). Reversal explicitly reopens a paid document based on dates and prior viewing (`J/payment/PaymentService.java:258-282`). Credit issuance may settle without a cash timestamp (`J/invoice/InvoiceService.java:418-437`). Generic send and public view can bypass intended credit semantics (R3).

## 5. Four end-to-end traces

### A. Login and rotation

1. `F/features/auth/LoginPage.tsx:44-50` → `F/api/auth.ts:18-21` → `J/auth/AuthController.java:54-61` → `J/auth/AuthService.java:108-140`. The service throttles by lowercased email, authenticates against the DAO and checks active state (`J/config/SecurityConfig.java:55-66`).
2. `J/auth/AuthService.java:175-182` → `J/auth/jwt/JwtService.java:50-62` and `J/auth/RefreshTokenService.java:45-58`. A JWT carries user, tenant and role. A random opaque token is stored hashed (`J/auth/RefreshTokenService.java:104-114`). The cookie is HttpOnly, Secure, SameSite=Lax, scoped to `/api/v1/auth` (`J/auth/AuthController.java:34-35`, `J/auth/AuthController.java:93-103`). Defaults are 15 minutes and 7 days (`R/application.yml:96-101`).
3. Zustand holds access in memory (`F/store/authStore.ts:16-31`). Axios adds Bearer, the filter parses and sets tenant, then clears both contexts in `finally` (`F/api/client.ts:11-24`, `J/auth/jwt/JwtAuthenticationFilter.java:51-66`).
4. Boot and eligible 401s share one in-tab promise, excluding auth URLs and retrying once (`F/App.tsx:20-23`, `F/api/client.ts:26-82`). `J/auth/AuthController.java:63-71` → `J/auth/AuthService.java:142-157` → `J/auth/RefreshTokenService.java:64-75`. An active token is revoked, replaced and re-cookied. Logout revokes and clears the cookie (`J/auth/AuthController.java:74-79`). Cross-tab serialization is **UNVERIFIED** (R9).

### B. Draft → send → public view → hosted payment → personal notification

1. `F/features/invoices/InvoiceFormPage.tsx:138-167` → `F/hooks/useInvoices.ts:49-54` → `F/api/invoices.ts:97-99` → `J/invoice/InvoiceController.java:81-85` → `J/invoice/InvoiceService.java:160-188`. Validate customer scope, reserve a number, recompute totals, save DRAFT and audit. A subsequent detail GET is a separate risk (R5).
2. `F/features/invoices/SendInvoiceDialog.tsx:70-101` → `F/api/invoices.ts:116-118` → `J/invoice/InvoiceController.java:102-106` → `J/invoice/InvoiceService.java:457-472`. Set SENT and token, optionally render and deliver PDF inline, then audit and publish. A missing address can still yield SENT (`J/invoice/InvoiceService.java:522-547`). The PDF includes the link/QR (`J/pdf/InvoicePdfGenerator.java:265-276`).
3. `F/router.tsx:60-64` → `F/features/public/PublicInvoicePage.tsx:30-48` → `F/api/invoices.ts:160-165` bypasses the authenticated client. The token GET changes SENT to VIEWED and publishes an event before returning a public projection with payment eligibility (`J/invoice/PublicInvoiceController.java:59-81`, `J/stripe/StripeCheckoutService.java:104-114`).
4. `F/features/public/PublicInvoicePage.tsx:106-122` → `F/api/invoices.ts:255-260` → `J/stripe/StripePublicController.java:36-39` → `J/stripe/StripeCheckoutService.java:124-179`. Check open state, convert without rounding (`J/stripe/MoneyUnits.java:59-71`), refuse complete or unverifiable live sessions, reuse a matching open one or create with invoice/amount/currency idempotency key (`J/stripe/StripeCheckoutService.java:182-229`). The SPA stores a pre-checkout marker, polls up to eight times after return and keeps Pay suppressed on timeout (`F/features/public/PublicInvoicePage.tsx:55-104`). An increase in cash alone cannot identify which payment arrived.
5. `J/stripe/StripePublicController.java:47-57` passes the raw string and signature. `J/stripe/StripeWebhookService.java:98-162` verifies, checks event identity, payment status and metadata. `J/stripe/StripeWebhookService.java:165-205` records the event, binds tenant, books the collected amount and clears context. Returned RETRY maps to 503. The event PK and unique external payment ID protect distinct replay cases (`D/0018-stripe.yaml:9-46`). External ID is PaymentIntent with session fallback. A reversal resolves tenant through that payment (`J/stripe/StripeWebhookService.java:244-274`).
6. `J/payment/PaymentService.java:139-182` locks the tenant invoice, checks currency, records cash and audits excess. A new PAID transition publishes for the creator (`J/payment/PaymentService.java:291-299`). After commit, a new transaction saves a notification for a non-null recipient and tries to push **before its own commit** (`J/notification/NotificationService.java:37-67`).
7. `J/config/WebSocketConfig.java:29-45` → `J/config/StompAuthChannelInterceptor.java:35-49` binds the CONNECT JWT user. `F/components/layout/AppShell.tsx:20` → `F/hooks/useNotificationSocket.ts:25-47` subscribes to `/user/queue/notifications`, invalidates bell data and toasts. Unread polling still runs every 30 seconds (`F/hooks/useNotifications.ts:12-18`). Demonstrate the frame independently of polling.

### C. Recurring sweep

`J/invoice/InvoiceController.java:137-142` → `J/recurring/RecurringInvoiceService.java:83-127` snapshots the source, including line items and anchor day. At 04:00 UTC `J/recurring/RecurringInvoiceSweeper.java:36-49` finds due tenants, sets context and clears it in a finally block. `J/recurring/RecurringInvoiceService.java:173-203` iterates without an enclosing transaction. `J/recurring/RecurringInvoiceRunner.java:41-70` rechecks due state in a separate REQUIRES_NEW call, creates one draft and advances past today, skipping missed intervals. Month lengths use an anchor (`J/recurring/RecurringInvoiceService.java:70-80`). On failure, a second transaction attempts advancement. Optional send follows draft commit. `T/it/RecurringSweepIT.java:51-76` checks that one broken customer cannot erase the healthy draft.

### D. Signed outbound webhook

`J/webhook/WebhookController.java:42-47` → `J/webhook/WebhookService.java:55-73` → `J/webhook/WebhookUrlValidator.java:41-67` checks the destination at registration. A domain event (`J/invoice/InvoiceService.java:605-608`) reaches `J/webhook/WebhookService.java:97-120` **after** commit, where matching active subscriptions get pending rows in a new transaction (`J/webhook/WebhookDelivery.java:42-53`). The sender selects up to 50 due rows each 60-second fixed delay, checks endpoint and DNS again, and terminates disallowed destinations (`J/webhook/WebhookSender.java:28-29`, `J/webhook/WebhookSender.java:46-78`, `J/webhook/WebhookUrlValidator.java:71-91`). It signs timestamp plus dot plus raw body using HMAC-SHA256, then POSTs and records the result (`J/webhook/WebhookSignature.java:18-32`, `J/webhook/WebhookSender.java:80-114`). For repeated transport failures the six attempts have five scheduled waits of 1, 2, 4, 8 and 16 minutes, subject to polling delay. Queue creation can be lost and HTTP effects can repeat (R7).

## 6. Feature inventory

| State | Capability | Evidence and boundary |
|---|---|---|
| Shipped | Local identity, conditional OAuth, teams, branding, contacts, products | Module map, flow A, `F/router.tsx:122-138`, `F/router.tsx:178-194`, `F/router.tsx:234-238` |
| Shipped | Draft editing, duplicate, resend, template preview, reminders, estimates, recurrence | `J/invoice/InvoiceController.java:158-229`, `J/invoice/OverdueSweeper.java:37-48`, `T/invoice/InvoiceServiceTemplateTest.java:113-158`, flow C |
| Shipped | Per-currency reporting, tax breakdown, CSV formula guard, audit and notification UI | `J/reporting/InvoiceLineItemReportRepository.java:30-48`, `J/reporting/CsvWriter.java:47-65`, `F/features/invoices/InvoiceDetailPage.tsx:431-446`, `F/components/NotificationBell.tsx:47-103`, flow B |
| Partial | Collection, credits, refunds, disputes | Flows B and R1–R3. Only dispute creation is handled (`J/stripe/StripeWebhookService.java:51-55`). |
| Partial | Programmatic access, outbound delivery, live notifications, multi-tenant isolation | R4, R6–R10 and H4–H8 |
| Partial | Three locales and keyboard support | `F/i18n/index.ts:9-30`, `F/components/CustomerCombobox.tsx:41-108`, R12 |
| Missing in tracked tree | Browser journey gate, tracing, recovery/step-up auth and live deployment configuration | H2–H4, H7, H9. No external service inference. |
| Missing in tracked tree | General-purpose template designer and performance/accessibility budgets | Fixed whitelist `J/tenant/dto/TenantUpdateRequest.java:20-21`, section 7 search |

## 7. Engineering practices and evidence limits

| Source set | Files | Lines from `wc -l` | Test inventory |
|---|---:|---:|---|
| Main Java | 179 | 12,764 | `J/invoice/InvoiceService.java` alone has 733 newline characters |
| Test Java | 41 | 4,852 | 33 unit-style classes, 180 `@Test` methods. Six IT classes, ten methods. Base and signature helper make up the other two files. |
| Frontend TS and TSX including tests | 89 | 8,581 | 33 cases in ten TSX files and six in one email helper file. `F/features/invoices/InvoiceDetailPage.tsx` has 514 newline characters. |

Reproduce the inventory at the revision above. The loop prints each file count and aggregate newline count. Search terms used for negative findings apply only to the listed roots.

```sh
for g in 'backend/src/main/*.java' 'backend/src/test/*.java' 'frontend/src/*.ts*'; do
  git ls-files "$g" | wc -l
  wc -l $(git ls-files "$g") | tail -1
done
wc -l backend/src/main/java/com/invoicebuilder/invoice/InvoiceService.java frontend/src/features/invoices/InvoiceDetailPage.tsx
git ls-files 'backend/src/test/*Test.java' | wc -l
git ls-files 'backend/src/test/*IT.java' | wc -l
git ls-files 'frontend/src/*.test.ts*'
rg '^\s*@Test\b' backend/src/test -g '*Test.java' | wc -l
rg '^\s*@Test\b' backend/src/test -g '*IT.java' | wc -l
rg -c '^\s*(it|test)\(' frontend/src -g '*.test.*'
rg -in 'playwright|cypress|outbox|opentelemetry|tracing|\brls\b|row level security|create policy|password.?reset|reset.?password|verify[-_]email|email.?verification|passkey|\bmfa\b|webauthn|totp|storybook|lighthouse|web-vitals|axe-core|template.designer' backend/src/main backend/build.gradle frontend/src frontend/package.json .github/workflows docker
rg 'MockMvc|WebTestClient|RestTemplate|InvoiceController' backend/src/test
```

- **Gates.** The backend validates the wrapper, runs Gradle check with JUnit Platform and generates JaCoCo reports (`.github/workflows/ci-backend.yml:78-106`, `backend/build.gradle:85-96`). No minimum shown. `T/it/IntegrationTestBase.java:40-54` starts Postgres and permits skipping without Docker. Coverage includes schema smoke (`T/it/MigrationSmokeIT.java:17-29`), estimate and payment races, recurring failure isolation, external booking and tenant tax isolation (module map). Controller HTTP, rotation races, full browser session changes and actual webhook dispatch lack corresponding test evidence in this inventory. The frontend runs lint, type-check, Vitest in jsdom and build (`.github/workflows/ci-frontend.yml:47-67`, `frontend/vite.config.ts:42-46`).
- **Execution.** Frontend optional checks **not run** to keep build metadata and test caches untouched. Backend offline tests **not run** because Gradle writes outputs and Testcontainers may require an image pull (`T/it/IntegrationTestBase.java:42-50`). `git show -s --format=%B 497ad66` reports 190 passed with zero skipped historically. `git show -s --format=%B f02fdcd` reports 39 frontend passes. These are historical statements only. Off-VPN mirror interaction is documented in `backend/settings.gradle:1-19`.
- **Money and identity.** Preserve BigDecimal per-line HALF_UP (`J/invoice/InvoiceCalculator.java:17-52`), group by currency (`J/invoice/InvoiceRepository.java:63-89`), use transactional tenant counters with UPDATE RETURNING (`J/invoice/InvoiceNumberGenerator.java:36-89`), retain uniqueness and row locks (`D/0004-invoice.yaml:133-136`, `J/invoice/InvoiceRepository.java:28-31`, flow B). Neither cross-currency safety nor idempotency is universal today (R1–R3). The year uses local system time (`J/invoice/InvoiceNumberGenerator.java:87-89`).
- **Process.** Conventional subjects appear in `git log --format='%h %s'`. Separate feature branches and locale parity are explicit conventions (`P/2026-07-09-phase1-completion.md:11-18`, `P/2026-07-11-phase2-product-features.md:5-11`). Adversarial fixes are evidenced by `git show -s --format=%B 42cddb2 aafa8a2` and a mutation check by `git show -s --format=%B 766d5f6`. Preserve an adversarial pass per phase. Universal historical adherence to branching and review is **UNVERIFIED**.

## 8. Risks by severity

Static examples describe reachable calculations or proposed checks. **UNVERIFIED** applies to runtime manifestations, production exposure and actual losses.

### Critical · gate real payments

**R1 · Settlement depends on operation order.** On an open €100 invoice, issue €20 credit then pay €80. Issuance uses cash + credit, but manual payment tests cash alone. In the reverse order it settles (`J/invoice/InvoiceService.java:418-437`, `J/payment/PaymentService.java:68-90`, `T/invoice/InvoiceServiceCreditNoteTest.java:183-192`). Immediately after credit alone, checkout can still request €100 (`J/stripe/StripeCheckoutService.java:104-136`, `J/stripe/StripeCheckoutService.java:233-244`). The public contract lacks credit (`J/invoice/dto/PublicInvoiceResponse.java:24-36`). Detail, public Pay and PDF repeat the subtraction (`F/features/invoices/InvoiceDetailPage.tsx:93`, `F/features/public/PublicInvoicePage.tsx:162-165`, `J/pdf/InvoicePdfGenerator.java:238-243`). Invoice CSV repeats it at `J/reporting/ExportService.java:84`. Dashboard queries sum face totals even with partial cash or mixed settlement (`J/invoice/InvoiceRepository.java:63-89`). Define one signed net balance, payable amount floored at zero and separate overpayment, cash and credit fields. Reuse across collection, reversals, projections, PDF and exports. Exercise both orders and a stale open checkout session.

**R2 · Two successive partial refunds on one charge.** For distinct signed events reporting cumulative 20 then 50 on the same charge, `J/stripe/StripeWebhookService.java:213-225` builds the same reversal ID. `J/payment/PaymentService.java:219-231` exits on existing ID before calculating the next 30, and `J/stripe/StripeWebhookService.java:256-267` can acknowledge the event. The unit test supplies the delta scenario and duplicate case separately (`T/payment/PaymentReversalTest.java:165-190`). Deduplicate events and individual refund identities separately, or serialize a per-charge cumulative watermark. Check currency and separate refund, dispute and manual amounts under lock. Test repeated, concurrent and reordered signed deliveries. See Stripe’s [event types](https://docs.stripe.com/api/events/types), [charge amount refunded](https://docs.stripe.com/api/charges/object) and [delivery ordering](https://docs.stripe.com/webhooks).

**R3 · Credit issuance has competing paths.** A draft exposes Send and Issue (`F/features/invoices/InvoiceDetailPage.tsx:125-162`). Generic send can set SENT without crediting the source (`J/invoice/InvoiceStatus.java:48-50`, `J/invoice/InvoiceService.java:457-472`), while tax reporting counts that note (`J/reporting/InvoiceLineItemReportRepository.java:30-48`). A public GET can then set VIEWED (`J/invoice/PublicInvoiceController.java:67-73`). Generic create accepts the document type and generic edit can change customer/currency (`J/invoice/InvoiceService.java:160-175`, `J/invoice/InvoiceService.java:192-203`). Issue checks note state before locking only the source and adds the amount without matching currency or customer (`J/invoice/InvoiceService.java:405-430`). Restrict creation and sending, lock and recheck both documents in fixed order, enforce tenant/customer/currency equality and eligible source state. Add a concurrent same-note test alongside the sequential one (`T/invoice/InvoiceServiceCreditNoteTest.java:195-202`).

### High · address before public write access

**R4 · Cache survives identity changes.** One QueryClient with 30-second freshness (`F/App.tsx:10-27`) holds keys without identity (`F/hooks/useDashboard.ts:4-5`, `F/hooks/useTenant.ts:11-14`, `F/hooks/useInvoices.ts:31-46`). Logout navigates within the SPA and clears auth (`F/components/layout/AppShell.tsx:22-29`, `F/store/authStore.ts:43-48`). A quick login as another user could display the prior user's data. Test same-tab A → logout → B, including late A responses. Cancel outstanding work and isolate the entire client per session. Also invalidate dependent dashboard and audit queries on mutations and relevant pushes (`F/hooks/useInvoices.ts:147-152`, `F/hooks/useAudit.ts:6`, `F/hooks/useNotificationSocket.ts:33-38`). See [OWASP tenant isolation guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html).

**R5 · Fresh detail may fail.** The service returns an entity after a read transaction (`J/invoice/InvoiceService.java:155-158`, `J/invoice/InvoiceService.java:652-654`). Detail lookup lacks explicit eager loading (`J/invoice/InvoiceRepository.java:21`), lines are lazy (`J/invoice/Invoice.java:124-126`), and open-in-view is off (`R/application.yml:18`). The controller then maps the collection (`J/invoice/InvoiceController.java:75-78`, `J/invoice/dto/InvoiceResponse.java:69`). **UNVERIFIED** detached collection failure. Test HTTP create → separate authenticated GET → send → GET with a line and no enclosing test transaction. Map within the service transaction or fetch the necessary projection explicitly.

**R6 · Credential authority and deployment defaults.** The API key request accepts the full role enum including OWNER (`J/apikey/dto/ApiKeyRequest.java:8-10`, `J/user/Role.java:3-6`). Owner/admin creation stores it unchanged and authentication trusts it (`J/apikey/ApiKeyController.java:26-48`, `J/apikey/ApiKeyService.java:52-69`, `J/apikey/ApiKeyAuthenticationFilter.java:57-65`). This contradicts `docs/integrations.md:15-18`. Actual ownership transfer also checks the actor (`J/user/UserService.java:146-152`). Constrain key roles, define deactivation behavior and test denial. Reject fallback signing secrets outside dev/test (`R/application.yml:96-101`, `docker/docker-compose.yml:51-61`, `J/auth/jwt/JwtService.java:39-47`). Isolate demo data, internal ports and outbound traffic.

**R7 · Crash windows and untrusted destinations.** Flow D has a durable pending table but the business commit can succeed before enqueue. A crash after receiver success and before batch commit can duplicate deliveries. There is no stable event ID in the payload (`J/webhook/WebhookService.java:128-138`) or worker claim in the scan (`J/webhook/WebhookDeliveryRepository.java:14-17`). DNS rechecking retains a rebinding window (`J/webhook/WebhookUrlValidator.java:34-36`). Store delivery intent with the business change, give receivers a stable ID, lease small batches, cap timeouts, require explicit 2xx and restrict egress. Mail can leave before commit (`J/invoice/InvoiceService.java:457-472`, `J/invoice/InvoiceService.java:539-547`). Notification creation has a separate post-commit loss window (flow B). Address each transport explicitly. See [transactional outbox trade-offs](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html).

**R8 · Delivery and configuration.** H1 blocks a clean image and H2 leaves a placeholder origin. `F/hooks/useNotificationSocket.ts:11-30` reads the API URL despite `frontend/.env.example:2`. QR and invitations derive their origin from OAuth success while checkout uses the public base (`J/pdf/InvoicePdfGenerator.java:442-448`, `J/user/UserService.java:219-224`, `J/stripe/StripeCheckoutService.java:183-189`). Track a reviewed lock, freeze both installations, test both images on PRs and exercise real HTTPS routing, writable app volumes and generated links.

**R9 · Session lifecycle.** Refresh reads by hash then saves revocation with no visible version or locking predicate (`J/auth/RefreshToken.java:13-34`, `J/auth/RefreshTokenRepository.java:13-20`, flow A). Concurrent rotations require a one-winner IT and conditional consume. Local refresh checks active status. The custom OAuth lookup and success path lack an equivalent explicit active check (`J/auth/oauth2/CustomOAuth2UserService.java:54-68`, `J/auth/oauth2/OAuth2AuthenticationSuccessHandler.java:55-65`). Invalid STOMP tokens leave an anonymous connection and non-CONNECT frames pass through this interceptor (`T/config/StompAuthChannelInterceptorTest.java:50-81`). Require destination authorization and negative browser tests. See [Spring message security](https://docs.spring.io/spring-security/reference/servlet/integrations/websocket.html) and [RFC 9700, section 4.14](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14).

### Medium · before broader usage

**R10 · Independent writers.** Overdue processing loads selected IDs and assigns status without a second guard (`J/invoice/InvoiceService.java:616-629`). Public GET mutates on access (flow B), which can count automated views. Concurrent scheduled generators lack an explicit run claim (`J/recurring/RecurringInvoiceRepository.java:18-25`, flow C). Use guarded updates, scoped reads, one scheduler until run uniqueness exists, and a separate explicit view signal. Compare races against the payment lock in `J/payment/PaymentService.java:312-317`.

**R11 · Preview and reporting semantics.** Two 0.05 lines at 10% tax give 0.12 server-side versus 0.11 from the unrounded JS computation (`J/invoice/InvoiceCalculator.java:31-38`, `F/features/invoices/InvoiceFormPage.tsx:372-392`). Invoice CSV ignores credit and payment export filters by original payment date then includes all its reversals (`J/reporting/ExportService.java:82-84`, `J/reporting/ExportService.java:106-134`). Add shared decimal fixtures or a server preview, enforce an explicit wire format, and distinguish cash movements by date from payment cohorts.

**R12 · Interaction and localization.** Structural comparison of `F/i18n/locales/en.json:1-573`, `F/i18n/locales/de.json:1-573` and `F/i18n/locales/fr.json:1-573` found 425 leaf paths each with matching interpolation names. `R/messages.properties:1-36`, `R/messages_de.properties:1-35` and `R/messages_fr.properties:1-35` share 33 keys. This does not establish translation quality. The public tax label requests a key absent from all SPA locales (`F/features/public/PublicInvoicePage.tsx:234-235`, `rg '"pdf"|"taxId"' frontend/src/i18n/locales`). The modal handles Escape but hardcodes Close and has no focus containment/restoration in `F/components/Modal.tsx:23-74`. Add key usage checks and exercise keyboard navigation and focus return in all three languages.

### Low · isolated maintenance

**R13 · Defaults and naming.** New forms explicitly submit USD and classic, overriding server fallbacks (`F/features/invoices/InvoiceFormPage.tsx:91-96`, `F/features/invoices/InvoiceFormPage.tsx:138-143`, `J/invoice/InvoiceService.java:673-686`). The PDF title special-cases only estimates (`J/pdf/InvoicePdfGenerator.java:293-295`). Seed from tenant defaults and test labels, files and URLs across all document types.

## 9. Version drift

Manifest ranges describe allowed versions. Exact installs in other environments are **UNVERIFIED**. The latest stable column reports the upstream release or stable line visible on **2026-12-18**, excluding previews. Upgrade risk is an engineering estimate. This is a scoped inventory of key runtime, build and contract dependencies.

| Component | Current declaration | Latest stable observed and source | Upgrade risk and first check |
|---|---|---|---|
| Spring Boot | 3.4.0 `backend/gradle/libs.versions.toml:3` | [4.2.0](https://docs.spring.io/spring-boot/spring-projects.html) | High. Reboot migrations, security and serialization together. |
| springdoc | 2.7.0 `backend/gradle/libs.versions.toml:5` | [3.3.0](https://springdoc.org/) | High. Couple to the Boot compatibility matrix and diff schemas. |
| Java | 21 `backend/build.gradle:13` | [27 GA, 25 LTS](https://www.oracle.com/java/technologies/downloads/) | Medium. Align toolchain, CI and runtime image. |
| Gradle | 8.10 `backend/gradle/wrapper/gradle-wrapper.properties:3` | [9.9.4](https://docs.gradle.org/current/release-notes.html) | Medium. Validate plugins and `docker/Dockerfile.backend:4-14` together. |
| Testcontainers Java | 1.20.4 `backend/gradle/libs.versions.toml:26` | [2.0.5](https://github.com/testcontainers/testcontainers-java/releases/tag/2.0.5) | Medium. Check module coordinates and unskipped ITs. |
| PostgreSQL | 16 Alpine `docker/docker-compose.yml:3` | [19](https://www.postgresql.org/about/news/postgresql-19-released-3449/) | High. Test backup/restore, migration and native queries. |
| Redis | 7 Alpine `docker/docker-compose.yml:21` | [8.12.2](https://github.com/redis/redis/releases/tag/8.12.2) | Medium. Verify TTL and failure handling. |
| iText | 9.0.0 `backend/gradle/libs.versions.toml:11` | [9.8.2](https://github.com/itext/itext-java/releases/tag/9.8.2) | Medium. Compare layout and QR fixtures. |
| Stripe Java | 33.1.1 `backend/gradle/libs.versions.toml:23` | [34.1.0](https://github.com/stripe/stripe-java/releases/tag/v34.1.0) | High. Replay signed fixture corpus before switching. |
| Node | 22 `.github/workflows/ci-frontend.yml:42` | [26 LTS](https://nodejs.org/en/about/previous-releases) | Medium. Check build and container together. |
| pnpm | 10.18.2 `frontend/package.json:63` | [12.x releases](https://github.com/pnpm/pnpm/releases). **VERIFY** exact patch, the [latest redirect](https://github.com/pnpm/pnpm/releases/latest) differed from the list. | Medium. Repair the current lock before changing format. |
| React | ^19.0.0 `frontend/package.json:28` | [19.3 line](https://react.dev/versions) | Low to medium. Verify peer dependencies and effects. |
| React Router | ^6.28.1 react-router-dom `frontend/package.json:32` | [8.5.5 router](https://reactrouter.com/changelog) | High. Check package surface, protected routes and redirects through intermediate major. |
| Zod | ^3.24.1 `frontend/package.json:36` | [4.6.7](https://github.com/colinhacks/zod/releases/tag/v4.6.7) | Medium. Check form resolver and error paths. |
| TypeScript | ^5.8.0 `frontend/package.json:58` | [7.1](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/) | High. Test project references, lint and generated declarations. |
| Vite | ^6.0.7 `frontend/package.json:60` | [8.4.4](https://github.com/vitejs/vite/releases/tag/v8.4.4) | High. Test SockJS global shim and Tailwind (`frontend/vite.config.ts:6-20`). |
| Vitest | ^3.0.0 `frontend/package.json:61` | [5.1.2](https://github.com/vitest-dev/vitest/releases/tag/v5.1.2) | Medium. Check jsdom and mock behavior. |

## 10. Hypothesis verdicts

| ID | Verdict | Basis |
|---|---|---|
| H1 | **CONFIRMED** | `git ls-files frontend/pnpm-lock.yaml` returns nothing, `git check-ignore -v frontend/pnpm-lock.yaml` points to `.gitignore:27`, while `ls frontend/pnpm-lock.yaml` finds a local file. Removal was intentional (`git show -s --format=%B 5c7beba`). Plain install in the first job cannot supply the separate checkout (`.github/workflows/ci-frontend.yml:39-48`, `.github/workflows/ci-frontend.yml:62-77`). `docker/Dockerfile.frontend:9-11` needs a frozen install. A clean image build cannot satisfy it under [pnpm 10 install rules](https://pnpm.io/10.x/cli/install). Actual CI logs **UNVERIFIED**. |
| H2 | **PARTIAL** | The image uses example origins (`.github/workflows/ci-frontend.yml:98-110`) and workflows stop at GHCR (section 2). External deployment absence is **UNVERIFIED**. |
| H3 | **CONFIRMED** | PR.4 remains next (`P/2026-07-23-production-readiness.md:49-53`), with no tracked implementation in section 7 searches or matching commit subjects (`git log --oneline -i -E --grep='playwright\|e2e'`). Off-tree attempts **UNVERIFIED**. |
| H4 | **PARTIAL** | `docs/spec-alignment.md:21-24` reports no live handshake at that time. Flow B and unit tests demonstrate wiring. Subsequent live execution **UNVERIFIED**. |
| H5 | **CONFIRMED** | Application enforcement and ordinary tenant queries (`J/tenant/TenantContext.java:15-37`, `J/invoice/InvoiceRepository.java:21-43`), no RLS in shipped migrations (section 7). Global token resolution, user-only notifications (`J/notification/NotificationRepository.java:15-23`), derived-ID lookups (`J/reporting/ExportService.java:165-172`) and sweeps are exceptions to literal per-query scoping. No live DB policy claim. |
| H6 | **CONFIRMED** | `R/application.yml:113-115`, `J/tenant/LogoStorage.java:36-72` and `J/invoice/InvoiceService.java:112-124` use local files. PDFs regenerate, logos require shared persistence for consistent replicas. See section 2 for missing volume. |
| H7 | **CONFIRMED** | No reset, local registration verification, MFA or passkey flow found (section 7 search, `J/auth/AuthController.java:45-89`, `F/router.tsx:34-68`). Invitation acceptance is separate (`J/user/PublicInviteController.java:19-40`). |
| H8 | **PARTIAL** | In-process effects and no atomic business outbox, yet a durable webhook retry table exists (`D/0023-webhook.yaml:51-121`). See flows B–D and R7 for crash behavior. |
| H9 | **CONFIRMED** | `R/application.yml:71-86` exposes health, info and metrics. Health/info are allowlisted, metrics require authentication (`J/config/SecurityConfig.java:35-53`, `J/config/SecurityConfig.java:100-104`). No tracked tracing integration (section 7). An externally attached agent is **UNVERIFIED**. |
| H10 | **CONFIRMED** | Both tiers trail upstream major lines in section 9. Version distance alone does not establish an exploitable issue or a need for a wholesale migration. |

## 11. Documentation drift

- `README.md:10-11` names iText 7 and Mailhog. See the catalog in section 9 and Mailpit at `docker/docker-compose.yml:31-41`. `docs/spec-alignment.md:31` stops at 0013. See section 4.
- `docs/technical-analysis.md:240-255` predates the suites, UI work, role guards and sweeps in sections 3–7. `docs/technical-analysis.md:263-275` also lists unused infrastructure. Flows A and B, the tenant controller and Redis service supersede those claims. `git ls-files 'backend/storage/*'` returns no tracked artifacts at this revision.
- `P/2026-07-11-phase2-product-features.md:31-49` leaves dashboard, duplicate and catalog unchecked despite `P/2026-07-11-phase2-product-features.md:101-114`, `git log --oneline` entries 8b1e168, 180564e, 027a44a, 4af0156 and 1c87b5c, and the module map. Estimate wording changed again in `git show -s --format=%B 0313870` and `R/messages.properties:33-36`.
- `P/2026-07-23-stripe-revenue-loop.md:61-76` leaves ST.1–3 unchecked despite `git show -s --format=%B fa2cccd`, flow B and `docs/stripe-setup.md:7-39`. That setup guide lists only two events at lines 41–48, adds refund/dispute at 91–96 and incorrectly calls credits absent at 97–98. The reversal plan includes dispute closure (`P/2026-07-27-payment-reversals.md:35-45`), absent from `J/stripe/StripeWebhookService.java:51-55`.
- `P/2026-07-27-credit-notes.md:22-25` and `P/2026-07-27-credit-notes.md:49-63` promise net balance and issue-on-send. R1 and R3 show the implementation gaps. `docs/integrations.md:55-57` lists an extra 32-minute delay (flow D).

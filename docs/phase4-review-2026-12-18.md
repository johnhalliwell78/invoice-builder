# Phase 4 · review and regression record

**18 December 2026** · [Plan](superpowers/plans/2026-12-18-phase4-roadmap.md) · [Initial verification](phase4-evidence.md) · [Local demo](demo.md)

Reviewed the tracked and untracked implementation on top of `497ad6615342fc9e34be7000bf59ae0e25ddfc9c`. The initial working tree was preserved for comparison. The tests below include failures reproduced before each correction. Refresh rotation, several payment and currency conversions, and PDF currency fallback already existed in the base application. The findings describe the behavior of the combined release.

P1 covers incorrect ledger entries, unsafe collection prompts, and account boundary failures. P2 covers incorrect projections, stale actions, and missing verification. P3 covers diagnostics when the existing transaction already prevented a bad write.

## P4.0 · Build, CI and demo

**P2 · A skipped integration suite produced a green Gradle task.** A disposable JUnit suite with one disabled integration test reported one skipped case and exit 0. [The CI check](../backend/scripts/check-integration-results.py) matches each `*IT.java` source to its Gradle report. The same skipped XML and a missing report now each produce exit 1. Local Gradle keeps its existing behavior without Docker.

The smoke test uses a fresh detail GET, a separate recipient browser context and a single Mailpit message containing a PDF. The local demo has a separate database, one read-only recipient and no collection. No public deployment ran.

## P4.1 · Session ownership

| Priority and test | Reproduction before correction | Correction and expected behavior |
|---|---|---|
| P1 · [RefreshRotationIT](../backend/src/test/java/com/invoicebuilder/it/RefreshRotationIT.java) | Hold the PostgreSQL row, start two refresh transactions using one cookie and wait for both locks. Both succeeded. | The first read takes a write lock. Consume and replace in one transaction. One success, one invalid refresh and one active successor. |
| P1 · [Two tabs](../frontend/e2e/invoice.spec.ts) | A stale owner and the newer account's cookie produced 204 for logout and 200 for refresh. | Reject mismatched bearer or expected user with 401 and no cookie update. Reloading B after A signs out still displays B. The identity hint can only veto the cookie's owner. Anonymous bootstrap stays cookie-based. |
| P1 · [Queued mutation and payment retry](../frontend/src/SessionBoundary.test.tsx) | Switch from A to B before the queued create starts. A's payload used B's bearer token. Separately, release a refresh after sign-out starts and the client dispatched a second payment POST. | Bind each mutation to its initiating session and retire the session immediately on logout. Test assertions cover dispatch, a pending invalidation and delayed completion. The retry test measured HTTP dispatches only. |
| P1 · [Notifications](../frontend/src/hooks/useNotificationSocket.test.tsx) and [errors](../frontend/src/SessionBoundary.test.tsx) | Deliver a socket frame between account switch and effect cleanup, or finish A's failed payment in B. An invoice number and payment figures could appear in B. | Check ownership at frame delivery, ignore stale errors and keep legitimate errors for the current account. |
| P2 · [Authentication forms](../frontend/src/SessionBoundary.test.tsx) | A delayed logout or OAuth response cleared B. An unverified callback token temporarily paired with A. Switching invitation URLs in the SPA retained a password or an earlier lookup. | Scope callback tokens to the profile request, discard retired completions and remount the invitation form per token. Failed server logout warns the user. |

The browser serializes operations on the shared refresh cookie with Web Locks where available. Browsers without that API still use session and server ownership checks. Concurrent cookie changes on those browsers and live OAuth redirects remain unverified.

## P4.2 · Monetary wire contract

**P2 · The client accepted an out-of-range balance and returned numbers where TypeScript promised strings.** A synthetic `9999999999999999.01` passed the public parser. A numeric `amountPaid` of `0.01` stayed numeric. [The parser tests](../frontend/src/api/invoices.test.ts) now enforce 13 integer digits and up to two fractional digits. The three new balances still require strings. Legacy money and quantity fields are normalized on receipt. Quantities can have three fractional digits. Receipt and reversal precision is checked before refund arithmetic. No breaking change to the legacy JSON format was required.

## P4.3 · Cash, credit, reminders and checkout

| Priority and test | Reproduction before correction | Correction and expected behavior |
|---|---|---|
| P1 · [MoneyUnitsTest](../backend/src/test/java/com/invoicebuilder/stripe/MoneyUnitsTest.java) | Five UGX encoded as 5. Fractional ISK passed validation. | [Stripe's currency rules](https://docs.stripe.com/currencies#special-cases) require 500 for five whole units of either currency. Validate both directions and reject unrepresentable inputs, including a third nonzero decimal beyond ledger precision. |
| P1 · [InvoiceSettlementIT](../backend/src/test/java/com/invoicebuilder/it/InvoiceSettlementIT.java) | Fully credit an invoice, then capture €100. Overpayment showed €100 but the paid-invoice projection had no cash row. | Set the cash settlement timestamp on the first late receipt. Reversing all cash restores the credit-only state. Report series still group net cash on paid invoices by settlement month. |
| P1 · [InvoiceDeliveryIT](../backend/src/test/java/com/invoicebuilder/it/InvoiceDeliveryIT.java) | Keep a €25 settlement uncommitted while resending. The mail mock was called with the earlier invoice. | Lock before manual resend, recheck status after the payment commits, and produce no email or reminder entry. |
| P2 · [Overdue sweep](../backend/src/test/java/com/invoicebuilder/invoice/InvoiceServiceOverdueTest.java) | A zero-total SENT invoice and a VIEWED invoice covered by €20 credit and €5 cash each triggered a reminder. | Recheck net debt under the invoice lock. Both remain untouched. |
| P2 · [Checkout](../backend/src/test/java/com/invoicebuilder/stripe/StripeCheckoutServiceTest.java) | A mocked open session expired one second earlier, or a creation replay referred to an already expired live session. A stale URL could be returned. | Validate status, expiry and identity. Recheck the payable amount after provider I/O. |
| P2 · [Invoice workflow](../frontend/src/features/invoices/InvoiceWorkflow.test.tsx) and [PDF](../backend/src/test/java/com/invoicebuilder/pdf/InvoicePdfGeneratorBrandingTest.java) | Cancelled invoices hid late receipts. A JPY fraction displayed as zero. A German PDF labelled an unknown `ZZZ` total as €119. An invalid `1?!` currency was persisted and crashed browser formatting. | Show excess cash, preserve nonzero fractions and keep unknown codes explicit. Require three ASCII letters on new invoice and tenant input. [HTTP tests](../backend/src/test/java/com/invoicebuilder/it/InvoiceHttpIT.java) verify rejection before persistence. |

The preview endpoint takes line items and a discount. Currency is outside that request contract. The separate create and edit requests validate currency.

## P4.4 · Keyboard usability

**P2 · Shift+Tab chose a hidden control.** [The modal test](../frontend/src/components/Modal.test.tsx) adds an action inside a CSS-hidden container after the last usable input. The focus loop now excludes hidden ancestors. The browser test also exercises sending by keyboard, Escape, trigger restoration, accessibility scans and mobile recipient layout.

## P4.5 · Webhook accounting and refund actions

| Priority and test | Reproduction before correction | Correction and expected behavior |
|---|---|---|
| P1 · [StripeRefundIT](../backend/src/test/java/com/invoicebuilder/stripe/StripeRefundIT.java) | Two signed synthetic deliveries for one €100 session, first missing an intent and then including it, booked €200. A historical session-only receipt reproduced the duplicate. | Require the PaymentIntent. Return RETRY for incomplete identification or a historical session-only match. A concurrent completion and async success book one receipt. |
| P2 · [StripeWebhookServiceTest](../backend/src/test/java/com/invoicebuilder/stripe/StripeWebhookServiceTest.java) | Async success with missing payment status was acknowledged without a booking. | Return RETRY for ambiguous success or unrepresentable currency units. A normal unpaid completion can still await async settlement. |
| P3 · [Refund rollback](../backend/src/test/java/com/invoicebuilder/stripe/StripeRefundIT.java) | Against €100, dispute €30, refund €20, then report cumulative €70.01. The ledger correctly blocked excess but the caller got an unexpected rollback exception. | Return RETRY while rolling back the event and attempted reversal together. A valid redelivery can succeed. |
| P1 · [Payment and refund dialogs](../frontend/src/features/invoices/InvoiceWorkflow.test.tsx) | Navigation kept invoice A's payment dialog on B. A reversal history failure offered the full receipt. A large receipt less a large reversal and 25 one-cent entries showed 0.76 instead of 0.75. | Key document state by invoice, require loaded history and sum integer cents. Server limits still apply. |
| P1 · [Public checkout](../frontend/src/features/public/PublicInvoicePage.test.tsx) | Pay reappeared after a success redirect with no marker, or after unrelated cash rose from 19 to 20 while 99 remained due. A delayed checkout redirected after navigation. A damaged marker could crash rendering. | Restore pending state on success, handle unavailable storage, ignore retired requests and keep Pay suppressed until settlement, closure or cancellation. These tests establish a prompt to pay again, without proof of a second provider charge. |

## P4.6 · Draft integrity

**P2 · Stale defaults and invalid prices.** [Form tests](../frontend/src/features/invoices/InvoiceWorkflow.test.tsx) reproduced a selected GBP changing to CAD, a pristine draft keeping 100.00 after the server returned 20.00 and a submitted unit price of 1.005. Refresh only a pristine form from a genuinely new source. Keep focus as a typed value passes through its original value. Preview and submit share precision checks, including negative lines and quantity 0.001. The server still calculates totals.

## P4.7 · Recipient rendering

**P2 · A hidden balance counted as rendered.** The [Chromium sampler](../frontend/e2e/invoice.spec.ts) marked both `visibility:hidden` and `opacity:0` with the original height-only check. Repeating the probe with those styles and `display:none` now produces no mark. A visible balance still produces one. The timing starts at navigation and requires the correct text, visibility and positive dimensions. This is a controlled local measurement.

## Final verification

| Local command or check | Observed result |
|---|---|
| `cd backend && ./gradlew --offline check && python3 scripts/check-integration-results.py` | 249 tests across 45 classes, including 38 integration tests in 11 suites. Zero failures, errors or skips. JaCoCo ran. |
| Repeat the five transaction suites below twice with Docker available | 23 cases per run. Both repeats passed with zero skips. Included simultaneous cash and credit, two attempts to issue a credit, two manual receipts, duplicate asynchronous completion, refund and dispute interleavings, refresh and reminder races. |
| `cd frontend && corepack pnpm lint && corepack pnpm type-check && corepack pnpm test:run && corepack pnpm build` | Passed. 101 tests in 18 files. The English, German and French catalogs also matched across 433 keys and their interpolation variables. |
| Rebuild `docker/compose.e2e.yml`, run `corepack pnpm contract:check` and `corepack pnpm e2e` in `frontend/` | Contract unchanged. All six Chromium scenarios passed. Chromium 161.0.8219.4 measured 371, 372, 382, 384 and 372 ms. Median 372 ms against a 1,200 ms ceiling. |
| `./docker/demo/local.sh start` and `./docker/demo/local.sh check` | HTTPS, assets, route restrictions and the €80 fixture passed. Chromium checked English at 1280 and 390 px, German and French at 390 px. Each page made one public invoice GET. No payment button, horizontal overflow or console errors appeared. |

To repeat the database checks from `backend/`, run the following with a populated Gradle cache.

```sh
./gradlew --offline test --rerun \
  --tests '*RefreshRotationIT' --tests '*InvoiceDeliveryIT' \
  --tests '*PaymentConcurrencyIT' --tests '*InvoiceSettlementIT' --tests '*StripeRefundIT'
```

Run the XML completeness check after the full suite. Targeted Gradle runs replace the reports with a subset.

## Limits before live collection

- Signed fixtures and mocked Checkout responses exercise edge cases deliberately. They do not establish that Stripe delivered these events or charged any customer twice. No live checkout, refund, OAuth provider or hosted CI run was attempted.
- Before enabling live payments, reconcile historical session-only receipts (`cs_`), UGX amounts, previously acknowledged refunds and outstanding provider URLs. No historical data was rewritten. A RETRY for a legacy receipt needs reconciliation before it can clear.
- Pending public payment state remains local to the tab. A stalled webhook can keep Pay hidden while debt is outstanding. The provider can still honor a previously distributed URL. The server checks the current balance before returning a URL.
- The reminder flow keeps its database lock through mail delivery. The test covers settlement ordering with a mock transport. Slow mail providers and transaction failure after delivery remain operational risks.
- The demo remains local and uses synthetic data only. The checks do not establish production latency, browser compatibility outside the exercised Chromium builds, or assistive technology behavior beyond the automated checks.

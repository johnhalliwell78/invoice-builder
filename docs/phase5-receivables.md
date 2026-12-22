# Phase 5 · Which invoices need attention today?

**Approved scope · 18 December 2026** · [Local implementation and verification](phase5-evidence.md) · [Implementation plan](superpowers/plans/2026-12-18-phase5-roadmap.md) · [Phase 4 review](phase4-review-2026-12-18.md)

An operator opens **Receivables**, sees how much is past due in each currency and opens the oldest invoice with its cash, credits and reminder history. After a payment the row leaves the queue. If a refund reopens the debt, the row comes back with the correct age. When the automatic reminder service is enabled, a mail outage must leave an inspectable record without blocking payment.

## Why start here

| Candidate | What a user gains | Decision |
|---|---|---|
| Receivables and automatic reminders | Prioritize a day's follow-up and see what happened when mail failed | **Next 80 hours.** Builds on the existing settlement rules and resolves a known lock held during mail delivery. |
| Bank statement reconciliation | Match a statement line to a receipt and investigate missing payments | Next candidate. Importing money requires a durable deduplication key, a review workflow and explicit posting permissions. Start with read-only matching. |
| New client framework or cloud migration | Another delivery platform | Revisit when a second client or hosted workload has a real owner. The current product needs neither a second SPA nor a public endpoint to demonstrate this workflow. |

### Evidence from the Phase 4 working tree

Paths below use `J` for `backend/src/main/java/com/invoicebuilder`, `F` for `frontend/src` and `R` for `backend/src/main/resources`. References were checked on the local Phase 4 changes over `497ad66`.

- `J/invoice/InvoiceRepository.java:42–59` filters the existing list by issue date. `F/features/invoices/InvoiceListPage.tsx:29–45` stores filters in component state. A bookmarked list of invoices 31–60 days past due needs a distinct query.
- `J/dashboard/DashboardService.java:67–86` derives overdue amounts from status. `J/invoice/OverdueSweeper.java:37–45` runs at 03:15 UTC. For a bill due yesterday the tile can lag the calendar. `J/config/ClockConfig.java:10–14` supplies a UTC clock.
- `J/invoice/Invoice.java:252–265` defines debt and excess. `J/payment/PaymentService.java:311–317` can reopen a paid invoice directly into OVERDUE. `F/features/invoices/InvoiceDetailPage.tsx:54–56,245–262,370–391` already supports the operator actions and history.
- `J/invoice/InvoiceService.java:639–677` sends automatic reminders inside a transaction spanning a tenant's candidates. A failed attempt leaves OVERDUE outside the next SENT/VIEWED scan. The [last review](phase4-review-2026-12-18.md#limits-before-live-collection) also records the cost of holding a lock through mail delivery.
- `F/lib/format.ts:1–30` coerces decimals to JavaScript numbers and displays dates in local time. A read-only probe in Node 24.23.0 with `TZ=America/Los_Angeles` produced **Dec 17** for `2026-12-18` and **$99,999,999,999,999.98** for `99999999999999.99`. Both become explicit acceptance tests.

## The week-six release

```text
Receivables                                    18 Dec 2026 UTC  [Refresh]
Currency [EUR ▾]    Customer [All ▾]                 Last refreshed 09:02 UTC
Open €90.00         Past due €50.00             Due today or later €40.00

[All 2]  [Current 1]  [1–30 0]  [31–60 1]  [61–90 0]  [91+ 0]

Invoice      Customer      Due date       Days late       Balance     Details
INV-101      Acme          17 Nov 2026           31        €50.00     [Open]
INV-102      Studio        18 Dec 2026            0        €40.00     [Open]

INV-101  ·  €100.00 face  −  €30.00 cash  −  €20.00 credit  =  €50.00 due
Last reminder 16 Dec 2026                           [Open invoice]
```

The wireframe uses synthetic data. The first two weeks deliver a clickable authenticated table. By week six, filters survive Back and reload, the detail view reuses existing payment and refund commands, and a changed balance refreshes both views. The read-only recipient demo remains isolated.

### Acceptance fixture

Use a fixed UTC date of 2026-12-18 for database tests. Browser tests create the same relative offsets from the API's UTC date.

| Invoice | Due date | Face | Net cash | Credit | Expected group |
|---|---|---:|---:|---:|---|
| A · VIEWED | Nov 17 | EUR 100 | EUR 30 | EUR 20 | 31–60, EUR 50 due |
| B · SENT | Dec 18 | EUR 40 | EUR 0 | EUR 0 | Current, EUR 40 due |
| C · SENT before the sweep | Dec 17 | USD 70 | USD 0 | USD 0 | 1–30, USD 70 due |
| D · CANCELLED, late cash | Dec 01 | EUR 25 | EUR 25 | EUR 0 | Excluded. Detail retains EUR 25 excess. |
| E · another tenant | Dec 01 | EUR 900 | EUR 0 | EUR 0 | Absent from rows, counts and totals |

1. Select EUR. Open debt is €90 and overdue debt €50. Selecting 31–60 shows A and €50 for that bucket. Currency-wide cards retain €90 and €50. USD remains a separate choice with $70 due.
2. Record €50 against A in invoice detail. Return to the queue. EUR open debt falls to €40 and overdue debt to €0.
3. Reverse €30 of that receipt. A returns with €30 overdue, €70 EUR open across A and B, and unchanged USD. No new credit or automated email results from the GET.
4. Repeat as another tenant and with a request delayed across sign-out. No earlier invoice label, selection, aggregate or transient error may appear.

## Engineering decisions

Official references below were consulted on 2026-12-18. See [implementation evidence](phase5-evidence.md) for dependency pins and measurements.

| Addition | Role and comparison |
|---|---|
| [TanStack Table v8](https://tanstack.com/table/v8/docs/guide/pagination) | Controlled server paging and [sorting](https://tanstack.com/table/v8/docs/guide/sorting) share URL state with React Router. Reuse TanStack Query for fetching. A hand-written table works for the first slice. Adopt the library when sorting, keyboard controls and column visibility land together. Retain semantic HTML. A 25-row page needs no virtualization. |
| PostgreSQL [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) and Spring worker | Store the automatic reminder intent beside the status change in the same commit. A direct Redis Streams or RabbitMQ publish introduces a separate write. The current workload has one consumer. [PostgreSQL 16 row claims](https://www.postgresql.org/docs/16/sql-select.html) allow independent workers to skip busy jobs. Restrict this technique to queue claims. |
| [Micrometer and Actuator](https://docs.spring.io/spring-boot/3.4/reference/actuator/metrics.html), [Prometheus](https://prometheus.io/docs/prometheus/latest/getting_started/) and [Grafana](https://grafana.com/docs/grafana/latest/administration/provisioning/) | Measure backlog and oldest pending age while mail is stalled. Logs alone require reconstructing queue state. Existing Actuator wiring in `backend/build.gradle:35` and `R/application.yml:71–75` gives a starting point. Keep the local stack opt-in. Distributed tracing can follow when work crosses more processes. |

## Decisions that affect product behavior

- Age is measured in UTC calendar days. Today belongs to Current. Monetary dashboard tiles follow this rule. Workflow status counts keep their existing meaning. Historical aging reports would require historical balances.
- Automatic reminders in the new opt-in mode contain a localized live link with no amount or PDF. A payment can still commit after the final eligibility check. A link lets the recipient see the updated balance. Initial sends and manual resends retain their existing attachments and behavior.
- The product records transport acceptance separately from final delivery. If acceptance is uncertain, an operator investigates. An automatic retry could create a duplicate message.
- Use only synthetic accounts and Mailpit. The additional local hosting and API budget is **US$0/month** on the existing machine. No new subscriptions, public domain, paid AI or hosting are assumed. Keep the existing US$20/month ceiling for any separately approved deployment.

## Expansion options after the 80 hours

These are independent estimates. Select one after observing users, performance and actual delivery failures.

| Priority and trigger | Product increment and stack | Estimate and exit test |
|---|---|---|
| 1 · Operators spend time matching bank exports | **Statement reconciliation preview.** Use a [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) to parse a sample CSV off the main thread. Compare exact reference, currency and decimal amount with scoped receipts. A server import adds retention and upload concerns. | 24–32 h. In a 10,000-row synthetic file, classify exact, ambiguous, duplicate and unmatched records. Cancel mid-parse. Neither raw rows nor money writes survive an account switch. Posting is a separate decision. |
| 2 · Multiple operators contact one customer | **Ownership and promises to pay.** Add a tenant-scoped assignment and an expiring follow-up date with an optimistic version check. Reuse STOMP invalidation. A local-only note cannot settle concurrent edits. | 20–28 h. Two simultaneous edits produce one accepted change and one visible conflict. A promise leaves invoice status and balances unchanged. |
| 3 · Queue failures span services | **Trace delivery.** Evaluate [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/) and a local trace viewer once metrics cannot explain latency. Compare with structured logs and a correlation ID first. | 12–16 h. Follow one synthetic handoff through claim, dispatch and result without logging email, tokens or invoice data. |
| 4 · A hosted sandbox is explicitly approved | **Reproducible infrastructure.** Extend the [deployment guide](demo.md) with Terraform for a disposable environment. Compare provisioning time, teardown and monthly spend against manual Compose. | 16–24 h plus separately verified running costs. Rebuild and destroy a synthetic environment under the approved cap. No deployment is scheduled. |

Defer Angular until a distinct client has independent UI requirements. An AI suggestion feature would first need an anonymized evaluation set, a human approval step and a measured advantage over deterministic matching. Keep all ledger decisions deterministic.

# Phase 7 · Protecting draft edits across tabs

**19 December 2026 · Direction A selected.** [Delivery and verification](../../phase7-evidence.md) · [Working-tree evidence](../../codebase-snapshot-2026-12-19.md) · [Phase 6 results](../../phase6-evidence.md#final-results) · [Contributor guide](../../../AGENTS.md)

**Goal** — Two people can correct the same draft without silently losing either person's work. An issuer can see which version will be sent, deleted or applied as credit. A conflict must leave the last saved amounts intact until a person explicitly reviews and saves a new version.

**Quick links** — [Week-by-week schedule](#ten-week-plan) · [Two-tab demo](#acceptance-story) · [API contract](#2-match-the-version-the-person-saw) · [Milestones](#milestones-and-acceptance-tests) · [Checks](#verification-and-recovery)

**Budget** — One developer, 8 focused hours a week for 10 weeks. A two-tab demonstration at 16 hours, a complete manual workflow at 48 hours, up to 24 hours of optional improvements and 8 hours reserved for release checks and fixes. All exercises use synthetic data on loopback. Added paid services budgeted at **US$0/month**.

**Decision** — Deliver A on the disposable local stack. The four write operations require a coordinated upgrade of issuer clients, API key integrations and the backend. [Migration notes](../../integrations.md#draft-writes-with-an-api-key-or-bearer-token) cover the breaking change. Writers outside this repository remain unverified.

The schedule and file references below record the design at approval. The [release record](../../phase7-evidence.md) describes the final implementation, test results and local rollback. The 80-hour allocation is a planning estimate.

## Approaches

| Direction | Operator outcome and milestones | Feature and stack investment | Budget and deciding risk |
|---|---|---|---|
| **A · Safe draft editing** (recommended) | Detect a stale save → guard Send, Delete and Issue → compare both versions → optionally save after a pause | PostgreSQL revision, Spring preconditions, typed React state machine with XState v5, model and browser tests | 48 h core + 24 h optional + 8 h reserve. Existing writers must adopt the precondition. We can reproduce the scenario locally with one account and two tabs. |
| **B · Shared collections queue** | Assign open balances → record a promised date and next action → reconcile two agents' updates → refresh when a payment arrives | Spring JPA versioned follow-up record, shared receivables query, existing STOMP channel with authoritative refetch and a React worklist | Estimate 64–72 h + 8 h reserve. No suppression of reminders. Requires agreed write roles, departed-owner handling, tenant-scoped assignment and proof that duplicate outreach is common. Stronger when a real team shares the queue. |
| **C · Branded PDF templates** | Model a limited template → preview with sample data → render a PDF in a separate Node/Chromium worker → compare output, fonts and page breaks against both current templates | Isolated TypeScript renderer and [Playwright print pipeline](https://playwright.dev/docs/api/class-page#page-pdf) compared with extending the existing Java renderer | Estimate 88–112 h + 8 h reserve for parity and isolation. A 32–40 h local preview prototype would leave delivery on a different renderer. No demonstrated demand for another runtime or evidence of a rendering bottleneck. |

Estimates include focused review and tests. All three can be explored locally with existing equipment and no paid API. There is no measured adoption data for these alternatives. See `J/receivables/ReceivablesResponse.java:10-36`, `F/hooks/useNotificationSocket.ts:20-54` and `J/pdf/InvoicePdfGenerator.java:44-80` for the starting points of B and C. Path prefixes follow the [snapshot](../../codebase-snapshot-2026-12-19.md#evidence-boundary).

### Why A first

The form already protects an unsaved field against background data (`F/features/invoices/InvoiceWorkflow.test.tsx:138-151`). The next request still sends an entire document (`F/features/invoices/InvoiceFormPage.tsx:173-195`). The write takes a tenant-scoped lock and replaces all lines (`J/invoice/InvoiceRepository.java:26-34`, `J/invoice/InvoiceService.java:196-228`). Two valid saves can therefore be serialized in the wrong order for the users. [Five findings](../../codebase-snapshot-2026-12-19.md#findings-ranked-for-the-next-local-feature) distinguish this prediction from observed runtime behavior.

This is a high-impact, testable gap in an existing workflow. A local reproduction needs neither bank data nor another provider. The user learns immediately whether their change was accepted. B becomes more compelling if the reproduction fails or duplicated collections work is substantiated. C needs a measured fidelity or throughput problem first. No feature from B or C is budgeted into A.

## Acceptance story

Start from the [local registration screen](http://127.0.0.1:15173/register) after bringing up the disposable stack. Use two pages in the same authenticated browser context, a separate issuer from a different tenant, and a clean anonymous recipient context. Inspect email only in [local Mailpit](http://127.0.0.1:18026). Repeat the core case with independent authenticated contexts for the same issuer. Use synthetic accounts and Mailpit only.

| Step | What happens | Required observation |
|---|---|---|
| 1 | Both editors open the same new EUR draft with two units at 50.00, 19% tax and no discount. | Both see 119.00 and revision `"0"`. |
| 2 | A changes the unit price to 60.00. B edits only Notes while still holding the original price. A saves first. | A sees 120.00 subtotal, 22.80 tax, 142.80 total and revision `"1"`. |
| 3 | B saves with revision `"0"`. | A stale request returns 409. A client that has already seen the change can stop locally. B's text survives. No second successful update or automatic retry. A fresh GET still shows 142.80. |
| 4 | B chooses the latest amounts and their local note, reviews the server preview and explicitly saves against `"1"`. | Revision `"2"` has B's note and 142.80. If A saved again, repeat review against that newer snapshot. No force option. |
| 5 | Try a Send opened before the correction, then reopen and confirm the current draft. | Stale Send creates no email, token or status change. The valid send produces one Mailpit message in this fixture. The anonymous recipient sees 142.80, no revision and no issuer requests. |
| 6 | Repeat with an estimate and a credit note. Try another tenant's ID with a syntactically valid revision. | Estimate uses Send. A stale Issue leaves the source balance unchanged. A valid Issue rechecks the current debt. Cross-tenant requests return the existing missing-document response. |

## Design and boundaries

### 1. Read a coherent snapshot

- Plan `L/0025-draft-revision.yaml` only if `L/db.changelog-master.yaml:50-51` still ends at `0024`. Add `invoice.draft_revision BIGINT NOT NULL DEFAULT 0` with a nonnegative constraint. Existing documents and **all** fresh drafts start at zero, including copies, estimates, conversions, credit notes and recurring drafts. Do not copy the source revision. No event-history table.
- Return a required `draftRevision` string from authenticated `InvoiceResponse`, including fresh write responses. It denotes accepted content replacements. Keep it unchanged on closing and on later payment events. Validate status independently. No new field on lists, public documents, webhooks, PDFs or exports. A list-initiated command must first show the authenticated detail.
- Fetch the authoritative detail and ordered lines in one tenant-scoped statement with a distinct parent and a left fetch join constrained by document and tenant. Two statements can see different committed states under [PostgreSQL Read Committed](https://www.postgresql.org/docs/16/transaction-iso.html#XACT-READ-COMMITTED). Prove snapshot consistency with distinct line markers, including a concurrent line-only edit. Keep the write lock query separate. Do not switch every invoice lookup to an eager collection fetch. `J/invoice/Invoice.java:116-135`, `J/invoice/InvoiceService.java:156-159,681-695`.
- Every accepted PUT increments the counter exactly once under the existing row lock, even a no-op or a description change with identical totals. Use checked integer arithmetic. Guard overflow before any mutation and surface a non-retryable error. Failed validation and rollback consume no revision. A timestamp may miss child changes. A generic entity `@Version` alone neither carries the user's read through an HTTP round trip nor defines this draft-only scope.

### 2. Match the version the person saw

Use one required `X-Draft-Revision` request header on these four authenticated operations, relative to `/api/v1/invoices/{id}`. Send the validated string as received. Do not accept a revision in the writable body or fall back to a fresh cache value. The frontend update signature becomes `updateInvoice(id, expectedRevision, payload)`. The other three actions also take the revision explicitly. Pass the validated value as a required argument through the controller into each service.

| Operation | Where the expected value comes from | Locked result |
|---|---|---|
| `PUT` | Initial form baseline or a later explicitly accepted baseline | Check editable state and revision before replacing anything. Recalculate server-side. Return the new revision and complete detail. |
| `DELETE` | Detail captured at confirmation | Delete only that editable version. Repeating after deletion returns missing. |
| `POST /send` | Detail captured at dialog open, including `skipEmail` calls | Check type, DRAFT and revision before status, public token, PDF, email, audit or notification. |
| `POST /issue-credit-note` | Credit note visible at the Issue action | Lock note, check type, status and revision, then lock source. Revalidate tenant, customer, currency, positive credit, eligibility and debt. No source mutation on conflict. |

**Errors** — Authenticate normally. Require exactly one canonical ASCII decimal header in the range 0 through 9223372036854775807. Reject empty, signed, fractional, padded, comma-joined, duplicate and overflow values with 400 `INVALID_DRAFT_REVISION`. Inspect all received values, including duplicates normalized by the HTTP stack. For otherwise valid input, use the current tenant lookup first, then type and state checks, then revision. Absent or foreign ID returns the same 404. Preserve existing 409 `INVOICE_NOT_EDITABLE` or `INVALID_STATE_TRANSITION` for closed drafts. A revision mismatch yields 409 `DRAFT_REVISION_CONFLICT`. A counter at maximum rejects PUT with 409 `DRAFT_REVISION_EXHAUSTED`. Use the existing problem code convention (`J/common/exception/ErrorCode.java:7-38`, `J/common/exception/GlobalExceptionHandler.java:94-102`). Include no submitted values or competing snapshot. The UI fetches current detail independently with the same identity.

**Why a dedicated header** — It works with the current empty DELETE, optional Send body and bodyless Issue. An [If-Match condition](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) using a strong ETag for the entire representation would have to cover status, balances and other fields that can change without a draft replacement. The new header describes one narrower condition. Allow it in `J/config/SecurityConfig.java:71-77`. Document required headers in OpenAPI and merge methods under each path in `frontend/scripts/generate-contract.mjs:25-36`. Regenerate only against a rebuilt local backend. Version checks apply equally to JWT and key clients.

**Local rollout** — The proposed scope is the disposable `invoice-e2e` project only. Use a fresh synthetic tenant with no third-party writer. Exercise both the bundled SPA and a synthetic API-key client. Once all in-tree writers are upgraded, enforce the header in this stack. No external client is needed to exercise the local release. Inventory all writers first. Start with an additive response and a client capable of carrying the rendered version. Release matching API, SPA, fixtures and reminder probe as one local change for each enforced group. An old tab must fail safely and offer a reload with a warning to preserve any unsaved work first. For any later deployment with unknown or incompatible consumers, defer rollout to that environment until a coordinated upgrade is agreed. A new endpoint alone leaves the old writer able to overwrite changes. No optional-header bypass, silent replay, mixed writers or public cutover.

**Side effects** — The email preview should echo the authenticated draft revision in `EmailPreviewResponse`. Key the query by document and captured revision. Reject late or mismatched previews, initialize the form only once per open and preserve typed overrides. If detail changes, disable the stale action, explain why and require a fresh review. An independent edit to customer or tenant defaults is outside this revision's guarantee. The existing Send calls email before commit (`J/invoice/InvoiceService.java:480-498,503-548`). This feature prevents starting a stale send. It cannot promise exactly-once SMTP delivery.


**Internal callers** — `J/recurring/RecurringInvoiceRunner.java:35-51` returns a new draft ID. `J/recurring/RecurringInvoiceService.java:173-203` sends separately. Pass the **creation** revision (zero by invariant) to the same guarded service. An intervening human edit leaves the draft for review, with no second schedule advance, extra draft or retry. Do not add an unguarded service overload. Duplicate and Make recurring create separate records (`J/invoice/InvoiceService.java:237-277`, `J/recurring/RecurringInvoiceService.java:84-127`). Keep their existing latest-at-request semantics, using the same coherent source snapshot for copied fields and lines. Neither command accepts unsaved form content. Resend, settlement, reminders, approval, conversion and anonymous access retain their present command contracts.

### 3. Give the form an explicit save lifecycle

**Session scope** — Preserve the existing per-tab identity model (`F/store/authStore.ts:16-43`, `F/App.tsx:32-45`, `F/api/client.ts:18-37,47-78`). Each editor retires as soon as its own tab observes a session change, credential loss or a mismatched refresh. Signing out of one tab does not forcibly clear another tab. The other tab may retain its own valid in-memory access token until it learns about the change. No browser-wide sign-out guarantee or shared store of drafts. A shared cookie must never turn A's pending save into B's request. Keep the two-account case in `E/invoice.spec.ts:185-207` and add a delayed editor mutation to that sequence.

Use React Hook Form for the current input, TanStack Query for server data and one editor actor keyed by **session generation, document ID and type** for the workflow. Keep a frozen base (accepted server values plus revision), a monotonic edit sequence and at most one immutable in-flight request. Keep comparison data only while needed. No global store of form content or second editable field tree. A request captures the current body, revision and edit sequence together **before** asynchronous validation or dispatch. If validation returns for an obsolete edit, discard that attempt. A later mutation may use only a revision belonging to the corresponding accepted baseline.

```mermaid
stateDiagram-v2
    [*] --> Loading
    Loading --> Clean: accepted editable snapshot
    Clean --> Dirty: local change
    Dirty --> Saving: valid explicit save
    Dirty --> Review: newer server draft
    Saving --> Clean: accepted and no later edits
    Saving --> Dirty: accepted with newer local edits
    Saving --> Dirty: validation failure
    Saving --> Review: stale revision
    Saving --> Uncertain: response lost
    Uncertain --> Review: current draft fetched
    Review --> Dirty: explicitly apply choices
    Review --> Clean: discard and accept latest
    Review --> Closed: sent or removed
    Closed --> [*]: leave
```

| Event | Required response |
|---|---|
| Late GET, focus or cache invalidation | Accept a newer clean snapshot atomically with its revision. Ignore older versions and superseded request generations. A known closed state wins over an equal-revision draft. While dirty or saving, never reset fields or silently attach the new revision. Hold a possible remote change until a pending save is resolved. |
| Double submit or typing during a save | One in-flight write per mounted editor. Suppress repeats. If the user typed during a successful save, advance the base to the acknowledged response, retain subsequent edits and stay on the form. Navigate on an explicit successful save only if nothing newer remains. |
| 400 or form validation | Highlight the relevant field or actionable error. Keep the draft dirty. Do not resubmit a validation failure until the user changes the input. An invalid or absent response revision disables writes. |
| 409 conflict | Stop timers. Get the latest detail through the authenticated query with a fresh request, bypassing stale cache. If this read fails, retain the input and offer Retry **read**. A second conflict repeats this process. |
| Timeout, ambiguous 5xx, connection lost after dispatch or malformed success | Show “Save unconfirmed”. Disable further writes and autosave, refetch with the same identity and show the comparison even when values match. Allow explicit acceptance of the latest snapshot or a fresh reviewed save against its version. Never infer request ownership from equality. For Send or Issue, require manual inspection of state before any new action. |
| 404, closed state or access loss | Stop writes. A confirmed same-session closed document shows a read-only explanation with the local changes still available for review. A missing document offers no remote content or mutation. Clear protected content on authorization loss, logout or account switch. |
| Offline or navigation | No offline queue. Warn on dirty, saving, unresolved or unconfirmed navigation. A dirty editor may explicitly discard. While saving, block ordinary SPA departure until completion or an explicit leave acknowledging an uncertain result. Logout and account replacement always win. |
| Session or route retired | Cancel reads and timers, dispose the actor, ignore late results including toasts and navigation. Keep the session checks in `F/hooks/useSessionMutation.ts:12-36` and `F/api/client.ts:42-117`. No retry across identities. A same-session 401 refresh may repeat the identical request once with the original precondition. |

For guarded mutations only, use `retry: false`, the [TanStack Query always network mode](https://tanstack.com/query/v5/docs/framework/react/guides/network-mode) and an explicit online check immediately before dispatch. A known offline state fails locally, with no deferred network resumption. Treat unexpected connection loss after dispatch as unconfirmed. Keep query invalidation for affected lists, versions, details, audit and downstream reports (`F/hooks/useInvoices.ts:32-75`). Do not conflate a failed follow-up refresh with a failed write. Keep draft content out of URLs, logs, analytics, browser persistence, cross-tab broadcasts and any new inspection tools.

### 4. Resolve a conflict without guessing at money

Show **original**, **mine** and **latest** values. Ignore database line UUIDs, calculated outputs, timestamps and display labels when comparing editable inputs. Compare descriptions with submit trimming, empty optional text as empty, blanks in optional rates and discounts as zero, normalized decimal strings without floating-point arithmetic, and server line order. Keep invalid input visible until fixed. Show a changed group even when its totals happen to match.

| Review unit | Rule |
|---|---|
| Customer, currency, issue and due dates, flat discount and the complete ordered line list | One choice for the entire group, including descriptions, quantity, signed unit price, tax and line discount. Display both totals with their currencies. No per-row merge, price delta or mixing lines by index. For credit notes the linked source, customer and currency remain fixed. |
| Notes, terms, template | Three independent choices. Treat a whole text field as one value. Respect the existing template options. |
| Document type, source, ID, number, status, revisions, paid amount, credit, other derived fields | Read-only. Identity or type mismatch aborts review. Recheck source capacity at Issue. |

If both values agree, show the shared value. If only one side changed a group, suggest that side visibly. If both changed differently, require an explicit choice with neither preselected. Allow the user to review the full result and return to their original local draft. Invalid local values can be edited before re-entering review or explicitly discarded. Block Apply until every conflict is resolved and server preview succeeds for the chosen values. Cancel obsolete previews. Use `POST /api/v1/invoices/preview-totals` with the existing calculator (`F/api/invoices.ts:38-44`, `J/invoice/InvoicePreviewController.java:37-45`). If the decision changes, invalidate its preview. Applying choices makes the reviewed latest snapshot the new base and returns the result to the form. **Only a separate explicit Save writes it.** If the result already matches the latest version, offer to accept it without a PUT.

### 5. Optional autosave

Off by default. Opt in per open, existing **standard invoice** draft. Estimates, credits and new documents always use manual save. A valid, changed snapshot may save once after **2 seconds of quiet** while visible, online and owned by the original session. Coalesce edits during a write into the latest form values. An edit that returns to the acknowledged business values produces no automatic request. An explicit Save cancels a pending timer and uses the same guard. An accepted automatic save stays on the page. Closing a clean editor never performs a redundant write.

Pause on invalid input, hidden tab, offline status, pending navigation, conflict, authorization failure or unknown outcome. Cancel pending timers when toggled off. Turning off cannot retract an accepted write. Require explicit recovery after an ambiguous result or conflict, including a fresh manual confirmation before opting in again. Do not automatically flush on unload or on reconnect. Preserve normal preview behavior. Across a hidden or offline interval, resume only after the user re-engages and a fresh read confirms the same base. No offline storage, background sync, collaborative cursor, document history or automatic creation of invoice numbers.

### 6. Stack choices

The verified implementation pins `xstate@5.33.5` and `@xstate/react@6.1.0`. See the [dependency experiment](../../phase7-evidence.md#dependency-decision) and [route measurements](../../phase7-evidence.md#state-coverage-and-scale).

| Proposed tool | Concrete use | Alternative and exit condition |
|---|---|---|
| [XState v5 actors](https://stately.ai/docs/xstate/v5/invoke), [React adapter](https://stately.ai/docs/xstate-react), [delayed transitions](https://stately.ai/docs/xstate/v5/delayed-transitions) | Isolate saving, reconciliation, teardown and quiet-period timing from controlled inputs. Use one actor per mounted draft and subscribe to the relevant state. | `useReducer` plus explicit effects has less dependency cost. Use it with the same transition tests if the adapter fails the peer, bundle or time check, or if the workflow is cut back to manual stale detection. No global state rewrite. |
| [Graph paths in XState](https://stately.ai/docs/xstate/v5/graph) and existing `fast-check` (`frontend/package.json:45-72`) | Explore bounded sequences involving delayed replies, switching identities and competing changes. Reproduce shrunk failures as ordinary regression tests. | Table-driven Vitest tests handle fixed cases. Retain them as the independent oracle. Use the shipped `xstate/graph` only if XState is selected. No separate graph package or hosted service. |
| [React Router 6 navigation blocking](https://reactrouter.com/6.30.1/hooks/use-blocker) on the current data router (`F/router.tsx:35`) | Warn before losing changes inside the SPA. Add [browser unload warnings](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event) only while needed. | Route-specific Back handlers miss other navigation. Hard close and mobile process termination can bypass unload warnings. No recovery guarantee after a reload. |

At the dependency decision, check the stable v5 line and adapter peers with the pinned pnpm, including React 19, TypeScript and the actual Vite build. Record exact versions, license, lockfile sources, gzip delta and result. Prefer route-level imports. Cap the spike at **2 h** within P7.3. If an adapter requires a framework migration, adds more than **25 KiB gzip** to the editor's loaded JS, or enters the anonymous route, use the reducer fallback. Measure this proposed limit against the unmodified production build.


## Ten-week plan

This is a proposal for A. The budget assumes local clients can be updated together. This local-only proposal leaves implementation and deployment pending a separate decision. Estimates count focused time including review and corrections. Each week reserves at least two hours for checks and fixes. The last week protects the release.

| Week | Milestone | Build and focused tests | Review and fixes | Deliverable | Cumulative |
|---|---|---:|---:|---|---:|
| 1 | P7.0 | 6 h | 2 h | Reproduction, writer inventory, coherent revisioned detail | 8 h |
| 2 | P7.1 | 6 h | 2 h | Two-tab stale PUT blocked with local values preserved | 16 h |
| 3 | P7.2 | 6 h | 2 h | Guarded Send, Delete, Issue and recurring auto-send | 24 h |
| 4 | P7.3 | 6 h | 2 h | Manual save lifecycle, session boundary and navigation | 32 h |
| 5 | P7.4 | 6 h | 2 h | Accessible comparison, fresh preview and explicit resolution | 40 h |
| **6** | **P7.5** | **4 h** | **4 h** | **Complete manual release across three types** | **48 h** |
| 7 | P7.6a | 6 h | 2 h | Optional invoice autosave and coalescing | 56 h |
| 8 | P7.6b | 5 h | 3 h | Optional recovery, write counts and browser validation | 64 h |
| 9 | P7.7 | 5 h | 3 h | Optional state exploration and scale measurements | 72 h |
| 10 | P7.8 | 0 h | 8 h | Regression, fixes, rollback drill and local guide | 80 h |

**Cut line** — 48 h core + 16 h autosave + 8 h deeper testing + 8 h release reserve = 80 h. Weeks 7 and 8 form one optional milestone. Cut generated path exploration first, then remove autosave as a whole. Keep deterministic race tests regardless. If the first six weeks run long, ship a simpler review with whole-version choices and a manual way to copy local notes, retaining both snapshots, the amount preview, explicit confirmation and all four guards. Do not claim the richer acceptance story until validated. Use spare weeks for deferred core work before starting optional work. No carry beyond 80 h without a new decision.

```mermaid
flowchart LR
    Z[P7.0] --> A[P7.1] --> B[P7.2] --> C[P7.3] --> D[P7.4] --> E[P7.5 release]
    E --> H[P7.8 final checks]
    E -. optional .-> F[P7.6a + P7.6b] --> H
    E -. optional .-> G[P7.7] --> H
    F -. include when enabled .-> G
```

## Milestones and acceptance tests

**For agentic workers after direction approval** — Treat these as independently reviewable milestones. Use `superpowers:executing-plans` or `superpowers:subagent-driven-development` when implementing. First preserve `git status --short --branch` and the untracked tree. Branch names below are suggestions only when authorized. Keep review findings, reproduction, command outcomes, test counts, skips and rollback evidence in a future `docs/phase7-evidence.md`. Start with a failing scenario, implement the smallest change, rerun that scenario, then run the relevant [full checks](#verification-and-recovery). Resolve reproduced failures before advancing. An independent reviewer should inspect each milestone against its acceptance case. Localize new behavior in `F/i18n/locales/{en,de,fr}.json` in the same milestone.

### Review focus

| Failure to challenge | Evidence required | Owner |
|---|---|---|
| Two writers start from one revision. | A barrier after the initial reads, two independent transactions with bounded waits and exactly one accepted modification. Verify final state in a fresh transaction. Repeat with identical totals and changed line content. | P7.0–P7.1 |
| A stale final action races a save or a receipt. | Hold one lock until the competing request starts, then reverse the winner. Verify status, audit count, public token, Mailpit and remaining debt. Keep note-before-source ordering in both runs. | P7.2 |
| A request or timer outlives the session. | Delay the reply past an account switch. Check identities at dispatch and completion, no cross-account request, no old cache display, no toast or navigation from the retired editor. | P7.3 and P7.6 |
| Two line sets have equal totals but different economics. | Assert an unresolved choice when both changed. Inspect the complete ordered list, currency and signed prices in the actual payload and recompute with the server preview. | P7.4–P7.5 |
| A successful PUT loses its response. | Deliver the request, drop the response after commit and count writes. Require a fresh read and explicit resolution, even on reconnect. | P7.3, P7.6 and P7.7 |

### P7.0 · Establish the failing case and snapshot contract · 8 h

`codex/draft-revision` · Existing Spring, Liquibase and PostgreSQL. No new runtime.

- [x] **2 h** — In new `T/it/DraftRevisionIT.java` and `E/draft.spec.ts`, replay steps 1–3 before changing production code. Record status, stored price, note and audit count. Capture the unchanged production build size, loaded editor and recipient scripts and 1/100-line timing baseline for P7.3 and P7.7. Inventory direct writers with `rg -n 'issue-credit-note|/send|invoiceService\.(update|delete|send|issueCreditNote)|request\.(put|delete)' backend/src frontend docker`. If the prediction fails, inspect the actual outcome and reassess the direction before changing production code.
- [x] **2 h** — Add `L/0025-draft-revision.yaml` to the master, the counter to `J/invoice/Invoice.java` and its string projection to `J/invoice/dto/InvoiceResponse.java`. Use `T/it/MigrationSmokeIT.java` for the current schema and `DraftRevisionIT` for fresh creation and derived drafts. Exercise a populated upgrade from the last `0024` changeset in an isolated schema following `T/it/ReminderMigrationIT.java:21-36`. Every existing and new document reads zero before its first edit.
- [x] **2 h** — Update `J/invoice/InvoiceRepository.java`, `InvoiceService.java` and `J/recurring/RecurringInvoiceService.java` for coherent reads. Track every accepted replacement already in this additive stage. Regenerate the contract. Race line-only changes against reads. Accept only matched revision, order, fields and totals. An equal-total edit advances the revision.
- [x] **2 h** — Run `B0`, `B`, `F` and `C` below. Record the pre-fix stale result separately. Re-enable the stale rejection assertion with P7.1, leaving no skipped or intentionally failing tests in the release suite. Show two consecutive revisions locally. Roll back application reads while retaining the additive column in the disposable schema.

### P7.1 · Reject a stale replacement · 8 h

`codex/draft-conditional-update` · First user-visible checkpoint. No automatic reconciliation.

- [x] **3 h** — Test missing, malformed, repeated and stale headers, a valid foreign ID, same-value PUT, two independent transactions starting on the same revision and a rolled-back write. Add a shared header parser in `J/invoice/DraftRevision.java` and check the expected value against the locked document, update `InvoiceController.java`, `InvoiceService.java`, `J/common/exception/ErrorCode.java` and `J/config/SecurityConfig.java`. Expect one 200, one 409, one revision increment and one update audit for a competing pair.
- [x] **3 h** — Extend `frontend/scripts/generate-contract.mjs`, `F/types/api.ts`, `F/api/invoices.ts`, `F/hooks/useInvoices.ts`, `F/features/invoices/InvoiceFormPage.tsx` and `E/fixtures.ts`. Require a valid revision on private detail, preserve GET alongside PUT, bind it when the form accepts its data, show a localized stale message with a deliberate discard/reload option. Keep the input and its original revision on failure. Update direct callers in `T/it/InvoiceSettlementIT.java` and use returned revisions in fixtures.
- [x] **2 h** — Run `B0`, `F0`, `B`, `F` and `C`. Show both tabs and the unchanged newer price after rejection. Verify a CORS preflight and an old headerless client. If adoption fails, pause guarded deployment and keep the local test environment isolated. Never attach an unseen revision to make the error disappear.

### P7.2 · Protect final actions · 8 h

`codex/draft-action-guards` · Reuse P7.1. Include email-suppressed sends and real local caller migrations.

- [x] **2 h** — Add `T/it/DraftActionsIT.java` with both transaction orders for update versus Delete, Send and Issue. Extend `J/invoice/InvoiceController.java`, `InvoiceService.java`, `dto/EmailPreviewResponse.java` and `J/recurring/RecurringInvoiceService.java`. Recheck source eligibility even when the note revision matches. Run concurrent settlement and credit tests.
- [x] **2 h** — Pin action snapshots in `F/features/invoices/InvoiceDetailPage.tsx` and `SendInvoiceDialog.tsx`. Extend `F/api/invoices.ts`, `F/hooks/useInvoices.ts`, the contract script and `SendInvoiceDialog.test.tsx`. Require matching preview and captured revision. Prove a delayed preview cannot clobber typed overrides. Reconfirm after a conflict. Keep Resend unaffected.
- [x] **2 h** — Migrate `T/invoice/InvoiceService{Send,CreditNote}Test.java`, `T/recurring/RecurringInvoiceServiceTest.java`, `T/it/{InvoiceHttpIT,InvoiceSettlementIT,RecurringSweepIT,ReminderOutboxIT}.java`, `E/{fixtures,cashFixture,invoice.spec}.ts` and `docker/reminders/check.py:51-58`. Test an edit between recurring creation and send. Document header examples and errors in `docs/integrations.md`. Review the regenerated OpenAPI diff for all four commands and email preview. In the two-step fixtures (`E/fixtures.ts:114-122`), chain the revision returned by PUT into Send or Issue. Never assume zero after an edit.
- [x] **2 h** — Run `B1`, `F0`, `B`, `F`, `C` and `R`. Show stale Send generating zero Mailpit messages, then one valid send. Verify no stale credit or audit, including concurrent payment on the source. Roll back the coordinated local client/server pair only with writers paused. Preserve the schema.

### P7.3 · Own the manual save lifecycle · 8 h

`codex/draft-editor-state` · First and only runtime dependency decision. Resolve the adapter check before introducing timers.

- [x] **2 h** — In a new `F/features/invoices/draft/` module, write transition tests in `editorMachine.test.ts`. Compare the typed reducer and actor for delayed responses. Check `corepack pnpm view xstate@5 version` and `corepack pnpm view @xstate/react peerDependencies` from `frontend/` before selecting a stable compatible pair. Measure the [stack gate](#6-stack-choices). If it passes, pin the pair in `frontend/package.json` and `frontend/pnpm-lock.yaml` and prove a frozen install. Keep XState imports within the editor route.
- [x] **2 h** — In `editorMachine.ts` and `useDraftEditor.ts` implement the session-bound lifecycle, preserving the captured revision across validation, double submit, a newer edit, navigation and stale cache writes. Integrate with `InvoiceFormPage.tsx` and `F/hooks/useSessionMutation.ts` through opt-in draft behavior. Do not change unrelated mutations.
- [x] **2 h** — Extend `InvoiceWorkflow.test.tsx` and `E/draft.spec.ts`. Delay the response after a successful server write, switch accounts during a request, and return an older GET last. Exercise route navigation and confirmation by keyboard. A retired editor must neither navigate nor submit under another session. A late success cannot erase typing.
- [x] **2 h** — Run `F0`, `F` and `C`. Show unconfirmed save and explicit recovery after a lost reply. Roll back to the P7.2 manual guard with the server contract unchanged.


### P7.4 · Compare three versions · 8 h

`codex/draft-review` · Keep financial inputs together. Reuse the server preview.

- [x] **2 h** — Add `F/features/invoices/draft/compare.ts` and `compare.test.ts`. Cover unchanged field groups, different edits to the same note, numeric spelling (`1`, `1.00`, `.5`), optional blanks, negative adjustments, fractional quantity, tax, line order, duplicate descriptions and replaced line IDs. Include equal totals with different contents and a currency change. A line reorder or change of currency must never yield a hybrid line list.
- [x] **3 h** — Add `DraftConflictReview.tsx` and `DraftConflictReview.test.tsx` in that directory. Show the original, local and latest values, label every choice, manage focus and offer explicit discard. Include the credit restrictions. Keep unresolved choices disabled for Apply and preserve the local form on Back. Reuse the preview request and stale-response checks from `InvoiceFormPage.tsx:385-425`.
- [x] **1 h** — Wire review to `useDraftEditor.ts` and `InvoiceFormPage.tsx`. Simulate another save during review and a failed preview. Only the reviewed latest revision may be used. A later stale save restarts comparison. Applying a resolution generates zero writes.
- [x] **2 h** — Run `F0`, `F` and `C`. Demonstrate the 142.80 EUR resolution and a case where the only change is a line description. A rollback disables the chooser, retaining the explicit reload path and local values.

### P7.5 · First complete local release · 8 h

`codex/draft-manual-release` · **Stop here with a usable product if time runs short.** No autosave dependency.

- [x] **2 h** — Complete `E/draft.spec.ts` with two tabs, independent contexts, mixed accounts, local Mailpit delivery, an isolated recipient, stale Delete and Issue, a deleted or sent draft while dirty and a second conflict. In `T/it/DraftActionsIT.java`, exercise each winner of the race and assert post-commit totals, side effects and source debt. Assert the credit note is locked before its source as in `J/invoice/InvoiceService.java:418-438`.
- [x] **2 h** — In `DraftConflictReview.test.tsx` and `E/draft.spec.ts` cover keyboard-only operation, focus return, status announcements, localized errors and 390/1360 px layouts in en/de/fr. No axe violations under the existing tags (`E/fixtures.ts:83-90`) in exercised states, no page-level horizontal overflow and no keyboard trap. Check the existing anonymous example separately. Record limitations including hard-close recovery.
- [x] **4 h** — Run `B`, `F`, `C` and `R`. Review failures independently, fix and rerun affected cases. Capture reproducible commands and outcomes in `docs/phase7-evidence.md`. Demo the two editors, valid recipient and protected credit in under five minutes. If a guard, amount, session or accessibility check fails, use optional hours to repair it first.

### P7.6 · Optional invoice autosave · 16 h across two weeks

`codex/draft-autosave` · Ship only after P7.5. The explicit manual flow remains available.

- [x] **Week 7 · 3 h** — In `editorMachine.test.ts` and `editorMachine.ts` use fake time. Ten edits at 100 ms intervals should produce zero automatic writes before two seconds of quiet, then one PUT with the final valid values. Prove zero new-document POSTs, zero autosaves on credits and estimates, and no timer surviving manual Save, invalid input or retirement.
- [x] **Week 7 · 3 h** — Add an opt-in control and localized live status to `InvoiceFormPage.tsx`. Implement coalescing in `useDraftEditor.ts`. Verify that continuous typing during a delayed write produces at most one successor for the final settled values, with the returned revision. A pending manual save never doubles as a timer event.
- [x] **Week 7 · 2 h** — Run `F0`, `F` and `C`. Check actual requests, audit count and focus alongside the “Saved” label. Keep the feature disabled if a stale response erases later edits.
- [x] **Week 8 · 3 h** — In `InvoiceWorkflow.test.tsx` and `E/draft.spec.ts` cover hiding, leaving, going offline before dispatch, losing a reply after commit, disabling while saving, same-session refresh, changing accounts and an old conflict returning last. Recover only by read and review. Count sent requests separately from accepted writes.
- [x] **Week 8 · 2 h** — Exercise keyboard Save and exit, failed follow-up refresh, explicit re-enable and changed input arriving while validation is pending. Document the memory-only boundary and the effect of extra audit entries in `docs/phase7-evidence.md`. Keep autosave off if writes are excessive or recovery is ambiguous.
- [x] **Week 8 · 3 h** — Run `F0`, `F` and `C`. Show a quiet interval, one accepted save and an intentional conflict. Roll back the opt-in control and timer together without changing the API or the manual editor.

### P7.7 · Optional model and scale checks · 8 h

`codex/draft-state-tests` · Useful with manual editing alone. Existing frontend test tooling plus graph paths if available.

- [x] **3 h** — Add `F/features/invoices/draft/editorModel.test.ts`. Generate at least 200 deterministic traces of up to 25 events against an independent model. Cover success, rejection, dropped reply, second edit, logout, another actor and a stale GET. Assert at most one in-flight write, no dispatch by a retired actor, no silent base promotion and no typed value lost on a rejected write. Save minimal failing seeds. Keep graph context bounded with synthetic revision and edit classes.
- [x] **2 h** — Add targeted `E/draft.spec.ts` cases for 1 and 100 synthetic lines. Measure 30 interactions after warm-up on the same local production build and browser. Report the method, median and p95 for input-to-next-paint approximation, request counts and gzip deltas versus P7.0. Separate preview requests from writes. Target p95 below 100 ms at 100 lines on the recorded machine, zero extra writes per rejected request and no added actor code on the recipient route. Reuse the baseline captured in P7.0.
- [x] **3 h** — Run `F0`, `F` and `C`. Reproduce one deliberately delayed sequence deterministically. Fix regressions and rerun. If the model framework adds little, retain the deterministic minimized traces and measured results.

### P7.8 · Release and recovery · 8 h reserved

`codex/draft-local-release` · Protect the release instead of adding scope.

- [x] **4 h** — Run all full checks from a fresh disposable database and exercise migration from an existing fixture. Inspect changed and untracked files. Independently review the race matrix, error localization, request counts and dependency diff. Confirm the existing settlement, recurring, reminder and cash-review flows remain functional.
- [x] **2 h** — Rehearse falling back to manual mode and a coordinated local rollback, leaving the additive column intact. Record actual versions, pass/fail/skip totals, remaining risks, observed bundle cost and what was cut in `docs/phase7-evidence.md`. Update `docs/integrations.md` and the local section of `docs/demo.md`. Keep all services local. The subsequent source push is separate from deployment.
- [x] **2 h** — Fix, rerun and record residual limitations. Rehearse the acceptance story once in a fresh session. If any critical gate is unresolved, keep the affected feature disabled and report the exact failing case.


## Verification and recovery

These checks are for implementation. Run from the repository root with Java 21, the repository wrapper, the pinned pnpm and Docker. Start by checking the branch, tool versions, project ownership and free ports. Only create an isolated test project. Leave existing services and data alone.

```sh
git status --short --branch
(cd backend && ./gradlew --version)
(cd frontend && corepack pnpm --version && corepack pnpm install --frozen-lockfile)
docker compose -f docker/compose.e2e.yml ps -a
lsof -nP -iTCP:15173 -iTCP:18080 -iTCP:18026 -sTCP:LISTEN
```

### Focused checks

Draft browser cases are split across `draft.spec.ts`, `draftRelease.spec.ts`, `draftAutosave.spec.ts` and `draftScale.spec.ts`. B0 covers draft persistence and the HTTP contract. B1 covers closing actions. F0 covers invoice UI and API behavior. Run each check after its tests exist. Run a focused Gradle selection **before** the full suite so that the integration checker reads complete XML.

```sh
# B0
(cd backend && ./gradlew test --tests '*DraftRevisionIT' --tests '*DraftMigrationIT' --tests '*MigrationSmokeIT' --tests '*InvoiceHttpIT')
# B1
(cd backend && ./gradlew test --tests '*DraftActionsIT' --tests '*InvoiceDeliveryIT' \
  --tests '*InvoiceSettlementIT' --tests '*RecurringSweepIT' --tests '*StripeRefundIT' \
  --tests '*ReminderOutboxIT' --tests '*InvoiceServiceSendTest' --tests '*InvoiceServiceCreditNoteTest')
# F0
(cd frontend && corepack pnpm test:run src/features/invoices src/api/invoices.test.ts src/api/client.test.ts)
```

### Full checks

**B** — Require successful integration reports for every discovered IT suite with no skipped, empty or missing suites. **F** — Check locale parity, tests and the production build. Inspect generated types and lockfile changes alongside the code. For untracked files compare against a saved pre-run copy.

```sh
(cd backend && ./gradlew check && python3 scripts/check-integration-results.py)
(cd frontend && corepack pnpm lint && corepack pnpm type-check && corepack pnpm test:run && corepack pnpm build)
```

**C** — For intentional DTO changes, rebuild the local API and regenerate **before** the frontend type check and image build. Otherwise skip generation and use the contract check to detect drift. Never hand-edit `F/types/invoices.generated.ts`.

```sh
# Intentional contract changes only, on the disposable project
docker compose -f docker/compose.e2e.yml up --build -d --wait backend
prior_types=$(mktemp)
cp frontend/src/types/invoices.generated.ts "$prior_types"
(cd frontend && corepack pnpm contract:generate)
# A difference returns status 1. Review every change, including on untracked files.
diff -u "$prior_types" frontend/src/types/invoices.generated.ts || test "$?" -eq 1
rm "$prior_types"

# With the updated frontend and API
docker compose -f docker/compose.e2e.yml up --build -d --wait
(cd frontend && corepack pnpm exec playwright install --only-shell chromium && corepack pnpm contract:check)
(cd frontend && corepack pnpm exec playwright test e2e/draft*.spec.ts)
(cd frontend && corepack pnpm e2e)
# Clean up only the project created for these checks, including after a failed run
docker compose -f docker/compose.e2e.yml down -v
```

**R** — After C is torn down, recheck ports and run the [disposable reminder drill](../../reminder-operations.md#run-the-disposable-mailpit-drill). Verify one history entry and one Mailpit message, then remove only that disposable overlay. For the independent read-only example, follow [Quick local demo](../../demo.md#quick-local-demo) in an isolated project on port 18082. Expect €80 due on that example. The synthetic two-tab acceptance fixture is a separate €142.80 document. Never run a demo reset on application data.

```sh
docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml up --build -d --wait
python3 docker/reminders/check.py
docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml down -v
git diff --check
git status --short --branch
```

**Rollback** — Disable optional automation first. The manual client still sends the captured version. If the problem affects preconditions, pause all local writers, retain the additive schema, recover the matching server, clients and probe together and restart with fresh synthetic sessions. An older server can change data without advancing the counter. Discard stale browser state and use a newly seeded disposable database before re-enabling guards. Never reset an existing application's data. Record migrations, command outcomes and unresolved cases. Stage or commit only when requested.

### Design decisions

| Decision | Rationale |
|---|---|
| Content revision inside the existing tenant lock | Carry the version a person read through a full replacement and final actions. Keep accounting locks and settlement semantics unchanged. |
| Atomic review of money-related inputs | Replaced line IDs cannot prove a stable match. One reviewed set plus server calculation preserves quantity, currency and rounding together. |
| One editor workflow per session and document | Track pending writes explicitly. Let the form own input and Query own remote data. Keep local form content out of durable storage. |
| Optional automation behind a manual release | Provide a usable correction path before increasing write frequency. Reject automatic recovery from ambiguous outcomes. |
| Local-only execution | Reuse the disposable issuer, Mailpit, Chromium and the restricted recipient project. Zero additional paid services are assumed. Existing workstation cost and developer time are outside the running-cost estimate. |

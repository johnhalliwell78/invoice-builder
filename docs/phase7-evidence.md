# Phase 7 · Editing the same draft in two sessions

**19–21 December 2026 · Direction A** · [Roadmap](superpowers/plans/2026-12-19-phase7-roadmap.md) · [HTTP contract](integrations.md#draft-writes-with-an-api-key-or-bearer-token) · [Local environments](demo.md)

A replacement, Send, Delete or Issue can proceed only against the draft version the issuer saw. Each accepted replacement advances that version once. Payments and credit eligibility are checked separately. The private revision is a decimal string, including values above JavaScript's safe integer range. Anonymous recipients receive no revision.

## Reproduce the manual correction

Use the temporary issuer project with synthetic accounts and local Mailpit. Start it only when the project name and ports are free. See [the demo guide](demo.md). The single-document example on port 18082 has a different purpose and stays read-only.

1. Open [the issuer](http://127.0.0.1:15173/register). Create a customer and save a EUR invoice for two units at €50 with 19% tax. Open the draft in two tabs or two browser profiles signed in to the same account. The initial total is €119.
2. Type a note in B. In A, change the unit price to €60 and save. In B, save the old draft. B keeps the note after a 409. A's €142.80 remains on the server.
3. In B select **Review changes**. Inspect the original, local and latest details. The proposed result uses A's financial inputs and B's note. When both sides changed a group differently, choose a side. Use **Back** to return without applying.
4. Check the selected server preview. **Apply to form** changes only the local form. Save separately. Repeating the race requires another comparison. **Accept latest version** can finish without a write.
5. Confirm Send against a fresh preview. Check [Mailpit](http://127.0.0.1:18026) and open the recipient link in an isolated profile. Check €142.80 due. Use only synthetic mailboxes.
6. Repeat with an estimate. On an issued invoice create a draft credit. Edit it in another tab and try Issue on the original view. Check that the original debt is unchanged. Reload the document, review the amount and issue the current note.

## Optional autosave

In an existing ordinary invoice draft, select **Autosave this draft**. The editor checks the current version before enabling the option. Enter a note and stop typing for two seconds. Confirm **All changes saved** while focus stays on the field. The default is off for every newly opened editor. Creation, estimates and credit notes stay manual. Enabling the option neither creates an invoice nor reserves a number.

- An automatic update replaces the whole document. Ten edits spaced 100 ms apart produced one accepted update after the quiet period. Equal decimal values and reverting to the saved input produce no automatic update. Further edits during a PUT stay local until its response. One subsequent save can use the acknowledged version after another quiet period.
- Each accepted PUT increments the revision and adds an UPDATE entry to the invoice audit. An explicit exit from a clean, saved form sends no second PUT. One same-session token renewal can cause two identical HTTP attempts with one accepted write. Disabling the feature stops any pending retry. A request already sent can still commit.
- Invalid inputs, leaving, hiding the tab or losing connectivity pause the timer. Returning to the page or reconnecting alone never writes. Opt in again for a fresh version check. A changed version, a lost response or a failed read needs attention. Retry the read or resolve the conflict, then explicitly confirm the latest version or save the reviewed result manually.
- The editor has no offline queue. Draft changes exist only in memory until the server accepts a write. Use the manual workflow by leaving the checkbox off. Before closing a page with a pending save, inspect its status and be prepared to check the server copy.

## Boundaries and recovery

- The guard protects a full draft replacement. A snapshot includes its tenant-scoped ordered lines in one database read. A new copy, conversion, recurring draft or credit starts at zero. The service rechecks eligibility after taking each write lock. Issue locks the credit before its source and checks the remaining debt again.
- A conflict or unconfirmed result preserves local values. The client reads the current detail with the original identity. A failed read offers **Retry read**. A matching read alone cannot identify which writer succeeded. A confirmed close makes the local form read-only. Missing documents and authorization loss hide protected content.
- The customer, dates, currency, invoice discount and ordered line items are one choice. Quantity, sign, tax, line discount and description all matter. Decimal normalization ignores equivalent spelling. The server calculator supplies the preview and the persisted amounts. Customer IDs distinguish people with identical names.
- Notes, payment terms and template are separate choices. Comparing ignores derived amounts and replacement line IDs. Customer contact details, branding and tenant settings have independent lifecycles. Re-check the delivery address. After a lost Send response inspect status and mail history before another attempt. SMTP delivery can occur before the database commit.
- Each document editor is owned by one in-memory session. Logout in a tab retires its own editor. A different tab may retain a valid token until its next refresh. A shared cookie cannot authorize replay under a different identity. The only automatic HTTP repeat of a guarded command is a same-user authentication refresh with the original body and header.
- Leaving a dirty form prompts for confirmation. Leaving during a write may still allow it to commit. Verify the server state on return. Closing the browser, process termination or reloading can lose local input. The client keeps no draft in browser storage. Line autocomplete uses a tenant-scoped POST body so descriptions stay out of search URLs.
- Upgrade the API, SPA, key-based writers, fixtures and worker callers together. A headerless older client receives 400. Keep all demo data synthetic. No external email, public deployment, paid infrastructure or real payment is part of these checks.

## Review and verification

Counts below refer to whole suites at each milestone. Integration tests are included in the backend total. A dash indicates a suite not rerun for that frontend-only change. Release checks include a contract comparison with a rebuilt API.

| Milestone | Backend | Integration | Frontend | Chromium | Verified behavior and review fixes |
|---|---:|---:|---:|---:|---|
| P7.0 | 324 | 94 | 308 | 18 | Migration over populated tables, zero on derived documents, coherent ordered lines and PDF reads. Before the guard, two real PUTs returned 200 and restored €119 over €142.80. |
| P7.1 | 330 | 100 | 321 | 19 | Stale PUT now returns 409. Parallel equal-total edits, invalid and duplicated headers, CORS, API keys, revision exhaustion and refresh replay covered. Fixed a stale customer label. |
| P7.2 | 342 | 112 | 329 | 20 | Both lock orders, recurring creation race, no stale mail and one reviewed delivery. Fixed offline queuing, Escape focus, removed recipients and failed detail refreshes. Reload keeps the tab's account. |
| P7.3 | 344 | 114 | 358 | 28 | Delayed acknowledgement, late GET, lost response, navigation, account rotation and denied replay. Fixed malformed snapshots, removed customer handling, text limits and product lookup privacy. |
| P7.4 | — | — | 384 | 29 | Three-way decisions, preview cancellation, repeated conflict, no PUT on Apply. Fixed missing tax and text fields, ambiguous customers, stale lists after accepting without PUT and retry of failed local totals. |
| P7.5 | 345 | 115 | 387 | 39 | Independent issuers, closing races, stale money decisions, accessibility and the isolated example. Fixed false dirtiness, message validation and a stalled post-Send refresh. |
| P7.6 · opt-in | — | — | 401 | 42 | 135 focused tests. Ten keystrokes, one update after two quiet seconds. A delayed first response plus later edits produced two updates with revisions 0 and 1. No auto-create, estimate or credit writes. |
| P7.6 · recovery | — | — | 412 | 48 | 146 focused tests. Fixed a duplicate clean exit and a retry after disabling during 401 refresh. Verified cancelled navigation, offline, hidden, account replacement, failed reads and one explicit save after conflict. |
| P7.7 | — | — | 415 | 50 | 149 focused tests, 400 deterministic traces, every lifecycle phase reached, ordered 100-line save and separate issuer bundles. The rebuilt API matched the generated contract. |

### Manual release checks

The first release run exposed a form reset reported as a named edit. It removed the confirmation and moved keyboard users out of the review workflow. The editor now ignores reset notifications while replacing its own values. Long subjects and messages have localized, field-linked errors. All three languages passed keyboard review, focus return, the configured axe checks and page width checks at 390 and 1360 pixels in Chromium. Automated checks cover the exercised states only.

A separate delayed-response test left the Send dialog open after a committed send while the next GET was stalled. Send and Issue now put the committed document in the detail cache immediately. Invalidation runs independently of the confirmed action. Delete also completes independently. Private reads and previews have a 15-second limit and guarded writes have a 30-second limit. A write timeout requires inspection because the server may still commit.

The PostgreSQL race tests check the final ordered lines, totals, audit actions, email count and source debt. A third connection verifies that Issue has already locked the note while waiting for its source. Independent browser contexts repeated the €119 to €142.80 correction, delivered one Mailpit message and checked the isolated recipient. The synthetic credit and estimate cases also fit within the five-minute browser exercise. The disposable reminder overlay produced one automatic history entry and one Mailpit delivery across two further sweeps. The live link matched the synthetic invoice and the reminder carried no attachment. The separate restricted HTTPS example still showed €80.00 due and denied private routes.

### Dependency decision

A bounded actor and a small typed reference reducer agreed on delayed acknowledgements with and without newer edits. The isolated Vite experiment measured entry and editor static imports with the same production settings, gzip per JavaScript file. The adapter prototype increased the editor from 210,101 to 224,513 bytes (+14,412 bytes, below the 25 KiB gate). The recipient import graph contained zero XState modules in both builds. The separate browser measurement includes the issuer shell and runs against the local production images.

The pinned pair is `xstate@5.33.5` with `@xstate/react@6.1.0`, both MIT. The adapter peers include React 19 and XState ^5.28.0. The project used React 19.2.5, TypeScript 5.9.3 and pnpm 10.18.2. The lockfile was generated against the public registry and installed frozen. The actor owns state transitions and immutable server snapshots. React Hook Form owns the editable fields. TanStack Query owns remote reads and invalidation. Comparison and its translations load when the issuer opens the review.

## State coverage and scale

The model in `editorModel.test.ts` runs 400 deterministic fast-check traces of 5–25 events with seed `721007`. The independent model records server commits, the outstanding request, local edit numbers, accepted versions and competing reads. It checks each step for duplicate dispatch, unjustified promotion and discarded edits. A fixed sequence combines a GET before acknowledgement, another writer, another edit, rejection, a lost reply and an identity change. The graph enumerates one representative per editor phase. Real authorization, HTTP request counts and field values are checked separately in Chromium.

On an Apple M1 Pro running macOS 15.5 and Chromium 161.0.8219.4, the script changes the first unit price on a production build. From each input event it waits for two animation frames. This local approximation of paint latency includes frame scheduling. Five warm-ups precede 30 samples at each size. p95 uses nearest rank.

| Rows | Baseline median | Baseline p95 | P7.7 median | P7.7 p95 | P7.7 detail reads, initial previews, edit previews, writes |
|---:|---:|---:|---:|---:|---|
| 1 | 29.6 ms | 30.4 ms | 28.3 ms | 30.7 ms | 1, 1, 1, 0 |
| 100 | 29.1 ms | 30.1 ms | 29.5 ms | 30.5 ms | 1, 1, 1, 0 |

Autosave was off for the timing samples. The original baseline measured zero writes and did not count previews separately. In the separate opt-in browser check, changing the last price from €50 to €60 produced one new preview, one PUT, revision 1 and unchanged line order. The saved balances were €142.80 and €11,923.80 respectively.

| JavaScript fetched on navigation | Baseline gzip bytes | P7.7 gzip bytes | Difference |
|---|---:|---:|---:|
| Editor including entry and issuer shell | 236,030 | 261,589 | +25,559 |
| Anonymous recipient | 184,122 | 184,620 | +498 |

The browser figures sum gzip sizes for distinct JavaScript resources during a fresh navigation, before opening the comparison. An initial shared translation bundle pushed the Vite entry over 500 kB. Loading editor and action strings with their respective issuer pages brought the entry below the warning threshold. The production import check also verifies that editor actors, issuer strings for draft operations and the comparison component stay outside the public route.

Run in `frontend/` with the isolated stack active for the browser measurements.

```sh
corepack pnpm test:run src/features/invoices/draft/editorModel.test.ts
corepack pnpm exec playwright test e2e/draftScale.spec.ts
node scripts/check-draft-bundle.mjs
node scripts/measure-draft.mjs
```

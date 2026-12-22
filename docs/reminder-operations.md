# Automatic reminder operations

Only the scheduled move from SENT or VIEWED to OVERDUE uses this outbox. A skipped initial email still allows a later automatic reminder. Existing OVERDUE invoices and debts reopened directly into OVERDUE by a refund receive no new job. Initial sends and manual resends keep their existing PDF and delivery workflow.

## Choose one producer for the whole installation

| Setting | Effect |
|---|---|
| `REMINDER_MODE=legacy` (default) | The original nightly sweep performs delivery directly. The queue is idle. |
| `REMINDER_MODE=off` | Both automatic producers and the worker stop. Ordinary browser tests and the restricted demo use this setting. |
| `REMINDER_MODE=outbox` | The sweep commits the invoice status, event publication and a unique reminder intent together. Notification listeners run after commit. |
| `REMINDER_WORKER_ENABLED=true` | Enables claims and lease recovery only in outbox mode. The default is false. Set false to keep producing while pausing delivery. |

The default sweep is at 03:15 UTC. The worker polls every five seconds and claims up to one job per due tenant per tick. Use the same UTC time source and synchronized clocks on every instance. Set `PUBLIC_BASE_URL` to the trusted recipient site. The worker builds the link from this setting and the invoice's current scoped public token. Automatic mail in this mode contains a live link and no attachment or static balance. A payment can commit during delivery.

Each outbox handoff has a 60-second total wait limit, capped by the remaining SENDING lease. SMTP and HTTP also use shorter connection and socket timeouts. On timeout the worker requests cancellation, records UNKNOWN and can move to another tenant. A provider may ignore interruption or accept a message after the timeout. Each instance has four transport slots with no waiting queue. If all four remain occupied, new claims pause while expired sends and exhausted claims can still be retired.

The settings take effect at process startup. Apply changes consistently across instances. Never mix legacy and outbox producers. The additive migration `0024` uses a unique key on invoice tenant and ID for a composite foreign key. Allow for index creation and schema locking during an upgrade. It adds no historical jobs.

## Run the disposable Mailpit drill

Start from the repository root. Verify that the `invoice-e2e` project is absent and that ports 15173, 18080 and 18026 are free. If occupied, leave the existing services alone. This drill uses only synthetic invoices. The overlay sets a test-only five-second sweep, enables the worker and routes all email to Mailpit. It uses the ordinary loopback endpoints.

```sh
docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml ps -a
lsof -nP -iTCP:15173 -iTCP:18080 -iTCP:18026 -sTCP:LISTEN
docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml up --build -d --wait
python3 docker/reminders/check.py
```

Expect exactly one Mailpit message and one automatic history entry after two additional sweep intervals. The check parses the MIME body, rejects attachments and follows the public token anonymously to confirm the current invoice and balance.

To see the queue pause, use the following steps **only on this drill's project**. The script below prints a synthetic tenant ID without printing the authentication token or recipient link.

```sh
REMINDER_WORKER_ENABLED=false docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml up -d --wait --no-deps backend
python3 docker/reminders/check.py --enqueue-only
# After one five-second sweep, inspect this tenant using the read-only query below.
REMINDER_WORKER_ENABLED=true docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml up -d --wait --no-deps backend
```

Use the returned tenant ID in the read-only query below. Expect PENDING with zero attempts while paused and ACCEPTED with one after resuming. To exercise a mail outage, repeat the pause, create a fresh synthetic invoice, stop the project's Mailpit service before resuming the backend with `--no-deps`, and wait for UNKNOWN. Start Mailpit again and verify the job stays UNKNOWN. Remove only the disposable project created for this run.

```sh
docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml down -v
```

## Inspect one authorized tenant

Use a read-only database account and a verified tenant UUID from the operator's case. The psql query omits recipient data, links, lease tokens and provider text. In the disposable stack, open psql with `docker compose -f docker/compose.e2e.yml -f docker/compose.reminders.yml exec postgres psql -U e2e -d invoice_e2e`.

```sql
\prompt 'Authorized tenant UUID ' tenant
BEGIN READ ONLY;
SELECT id, invoice_id, due_date, state, attempt_count, reason_code,
       next_attempt_at, lease_expires_at, updated_at
FROM reminder_job
WHERE tenant_id = :'tenant'::uuid
  AND state IN ('PENDING','CLAIMED','SENDING','FAILED','UNKNOWN','ACCEPTED','SUPPRESSED')
ORDER BY updated_at DESC, id
LIMIT 100;
COMMIT;
```

Filter to `state IN ('FAILED','UNKNOWN')` for incidents. Narrow by invoice ID within this same tenant when needed.

| State | What the operator can conclude |
|---|---|
| PENDING / CLAIMED | A claim lasts 60 seconds. A confirmed transient preparation failure waits one minute, then five minutes. Abandoned claims count toward the three-attempt cap. |
| SUPPRESSED | Eligibility changed, the scoped customer or address is unavailable, or the public link is missing. Inspect current invoice and customer details. |
| FAILED | Preparation failed permanently or the attempt limit was reached before handoff. Check data and configuration before considering manual contact. |
| SENDING | The worker committed permission to make one transport call. Wait for the 120-second deadline and the next recovery poll. Never assume delivery failed. |
| ACCEPTED | Transport accepted the message and history committed. Inbox delivery is still unconfirmed. |
| UNKNOWN | Transport raised an exception, completion could not be committed, or a send expired. The provider might already have accepted the message. No automatic replay occurs. |

Before any manual resend following an uncertain handoff, pause delivery across all instances and confirm the original calls have quiesced. Neither a timeout nor an expired lease proves that the provider has stopped processing the message. If you cannot rule out a late handoff, do not resend.

For UNKNOWN, compare the authorized provider's acceptance records with the scoped invoice, attempt window and reminder history. Check the current balance and any manual sends. If accepted, avoid another message. If the provider confirms no acceptance, a human may choose an independent manual resend after checking the current recipient and eligibility. If evidence remains inconclusive, leave the job untouched and escalate. **Manual resend is independent and can duplicate an automatic message.** Never requeue UNKNOWN jobs in bulk or copy recipient data, link tokens or provider bodies into operational logs.

## Roll back

Set mode to off and disable the worker everywhere. Quiesce active processes, wait through outstanding lease deadlines, and inspect the queue per tenant. Expired SENDING jobs require the same investigation as UNKNOWN even while recovery polling is off. Reconcile pending and claimed work before deciding to start legacy mode. Legacy will skip invoices already marked OVERDUE. Preserve the queue and migration for inspection. Re-enabling the outbox worker will resume eligible pending work and resolve expired leases.

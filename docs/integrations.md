# API keys & outbound webhooks

Two ways to integrate: pull with an API key, or be pushed to with a webhook.

## API keys

Create one under **Settings → API keys**. The secret is shown **once** — only
its SHA-256 hash is stored, so it cannot be recovered afterwards. Give each
integration its own key so one can be revoked without disturbing the others.

```bash
curl -H "X-API-Key: ib_..." https://your-host/api/v1/invoices
```

- Works anywhere a JWT does; the two schemes coexist.
- Each key carries a role (`ADMIN` or `MEMBER`) and is scoped to one tenant.
- Actions are attributed in the audit log to the user who created the key.
- Revocation takes effect on the next request.
- `last used` is recorded at 5-minute resolution — enough to spot dead keys
  without turning every API call into a database write.

## Draft writes with an API key or bearer token

Read `GET /api/v1/invoices/{id}` and keep `data.draftRevision` **as a string**
alongside the exact document you reviewed. The list and the anonymous view omit
this value. A new draft starts at `"0"`. Every successful replacement, including
a line-only edit or a no-op, returns the next revision. A status or payment
change leaves this counter unchanged.

Supply one `X-Draft-Revision` header for these requests under `/api/v1/invoices/{id}`.

| Method | Suffix | Use the revision from |
| --- | --- | --- |
| PUT | none | The editable detail used to prepare the full body |
| DELETE | none | The document shown for confirmation |
| POST | `/send` | The reviewed detail, including when `skipEmail` is true |
| POST | `/issue-credit-note` | The reviewed credit note itself |

The authenticated `GET /api/v1/invoices/{id}/email-preview` also returns `data.draftRevision`.
Check that it matches the detail before confirming Send. Check the email
and customer defaults separately. Resend and the creation of a copy or
recurring template keep their existing contracts. Copies use saved data.

For example, after viewing revision `"3"` locally, save the reviewed body,
read back the returned detail and check that revision `"4"` is ready to send.

```sh
curl --fail-with-body -X PUT "$API/invoices/$ID" \
  -H "X-API-Key: $API_KEY" -H 'X-Draft-Revision: 3' \
  -H 'Content-Type: application/json' --data-binary @reviewed.json
# Separate, explicit confirmation after reviewing the replacement
curl --fail-with-body -X POST "$API/invoices/$ID/send" \
  -H "X-API-Key: $API_KEY" -H 'X-Draft-Revision: 4' \
  -H 'Content-Type: application/json' -d '{"skipEmail":true}'
```

- `400 INVALID_DRAFT_REVISION` means the value was missing or malformed. Use
  a single ASCII decimal from `0` through `9223372036854775807` without
  padding, sign or separators. Upgrade clients together before enabling writes.
  If an old browser tab receives this error, copy any unsaved edits before
  reloading. Reloading discards the in-memory form. Review the current draft
  again before applying the saved edits.
- `409 DRAFT_REVISION_CONFLICT` means someone saved first. Preserve your input,
  fetch the detail again, reconcile the versions and ask for confirmation.
  Never substitute a newer number into an old command automatically.
- `409 DRAFT_REVISION_EXHAUSTED` stops replacements permanently for this
  document. A closed draft or ineligible credit can also return a separate
  state conflict. Missing and out-of-scope IDs both return 404.
- If a reply is lost, read back the status and inspect delivery history before
  acting again. A revision check cannot guarantee exactly-once email delivery.
  A separate balance check runs under lock before a credit is issued.

The [issuer editor](phase7-evidence.md#optional-autosave) uses the same PUT for
manual and automatic saves. Each accepted replacement creates an audit entry.
For a stale revision, compare the saved customer, currency, dates, discount and
ordered line items as a group. Preserve the submitted note and terms separately.
Never treat identical values in a follow-up read as proof of which request won.
A fresh user decision is required before a new write after a conflict or lost response.

The issuer app can repeat a command once after a 401 and a successful token
refresh. It keeps the original body and revision. The same session and screen
must still be active, and connectivity must have remained available. A brief
disconnect during refresh cancels the retry even if the connection returns.
Leaving the page cannot cancel a write the server has already accepted.

## Outbound webhooks

Register an endpoint under **Settings → Webhooks** and pick the events you
care about: `INVOICE_SENT`, `INVOICE_VIEWED`, `INVOICE_PAID`,
`INVOICE_OVERDUE`, `CUSTOMER_CREATED`.

We POST JSON:

```json
{
  "type": "INVOICE_PAID",
  "occurredAt": "2026-08-02T10:00:00Z",
  "data": { "referenceType": "Invoice", "referenceId": "…", "subject": "INV-2026-0001" }
}
```

### Verifying the signature

Every request carries `X-InvoiceBuilder-Signature`, deliberately in the same
shape Stripe uses so you can reuse a familiar recipe:

```
X-InvoiceBuilder-Signature: t=<unix-seconds>,v1=<hex hmac-sha256>
```

The signed string is `"<timestamp>.<raw body>"`, keyed with your endpoint
secret. Compare with a constant-time function, and reject stale timestamps to
defeat replays.

### Delivery behaviour

- Queued **after** the originating transaction commits, so a rolled-back
  invoice never announces itself.
- Sent by a background job — a slow endpoint of yours never slows us down.
- Retried with exponential backoff (1, 2, 4, 8, 16, 32 minutes), then marked
  failed after 6 attempts. Return any 2xx to acknowledge.

### URL restrictions (and their limits)

Only public `http(s)` addresses are accepted. Loopback, link-local (including
the `169.254.169.254` cloud metadata address), private ranges, and non-HTTP
schemes are rejected — otherwise the sender would be a server-side request
forgery primitive (CWE-918).

This is checked twice: on registration, and again immediately before each
connection, because a hostname can resolve somewhere internal even if it
looked fine when registered. **It still does not close DNS rebinding**, where
the answer changes between check and connect. Deployments handling untrusted
tenants should egress-filter the sender process as well.

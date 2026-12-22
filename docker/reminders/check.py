"""Exercise the scheduled producer and worker in the disposable loopback Mailpit stack."""
from datetime import datetime, timedelta, timezone
from email import policy
from email.parser import BytesParser
import json
import time
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4


API = "http://127.0.0.1:18080/api/v1"
WEB = "http://127.0.0.1:15173"
MAILPIT = "http://127.0.0.1:18026/api/v1"
LOCAL = build_opener(ProxyHandler({}))


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def request(url, token=None, data=None, revision=None):
    headers = {"Content-Type": "application/json"}
    if revision is not None:
        headers["X-Draft-Revision"] = revision
    if token:
        headers["Authorization"] = "Bearer " + token
    body = json.dumps(data).encode() if data is not None else None
    with LOCAL.open(Request(url, data=body, headers=headers), timeout=8) as response:
        return response.read()


def api(path, token=None, data=None, revision=None):
    return json.loads(request(API + path, token, data, revision))["data"]


def create_overdue():
    # Establish that the isolated inbox exists before creating a synthetic account.
    json.loads(request(MAILPIT + "/messages"))
    unique = str(uuid4())
    recipient = f"reminder-{unique}@example.test"
    auth = api("/auth/register", data={
        "email": f"owner-{unique}@example.test",
        "password": "TestOnly9!" + str(uuid4()),
        "fullName": "Test Owner",
        "tenantName": "Studio " + unique,
        "defaultCurrency": "EUR",
    })
    token = auth["accessToken"]
    customer = api("/customers", token, {"name": "Reminder Test", "email": recipient})
    today = datetime.now(timezone.utc).date()
    invoice = api("/invoices", token, {
        "customerId": customer["id"],
        "currency": "EUR",
        "issueDate": str(today - timedelta(days=20)),
        "dueDate": str(today - timedelta(days=1)),
        "lineItems": [{"description": "Synthetic work", "unitPrice": "25.00", "quantity": "1"}],
    })
    sent = api("/invoices/" + invoice["id"] + "/send", token, {"skipEmail": True}, invoice["draftRevision"])
    require(sent["publicToken"], "Initial send did not issue a link")
    return dict(token=token, tenant_id=auth["user"]["tenantId"], invoice_id=invoice["id"], recipient=recipient,
                public_token=sent["publicToken"], number=sent["invoiceNumber"])


def check_accepted(fixture):
    query = urlencode({"query": "to:" + fixture["recipient"]})
    path = "/invoices/" + fixture["invoice_id"] + "/reminders"
    deadline = time.monotonic() + 40
    observed = None
    while time.monotonic() < deadline:
        messages = json.loads(request(MAILPIT + "/search?" + query))["messages"]
        history = api(path, fixture["token"])
        require(len(messages) <= 1 and len(history) <= 1, "Duplicate mail or history")
        if messages and history:
            if observed is None:
                observed = time.monotonic()
            # Allow two more full five-second sweeps after the first handoff.
            if time.monotonic() - observed >= 11:
                break
        time.sleep(1)
    else:
        raise RuntimeError("Timed out waiting for one stable email and history entry")
    require(history[0]["type"] == "AUTO_OVERDUE" and history[0]["recipient"] == fixture["recipient"],
            "Unexpected history type or recipient")
    raw = request(MAILPIT + "/message/" + messages[0]["ID"] + "/raw")
    message = BytesParser(policy=policy.default).parsebytes(raw)
    require(not any(part.get_filename() or part.is_attachment() or part.get_content_type() == "application/pdf"
                    for part in message.walk()), "Reminder included an attachment")
    body = message.get_body(preferencelist=("plain",)).get_content()
    require(WEB + "/i/" + fixture["public_token"] in body, "Unexpected public link")
    require("25.00" not in body, "Reminder contains a static amount")
    public = api("/public/invoices/" + fixture["public_token"])
    require(public["invoiceNumber"] == fixture["number"] and public["status"] == "OVERDUE"
            and public["amountDue"] == "25.00", "The anonymous link did not resolve to this invoice")
    print("PASS · 1 automatic history entry, 1 Mailpit message across 2 more sweeps, live link, no attachment")


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--enqueue-only", action="store_true",
                        help="Create a synthetic invoice for a paused worker and print its tenant ID")
    args = parser.parse_args()
    fixture = create_overdue()
    if args.enqueue_only:
        print(fixture["tenant_id"])
    else:
        check_accepted(fixture)

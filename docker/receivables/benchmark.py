"""Measure authenticated reads on a synthetic tenant in the disposable, reminders-off stack."""
import http.client
import json
import math
from pathlib import Path
import statistics
import subprocess
import time
from uuid import UUID, uuid4


compose = ["docker", "compose", "-p", "invoice-e2e", "-f",
           str(Path(__file__).resolve().parents[1] / "compose.e2e.yml"), "exec", "-T"]
subprocess.run([*compose, "backend", "sh", "-c", 'test "$REMINDER_MODE" = off'], check=True)
client = http.client.HTTPConnection("127.0.0.1", 18080, timeout=15)
headers = {"Content-Type": "application/json"}


def api(path, body=None):
    client.request("POST" if body else "GET", "/api/v1/" + path,
                   json.dumps(body) if body else None, headers)
    response = client.getresponse()
    payload = response.read()
    if not 200 <= response.status < 300:
        raise RuntimeError(f"{path} returned {response.status}")
    return json.loads(payload)["data"]


token = api("auth/register", {
    "email": f"scale-{uuid4()}@example.test", "password": f"TestOnly9!{uuid4()}",
    "fullName": "Local Benchmark", "tenantName": f"Scale {uuid4()}", "defaultCurrency": "EUR"
})["accessToken"]
headers["Authorization"] = "Bearer " + token
customer = UUID(api("customers", {"name": "Synthetic sample", "email": "sample@example.test"})["id"])
subprocess.run([*compose, "postgres", "psql", "-U", "e2e", "-d", "invoice_e2e",
                "-X", "-v", "ON_ERROR_STOP=1"], text=True, check=True, input=f"""
    insert into invoice (tenant_id, customer_id, invoice_number, status, doc_type,
                         currency, issue_date, due_date, total, amount_paid, credited_amount)
    select c.tenant_id, c.id, 'BENCH-' || n, 'SENT', 'INVOICE', 'EUR',
           current_date - 365, current_date - n % 120, 100.00, 30.00, 20.00
    from customer c cross join generate_series(1, 10000) n where c.id = '{customer}';
    analyze invoice;
""")

samples = []
for i in range(35):
    start = time.perf_counter()
    page = api("receivables?currency=EUR&size=25")
    elapsed = (time.perf_counter() - start) * 1000
    if (page["totalElements"] != 10000 or len(page["rows"]) != 25
            or page["summaries"][0]["open"] != "500000.00"):
        raise RuntimeError("Unexpected page or balance")
    if i >= 5:
        samples.append(elapsed)
client.close()
p95 = sorted(samples)[math.ceil(len(samples) * .95) - 1]
print("ms", ", ".join(f"{ms:.1f}" for ms in samples))
print(f"median {statistics.median(samples):.1f} ms, p95 {p95:.1f} ms, max {max(samples):.1f} ms")
if p95 > 500:
    raise SystemExit("p95 above 500 ms")

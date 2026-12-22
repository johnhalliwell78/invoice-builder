"""Probe the restricted demo edge. Use only with this disposable Compose stack."""

import http.client
import json
import os
from pathlib import Path
import re
import ssl
import subprocess
import time


host = os.environ.get("DEMO_HOST", "localhost")
port = int(os.environ.get("DEMO_TLS_PORT", "18443"))
route = "/i/example-eur-100"
api = "/api/v1/public/invoices/example-eur-100"
tls = ssl.create_default_context()
if host == "localhost":
    # Trust only the demo container's public CA certificate for this process.
    env_file = os.environ.get("DEMO_LOCAL_ENV")
    options = ["--env-file", env_file] if env_file else []
    cert = subprocess.check_output(
        ["docker", "compose", *options, "-f", str(Path(__file__).resolve().parents[1] / "compose.demo.yml"),
         "exec", "-T", "edge", "cat", "/data/caddy/pki/authorities/local/root.crt"],
        text=True,
    )
    tls = ssl.create_default_context(cadata=cert)


def request(method, path, expected):
    conn = http.client.HTTPSConnection(host, port, context=tls, timeout=8)
    try:
        conn.request(method, path)
        response = conn.getresponse()
        if response.status != expected:
            raise SystemExit(f"{method} {path} expected {expected}, got {response.status}")
        return response.headers, response.read()
    finally:
        conn.close()


# An edge can start several seconds before its certificate is available.
for attempt in range(10):
    try:
        headers, _ = request("GET", "/", 302)
        break
    except (ConnectionError, ssl.SSLError):
        if attempt == 9:
            raise
        time.sleep(2)
if headers["Location"] != route:
    raise SystemExit("The demo landing page must redirect to the public fixture")

_, html = request("GET", route, 200)
assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html.decode())
if not any(path.endswith(".js") for path in assets):
    raise SystemExit("No application script found")
for path in assets:
    headers, _ = request("GET", path, 200)
    if headers.get_content_type() == "text/html":
        raise SystemExit(f"Missing static asset {path}")

for path in [
    "/register", "/login", "/settings", "/i/other", "/ws/info", "/actuator/health",
    "/reports/cash-activity", "/api/v1/reports/cash-activity",
    "/api/v1/reports/cash-activity?from=2026-02-01&to=2026-02-28",
    "/receivables", "/api/v1/receivables", "/actuator/prometheus", "/actuator/metrics",
    "/v3/api-docs", "/api/v1/invoices", "/api/v1/api-keys", "/api/v1/webhooks",
    "/api/v1/public/invoices/other", api + "/checkout", route + "?payment=success",
]:
    request("GET", path, 404)
for path in [
    "/api/v1/auth/register", "/api/v1/auth/refresh", "/api/v1/api-keys", "/api/v1/webhooks",
    "/api/v1/public/stripe/webhook", api + "/checkout", api, route,
]:
    request("POST", path, 404)
for method in ["PUT", "PATCH", "DELETE", "OPTIONS"]:
    request(method, api, 404)

headers, body = request("GET", api, 200)
data = json.loads(body)["data"]
if (
    "no-store" not in headers.get("Cache-Control", "")
    or data["paymentEnabled"] is not False
    or data["invoiceNumber"] != "DEMO-001"
    or data["currency"] != "EUR"
    or data["status"] != "VIEWED"
    or data.get("amountDue") != "80.00"
    or data.get("creditedAmount") != "20.00"
    or data.get("overpayment") != "0.00"
    or len(data["lineItems"]) != 1
):
    raise SystemExit("The public invoice does not match the read-only demo contract")
print(f"Verified HTTPS, application assets, denied routes and EUR 80.00 due at https://{host}:{port}{route}")

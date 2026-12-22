"""Verify the private metrics overlay against a fresh, paused invoice-e2e project."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.parse import urlencode

DOCKER = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(DOCKER))
from reminders.check import api, check_accepted, create_overdue, require

STATES = {"PENDING", "CLAIMED", "SENDING", "ACCEPTED", "UNKNOWN", "SUPPRESSED", "FAILED"}
OUTCOMES = {"ACCEPTED", "UNKNOWN", "SUPPRESSED", "FAILED", "RETRY"}
DISPATCH = {"reminder_attempts_total", "reminder_dispatch_seconds_count",
            "reminder_dispatch_seconds_sum", "reminder_dispatch_seconds_max"}
AGE = "reminder_oldest_due_seconds"


def compose(*args, worker=False):
    command = ["docker", "compose", "-p", "invoice-e2e", "-f", "compose.e2e.yml",
               "-f", "compose.reminders.yml", "-f", "compose.observability.yml"]
    env = dict(os.environ, REMINDER_WORKER_ENABLED=str(worker).lower())
    return subprocess.check_output([*command, *args], cwd=DOCKER, env=env, text=True, timeout=180).strip()


def verify_stack():
    for service, port, host in [("backend", 8080, 18080), ("mailpit", 8025, 18026), ("grafana", 3000, 13000)]:
        require(compose("port", service, str(port)) == f"127.0.0.1:{host}", "Unexpected E2E port")
    compose("exec", "-T", "backend", "sh", "-ec", """
        test "$DATABASE_URL" = jdbc:postgresql://postgres:5432/invoice_e2e
        test "$REMINDER_MODE" = outbox
        test "$REMINDER_WORKER_ENABLED" = false
        test "$MAIL_HOST" = mailpit
        test "$MAIL_PORT" = 1025
        test -z "$SENDGRID_API_KEY"
    """)
    require(compose("exec", "-T", "postgres", "psql", "-U", "e2e", "-d", "invoice_e2e",
                    "-Atc", "select count(*) from invoice") == "0", "Use a fresh disposable E2E stack")


def sample():
    query = urlencode({"query": '{__name__=~"reminder_.+"} and on(instance,job) (up == 1)'})
    raw = compose("exec", "-T", "prometheus", "wget", "-qO-", "http://127.0.0.1:9090/api/v1/query?" + query)
    values = {}
    for item in json.loads(raw)["data"]["result"]:
        labels = item["metric"]
        name = labels.pop("__name__")
        require(labels.pop("job") == "reminders" and labels.pop("instance") == "reminder-target:9091",
                "Unexpected scrape target")
        if name == "reminder_jobs":
            tag = labels.pop("state")
            require(tag in STATES, "Unexpected state")
        elif name in DISPATCH:
            tag = labels.pop("outcome")
            require(tag in OUTCOMES, "Unexpected outcome")
        else:
            require(name == AGE, "Unexpected series")
            tag = ""
        require(not labels, "Unexpected metric labels")
        values[name, tag] = float(item["value"][1])
    if values:
        require(len(values) == len(STATES) + len(DISPATCH) * len(OUTCOMES) + 1, "Incomplete scrape")
    return values


def wait_for(predicate):
    deadline = time.monotonic() + 65
    while time.monotonic() < deadline:
        values = sample()
        if values and predicate(values):
            return values
        time.sleep(1)
    raise RuntimeError("Timed out waiting for reminder metrics")


def restart(enabled):
    compose("up", "--no-deps", "--no-build", "--force-recreate", "-d", "--wait", "backend", worker=enabled)


def pending():
    values = wait_for(lambda v: v["reminder_jobs", "PENDING"] == 1 and v[AGE, ""] > 0)
    older = wait_for(lambda v: v["reminder_jobs", "PENDING"] == 1 and v[AGE, ""] > values[AGE, ""])
    print(f"PASS · 1 pending, age {values[AGE, '']:.1f} → {older[AGE, '']:.1f} seconds", flush=True)


def completed(v, outcome):
    return (v["reminder_jobs", "PENDING"] == 0 and v[AGE, ""] == 0 and v["reminder_jobs", outcome] == 1
            and v["reminder_attempts_total", outcome] == 1 and v["reminder_dispatch_seconds_count", outcome] == 1
            and v["reminder_dispatch_seconds_sum", outcome] > 0)


def main():
    verify_stack()
    initial = wait_for(lambda v: all(v["reminder_jobs", state] == 0 for state in STATES))
    print(f"PASS · {len(initial)} series, bounded state/outcome labels plus job and instance", flush=True)
    uncertain = create_overdue()
    pending()
    try:
        compose("stop", "mailpit")
        restart(True)
        wait_for(lambda v: completed(v, "UNKNOWN"))
        print("PASS · SMTP unavailable, 1 UNKNOWN", flush=True)
    finally:
        compose("start", "mailpit")

    restart(False)
    wait_for(lambda v: v["reminder_jobs", "UNKNOWN"] == 1 and v["reminder_attempts_total", "UNKNOWN"] == 0)
    accepted = create_overdue()
    pending()
    restart(True)
    check_accepted(accepted)
    wait_for(lambda v: completed(v, "ACCEPTED") and v["reminder_jobs", "UNKNOWN"] == 1)
    require(not api("/invoices/" + uncertain["invoice_id"] + "/reminders", uncertain["token"]),
            "Uncertain delivery acquired an accepted history entry")
    print("PASS · pending and age reset to zero, 1 ACCEPTED, 1 UNKNOWN across restarts")


if __name__ == "__main__":
    main()

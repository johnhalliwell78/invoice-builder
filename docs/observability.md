# Observe automatic reminders locally

The optional `observability` profile counts jobs across the **disposable invoice-e2e database**. Only the operator running this drill should see the aggregate. Leave it off in development, in the recipient demo and on any public service.

## Run the outage drill

Use Docker with Compose v2, OpenSSL and Python 3 from the repository root. Check `docker compose ls -a` first. Start with no existing `invoice-e2e` project and free loopback ports 13000, 15173, 18026 and 18080. The script stops and starts this project's Mailpit container and recreates its backend three times. It requires an empty invoice table and a paused worker. Do not run browser scenarios concurrently.

```sh
export IB_OBS_SECRETS="$(mktemp -d /tmp/ib-observe.XXXXXXXX)"
chmod 0700 "$IB_OBS_SECRETS"
for name in scrape grafana; do
  openssl rand -hex 32 > "$IB_OBS_SECRETS/$name"
  chmod 0444 "$IB_OBS_SECRETS/$name"
done

invoice_observe() {
  docker compose -p invoice-e2e -f docker/compose.e2e.yml \
    -f docker/compose.reminders.yml -f docker/compose.observability.yml "$@"
}
REMINDER_WORKER_ENABLED=false invoice_observe up --build -d --wait
python3 docker/observability/check.py
```

Keep the temporary directory private. Its individual files must be readable by the non-root service users. Compose mounts each file only into its consumers. Grafana uses `admin` and the contents of `$IB_OBS_SECRETS/grafana`. Open [Automatic reminders](http://127.0.0.1:13000/d/invoice-reminders/automatic-reminders) during or immediately after the drill. The dashboard shows the last five minutes in UTC.

1. A synthetic invoice enters `PENDING`. The worker is paused. Its age rises between two five-second scrapes.
2. With Mailpit stopped, the worker starts. The failed handoff becomes `UNKNOWN`. There is no accepted history entry. Mailpit is restarted even if the check fails.
3. Restarting with claims paused restores the unknown count from PostgreSQL. The process counters restart at zero.
4. A second synthetic invoice waits for two scrapes. Resuming claims delivers one link-only reminder. After two further sweeps, there is one history entry, no duplicate, zero pending jobs, zero age and one unresolved `UNKNOWN`.

The worker remains enabled after a successful check. Follow [reminder operations](reminder-operations.md) to inspect uncertain sends. Never replay them automatically.

### Backend restarts with Docker Compose 2.19.1

The backend needs two networks. Its default network reaches PostgreSQL, Redis and Mailpit. The internal `telemetry` network carries the `reminder-target` alias for the management connector. The overlay gives the default network explicit priority so a forced recreation retains both attachments. Keep the management port private.

If a restart reports `UnknownHostException: postgres`, check the backend's networks before investigating email delivery. Use the project from the drill above.

```sh
docker inspect --format '{{range $n, $_ := .NetworkSettings.Networks}}{{println $n}}{{end}}' "$(invoice_observe ps -aq backend)"
```

Expect both `invoice-e2e_default` and `invoice-e2e_telemetry`. A failed startup does not establish the outcome of a mail handoff. Inspect the job and history before taking further action.

### Local drill evidence · 18 December 2026

The isolated run used the Java 21 boot JAR, PostgreSQL 16, Mailpit, Prometheus 3.13.7 and Grafana 13.3.3 on separate loopback ports. The first pending age rose from 4.7 to 9.7 seconds. After the outage, the second rose from 4.8 to 9.7 seconds. The [paused dashboard](images/reminders-paused.png) shows both the new pending job and the earlier unknown handoff. The [resumed dashboard](images/reminders-resumed.png) shows zero pending and one unknown.

Prometheus returned 28 reminder series. Seven job states and one age gauge came from PostgreSQL. Five outcomes each had a counter and three timer series. The only application labels were `state` and `outcome`. Prometheus added the constant scrape target labels `job="reminders"` and `instance="reminder-target:9091"`. No job ID or other business identifier appeared.

After removing the overlay and rebuilding the backend, both application probes returned HTTP 200 with `UP`. Anonymous requests, a valid owner JWT and an active admin API key each received HTTP 401 from both `/actuator/metrics` and `/actuator/prometheus`. The same JWT and API key succeeded on the protected application control route.

## Interpret the readings

| Metric | Meaning |
|---|---|
| `reminder_jobs{state}` | Current rows in each of PENDING, CLAIMED, SENDING, ACCEPTED, SUPPRESSED, FAILED and UNKNOWN. Terminal counts include historical rows. |
| `reminder_oldest_due_seconds` | Seconds past the earliest pending `next_attempt_at`, zero when no attempt is due. A pending retry scheduled in the future can have zero age. |
| `reminder_attempts_total{outcome}` | Worker results observed by this process. The allowed outcomes are ACCEPTED, UNKNOWN, SUPPRESSED, FAILED and RETRY. |
| `reminder_dispatch_seconds_count`, `_sum`, `_max` | Timings by outcome from preparation through handoff and completion. The dashboard divides sum by count for outcomes with at least one attempt. |

One PostgreSQL aggregate supplies the gauges, cached for one second. A failed read produces `NaN`. When the target is down or a panel has no data, check scrape health before interpreting queue depth. Dispatch uses in-memory counters and timers and never contacts Prometheus or Grafana. A crashed worker can leave a durable row without recording a process metric.

```sh
invoice_observe exec -T prometheus wget -qO- 'http://127.0.0.1:9090/api/v1/query?query=up'
invoice_observe exec -T prometheus wget -qO- 'http://127.0.0.1:9090/api/v1/label/__name__/values'
```

The [separate management connector](https://docs.spring.io/spring-boot/3.4/reference/actuator/monitoring.html) binds to the backend's internal network alias on port 9091. The only authorized request there is a GET to `/actuator/prometheus` with the dedicated `prometheus` Basic identity. The ordinary API, JWT and API-key principals have no scrape access. HTTP Basic here assumes a local isolated Docker network. Never publish that port. The application keeps its existing readiness and liveness URLs. The default profile disables Prometheus export and the JSON metrics endpoint.

[Prometheus](https://prometheus.io/docs/prometheus/latest/configuration/configuration/) uses a password file and has no host port. The provisioned [Grafana](https://grafana.com/docs/grafana/latest/administration/provisioning/) viewer is loopback-only. Both image tags are pinned by digest in the overlay. Credentials, tokens, addresses and document or tenant identifiers do not belong in labels, screenshots or logs.

## Remove the overlay

Only tear down the disposable project created above. Keep the secrets directory until Compose has finished reading the configuration.

```sh
if invoice_observe down -v && test -d "$IB_OBS_SECRETS"; then
  rm "$IB_OBS_SECRETS/scrape" "$IB_OBS_SECRETS/grafana" </dev/null
  rmdir "$IB_OBS_SECRETS"
  unset IB_OBS_SECRETS
fi
```

Recreate the ordinary E2E stack using only `docker/compose.e2e.yml`. Confirm `curl -fsS http://127.0.0.1:18080/actuator/health/readiness` returns `UP` and run the browser gate in [the contributor guide](../AGENTS.md). No monitoring container or scrape credential is needed.

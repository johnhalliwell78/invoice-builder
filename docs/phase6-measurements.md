# Phase 6 · Local benchmark data

[Results and limitations](phase6-evidence.md#measurements) · [Benchmark script](../frontend/scripts/measure-reconciliation.mjs) · [Protocol](superpowers/plans/2026-12-19-phase6-roadmap.md#measurement-protocol)

Measured on 19 December 2026 on an Apple M1 Pro with 10 CPU cores, 32 GiB RAM, Darwin 24.5.0 arm64, Docker, PostgreSQL 16.14, Node 24.23.0, Vite 6.4.2 production bundles and Chromium 161.0.8219.4 at 1360 × 960. Local loopback only. No bandwidth or CPU throttling. The fixture has 10,000 recorded bank transfers and 10,000 synthetic rows, all unique EUR matches. The 367,838-byte CSV includes the header.

The [harness](../frontend/e2e/worker-harness.ts) runs the same review code inline in a temporary, separate Vite build. The production application has no benchmark route. Each series has one first trial, five additional untimed warm-ups, then 30 sequential trials. The first trial follows page setup and the initial report load. It does not include starting the server. The 29th value in ascending order gives each p95. Quantiles are calculated independently and should not be added. All times below are in milliseconds. Columns labelled Tasks count main-thread long tasks.

- **Read** spans sending the report request through constructing the worker, including JSON decoding, schema validation, checking the totals and projecting bank receipts. **Compare** spans activating Compare through two animation frames after the first result row appears.
- **Parse** includes file reading and validation. **Match** builds the indexes. **Send** measures the synchronous start message. **Transport** is the time between creating the worker and receiving its result, minus parse and match. It includes startup, sending, scheduling and the return message. **Render** runs from that result through the two animation frames.
- **Drift** measures the maximum delay beyond a four-millisecond interval during each run. The worker probe starts before sending the receipt list and ends at paint. The inline probe covers the same local review code plus an eight-millisecond timer window. The inline duration excludes the HTTP read, UI rendering and the timer window. The two drift readings are responsiveness indicators.
- **Cancel drift** is the delay past a callback scheduled one millisecond after submitting work. **Cancel paint** starts when that callback is due and ends two frames after the picker clears. Each cancelled run requires the worker to terminate and the results to disappear. The last cycle adds 500 ms to observe late replies.

## Before and after

**Initial** enriched the ledger before the limit. **Bounded** materialized the limited set first and avoided looking up equal partials by invoice. **Repeat** used the bounded SQL after recreating the database and running the browser suite. Four of the 30 reads took almost three seconds each. **Replanned** disabled cached server plans for this statement alone. It ran after a fresh browser suite with no manual statistics refresh or API restart. Only the read and end-to-end timings are compared across earlier builds. The initial build had a 57,861-byte worker and checked counts and the first page. Later builds had a 57,951-byte worker and also checked every page in the isolated harness.

| Trial | Initial read | Initial compare | Bounded read | Bounded compare | Repeat read | Repeat compare | Replanned read | Replanned compare |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| p95 | 1252.7 | 1349.1 | 171.2 | 283.2 | 3075.7 | 3183 | 142.7 | 249.9 |
| First | 1239.1 | 1348.9 | 155.2 | 283.1 | 3045.9 | 3168.1 | 163.5 | 281.3 |
| 1 | 1119.5 | 1216.9 | 150.7 | 266.7 | 121.6 | 234.1 | 129.4 | 232.6 |
| 2 | 1214.6 | 1317.4 | 136.5 | 233.3 | 106.9 | 216.8 | 132.9 | 234 |
| 3 | 1192.5 | 1284.1 | 145.7 | 249.9 | 2991.8 | 3098.3 | 113.6 | 216.6 |
| 4 | 1141.5 | 1233.3 | 141 | 250 | 3075.7 | 3183 | 113.3 | 215.3 |
| 5 | 1187.5 | 1283.2 | 171.2 | 283.2 | 131 | 233.3 | 119.1 | 215.7 |
| 6 | 1158.6 | 1249.5 | 183.6 | 283.3 | 130.1 | 233.2 | 120.8 | 233 |
| 7 | 1109 | 1199.8 | 146.9 | 249.9 | 113.2 | 216.5 | 148.7 | 249.9 |
| 8 | 1108.1 | 1200.7 | 160 | 266.6 | 119.9 | 216.6 | 128.1 | 234.2 |
| 9 | 1109.9 | 1199.8 | 135.7 | 233.2 | 128.2 | 233.3 | 139.4 | 249.6 |
| 10 | 1187.3 | 1300.9 | 132.2 | 249.9 | 109 | 216.6 | 106.5 | 214.9 |
| 11 | 1252.7 | 1349.1 | 130.7 | 233.3 | 134.7 | 233.2 | 113.6 | 215.7 |
| 12 | 1159.8 | 1249.6 | 138.4 | 249.9 | 3076.8 | 3183.3 | 115.4 | 216.5 |
| 13 | 1102.6 | 1200 | 138.3 | 249.9 | 3036.5 | 3149.9 | 142.7 | 251.1 |
| 14 | 1120.2 | 1216.4 | 134.3 | 233.3 | 184.8 | 283.3 | 120.9 | 214.7 |
| 15 | 1106.8 | 1200.8 | 129.6 | 233.2 | 127.1 | 233.3 | 131.1 | 233.3 |
| 16 | 1240.5 | 1334 | 134.4 | 233.3 | 110.1 | 216.5 | 112.2 | 216.7 |
| 17 | 1278.7 | 1366.5 | 141.6 | 249.8 | 121 | 233.1 | 120.9 | 216.7 |
| 18 | 1175.3 | 1266.2 | 128 | 233.2 | 112.8 | 216.6 | 117 | 216.8 |
| 19 | 1141.9 | 1233.8 | 159.9 | 266.7 | 124.8 | 233.3 | 117.7 | 233.1 |
| 20 | 188.8 | 283.3 | 130.1 | 233.2 | 161.7 | 266.6 | 118 | 218.5 |
| 21 | 105.5 | 200.9 | 131 | 250 | 120.7 | 216.4 | 122.1 | 216.6 |
| 22 | 167.4 | 267.4 | 121 | 233.3 | 122.4 | 233.3 | 112.3 | 216.5 |
| 23 | 105.7 | 199.8 | 143.7 | 249.9 | 116.9 | 216.7 | 115.9 | 216.7 |
| 24 | 114.6 | 216.4 | 128.9 | 233.3 | 131.2 | 233.3 | 127.9 | 235 |
| 25 | 95.4 | 183.6 | 133.4 | 233.2 | 121.9 | 233.3 | 119.7 | 233.2 |
| 26 | 121.8 | 216 | 131 | 233.4 | 127.2 | 233.2 | 121.6 | 234.9 |
| 27 | 117.5 | 216.6 | 129.4 | 233.2 | 106.1 | 216.7 | 126.2 | 232.4 |
| 28 | 104.9 | 200 | 131.5 | 233.2 | 110.5 | 216.7 | 121.8 | 234.5 |
| 29 | 98.7 | 182.9 | 124.1 | 233.2 | 109 | 216.6 | 116.9 | 216.5 |
| 30 | 98.3 | 184.3 | 147.3 | 249.9 | 127.3 | 233.3 | 115.9 | 217.9 |

## Sudden imports after small reads

Both earlier builds in this table used one-shot prepared statements. Each started after 24 single-event reads, followed by a new 10,000-event tenant. **Small** used the first version of the reversal lookup. **Skew** restricted that lookup to payment ID. Both exposed a slow first Compare despite acceptable warm samples. A separate instrumented run captured the invoice lookup described in the [query plans](phase6-evidence.md#query-plans). It is excluded from the performance comparison because database diagnostics were enabled. **Final** also uses row IDs to look up invoices and payments, with separate tenant checks.

| Trial | Small read | Small compare | Skew read | Skew compare | Final read | Final compare |
|---|---:|---:|---:|---:|---:|---:|
| p95 | 242.4 | 351.7 | 154.7 | 266.6 | 162.8 | 266.3 |
| First | 2711.4 | 2832 | 2661.5 | 2783.1 | 143.8 | 266.4 |
| 1 | 131.2 | 232.4 | 144.8 | 251 | 132.1 | 233.2 |
| 2 | 123.9 | 217.8 | 148.3 | 248.6 | 116.7 | 216.7 |
| 3 | 137.1 | 249.2 | 142.3 | 251.2 | 113.9 | 216.6 |
| 4 | 122.1 | 232.7 | 129.2 | 234.1 | 122.2 | 233.4 |
| 5 | 137 | 234.3 | 154.7 | 266.9 | 119.2 | 216.5 |
| 6 | 136.7 | 233.2 | 135.8 | 233.7 | 120.3 | 233.3 |
| 7 | 135.9 | 249.9 | 132 | 233.5 | 124 | 233.3 |
| 8 | 282.1 | 467.5 | 142.5 | 250.4 | 141.2 | 249.9 |
| 9 | 242.4 | 351.7 | 127.5 | 231.4 | 115.1 | 216.6 |
| 10 | 118.1 | 216.7 | 126.1 | 234.1 | 114.2 | 216.6 |
| 11 | 119.8 | 218.3 | 141.9 | 249.6 | 132.4 | 233.3 |
| 12 | 132.4 | 233.3 | 162.7 | 266.6 | 129.2 | 233.1 |
| 13 | 120.1 | 232.3 | 136.3 | 251.3 | 120.8 | 233.3 |
| 14 | 118.2 | 216 | 138 | 251.6 | 123.8 | 233.3 |
| 15 | 122.4 | 233.7 | 143.1 | 248.4 | 121.4 | 216.5 |
| 16 | 118.9 | 233.3 | 128.4 | 234.6 | 116.6 | 216.6 |
| 17 | 125.3 | 231.8 | 126.2 | 231.8 | 115.5 | 216.6 |
| 18 | 118.1 | 215.5 | 143.2 | 250.1 | 117.9 | 216.5 |
| 19 | 115.1 | 216.1 | 129.4 | 233 | 114.9 | 216.6 |
| 20 | 127.5 | 231.3 | 136.3 | 232.2 | 129.9 | 233.3 |
| 21 | 122.3 | 235.2 | 135.4 | 249 | 188.6 | 300 |
| 22 | 120.2 | 231.8 | 136.6 | 249.8 | 126.5 | 233.3 |
| 23 | 130.1 | 233.2 | 127.6 | 231.9 | 126.4 | 233.2 |
| 24 | 122 | 234.4 | 135 | 233.4 | 144.2 | 248.6 |
| 25 | 122 | 233.2 | 142.4 | 249.7 | 138.4 | 251.6 |
| 26 | 119.4 | 233.2 | 130.5 | 232.4 | 162.8 | 265.5 |
| 27 | 133.4 | 231.2 | 126.1 | 234.9 | 135.7 | 249.7 |
| 28 | 123.3 | 231.3 | 143.4 | 249.4 | 137.7 | 250 |
| 29 | 116.6 | 233.2 | 125.5 | 232.9 | 126.8 | 233.2 |
| 30 | 121.7 | 233.3 | 125.4 | 233.4 | 153.7 | 266.3 |

## Initial report load

On the final build, the first report XHR from send to load end took 193.6 ms after the browser suite and 194.8 ms after 24 single-event reads. This is measured before activating Compare. It excludes any remaining work to display the cash table. The first trial in the tables is the first comparison and includes a second, freshly validated report.

## Release after the browser suite

### Worker trials for release after the browser suite

| Trial | Read | Compare | Parse | Match | Send | Drift | Transport | Render | Tasks | Longest |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| p95 | 183.9 | 282.8 | 42.3 | 10 | 3.2 | 4.5 | 16.7 | 49.3 | 0 | 0 |
| First | 180.8 | 297.6 | 44.7 | 9.4 | 3.8 | 5.5 | 23.3 | 38.9 | 0 | 0 |
| 1 | 141.3 | 251.8 | 39.6 | 9.1 | 2.3 | 3.3 | 15.3 | 46.1 | 0 | 0 |
| 2 | 118.2 | 216.4 | 40.8 | 8.9 | 2.6 | 4.2 | 13.3 | 34.8 | 0 | 0 |
| 3 | 121.3 | 233.3 | 40.7 | 8.6 | 2.3 | 3.1 | 13 | 49.3 | 0 | 0 |
| 4 | 121.7 | 233.3 | 40.8 | 9.4 | 2.8 | 3.2 | 13.6 | 47.5 | 0 | 0 |
| 5 | 128.4 | 231.7 | 41.1 | 8.9 | 2.7 | 3.4 | 13.4 | 39.5 | 0 | 0 |
| 6 | 115.7 | 216.9 | 40.4 | 8.2 | 2.4 | 2.9 | 12.6 | 39.6 | 0 | 0 |
| 7 | 146 | 265.2 | 43.9 | 10 | 3.2 | 3.2 | 16.2 | 48.8 | 0 | 0 |
| 8 | 120.3 | 232.4 | 40.4 | 8.5 | 3 | 2.9 | 13.9 | 48.8 | 0 | 0 |
| 9 | 113.2 | 217.4 | 41.7 | 8.1 | 2.7 | 3.2 | 13.3 | 40.7 | 0 | 0 |
| 10 | 124.9 | 233 | 39.1 | 7.8 | 2.3 | 3.2 | 15.9 | 44.9 | 0 | 0 |
| 11 | 128.7 | 231.4 | 40.4 | 8 | 2.5 | 3.3 | 12.7 | 41.2 | 0 | 0 |
| 12 | 118.1 | 216.8 | 39.7 | 8.3 | 2.7 | 2.3 | 12.9 | 37.5 | 0 | 0 |
| 13 | 109.8 | 217.6 | 39.3 | 7.2 | 2.2 | 3.1 | 15.3 | 45.7 | 0 | 0 |
| 14 | 118.6 | 214.5 | 42.3 | 8.1 | 2.5 | 4.3 | 13 | 32.1 | 0 | 0 |
| 15 | 126.8 | 232.2 | 40.2 | 7.1 | 2.5 | 2.5 | 12.6 | 45.1 | 0 | 0 |
| 16 | 107.5 | 217.7 | 39.2 | 7.8 | 2.5 | 3.2 | 16.8 | 46.1 | 0 | 0 |
| 17 | 123.2 | 233 | 42 | 10 | 3.4 | 4.8 | 16.7 | 40.7 | 0 | 0 |
| 18 | 127.9 | 232 | 41.1 | 8.5 | 2.6 | 2.6 | 13.6 | 40.5 | 0 | 0 |
| 19 | 191.5 | 300.3 | 39.5 | 8.8 | 2.5 | 2.2 | 14.1 | 46 | 0 | 0 |
| 20 | 183.9 | 282.5 | 41.6 | 7.7 | 2.7 | 2.5 | 13.2 | 35.7 | 0 | 0 |
| 21 | 180 | 282.8 | 39.9 | 7.6 | 2.3 | 3.1 | 13.5 | 41.4 | 0 | 0 |
| 22 | 127.6 | 233.2 | 39.5 | 8.3 | 2.3 | 2.4 | 16.1 | 41.4 | 0 | 0 |
| 23 | 166.3 | 267 | 38.2 | 8 | 2.7 | 2.7 | 13.8 | 40.3 | 0 | 0 |
| 24 | 130.5 | 232.9 | 40.1 | 7.4 | 2.4 | 3.5 | 14.3 | 40.3 | 0 | 0 |
| 25 | 169.8 | 265.6 | 39.5 | 8 | 2.5 | 4.5 | 15.5 | 32.5 | 0 | 0 |
| 26 | 131.7 | 233.3 | 40.2 | 7.9 | 2.7 | 2.7 | 13.1 | 40 | 0 | 0 |
| 27 | 135.9 | 250 | 41.2 | 9.5 | 2.7 | 2.6 | 13.2 | 49.8 | 0 | 0 |
| 28 | 139 | 249.2 | 41 | 9 | 2.5 | 2.4 | 15.9 | 43.9 | 0 | 0 |
| 29 | 128.1 | 234.6 | 40.3 | 8.4 | 2.4 | 2.4 | 12 | 45.3 | 0 | 0 |
| 30 | 133.2 | 233.3 | 41.5 | 8.1 | 2.7 | 2.3 | 13 | 37.2 | 0 | 0 |

### Cancel and inline trials for release after the browser suite

| Trial | Cancel drift | Cancel paint | Inline | Parse | Match | Inline drift |
|---|---:|---:|---:|---:|---:|---:|
| p95 | 3.3 | 34.8 | 42.8 | 32.6 | 10.9 | 38.9 |
| First | 2.7 | 21.6 | 48.6 | 39.8 | 8.8 | 44.7 |
| 1 | 3 | 18.7 | 42.7 | 31.8 | 10.9 | 38.7 |
| 2 | 2.6 | 22.3 | 38.4 | 30.5 | 7.9 | 34.4 |
| 3 | 2.7 | 33.6 | 36.7 | 31.3 | 5.4 | 32.8 |
| 4 | 3 | 28.3 | 37.5 | 30.5 | 6.9 | 33.5 |
| 5 | 2.9 | 24.3 | 37.4 | 31.3 | 6 | 33.4 |
| 6 | 3.3 | 31.7 | 36.7 | 30.6 | 6.1 | 32.7 |
| 7 | 3 | 26.9 | 37.8 | 30.6 | 7.2 | 33.8 |
| 8 | 2.6 | 32.5 | 37.2 | 30.7 | 6.5 | 33.2 |
| 9 | 2.6 | 30.9 | 40 | 30.5 | 9.4 | 36 |
| 10 | 2.9 | 19.1 | 38.5 | 31.4 | 7.1 | 34.6 |
| 11 | 2.9 | 18.9 | 39.9 | 30.6 | 9.3 | 35.9 |
| 12 | 2.9 | 32.3 | 38.6 | 30.5 | 8.1 | 34.6 |
| 13 | 3 | 30.9 | 39.9 | 31 | 8.9 | 36 |
| 14 | 2.8 | 18.7 | 41 | 30.5 | 10.5 | 37 |
| 15 | 3.1 | 34.5 | 39.1 | 31.6 | 7.4 | 35 |
| 16 | 2.8 | 20.2 | 38.3 | 32.2 | 6 | 34.3 |
| 17 | 2.9 | 34.1 | 39.1 | 32.3 | 6.8 | 35.2 |
| 18 | 2.6 | 32 | 39 | 32.1 | 6.9 | 35 |
| 19 | 3 | 34.8 | 38.9 | 32.6 | 6.3 | 34.9 |
| 20 | 3.1 | 31.9 | 39.1 | 31.4 | 7.7 | 35.1 |
| 21 | 2.6 | 26.8 | 39.9 | 32.3 | 7.6 | 36 |
| 22 | 3 | 28.3 | 42.8 | 33 | 9.8 | 38.9 |
| 23 | 2.7 | 32.8 | 41 | 32.3 | 8.7 | 37 |
| 24 | 2.6 | 20.6 | 40 | 31.8 | 8.1 | 36 |
| 25 | 3.1 | 20.5 | 40.9 | 31.5 | 9.3 | 36.9 |
| 26 | 2.6 | 34.1 | 40.8 | 30.6 | 10.2 | 36.9 |
| 27 | 2.4 | 18.3 | 43 | 31.1 | 11.9 | 39 |
| 28 | 3.3 | 34.3 | 39.7 | 32.1 | 7.6 | 35.7 |
| 29 | 2.8 | 18.9 | 37.8 | 31.9 | 5.9 | 33.8 |
| 30 | 2.7 | 34.8 | 37 | 31.4 | 5.6 | 33 |

## Release after small reports

### Worker trials for release after small reports

| Trial | Read | Compare | Parse | Match | Send | Drift | Transport | Render | Tasks | Longest |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| p95 | 162.8 | 266.3 | 43.1 | 9.4 | 2.7 | 4.4 | 16.1 | 48.4 | 0 | 0 |
| First | 143.8 | 266.4 | 42.7 | 7.8 | 3.3 | 5 | 21.7 | 49.8 | 0 | 0 |
| 1 | 132.1 | 233.2 | 40.6 | 7.9 | 2.3 | 3.3 | 12.6 | 39.6 | 0 | 0 |
| 2 | 116.7 | 216.7 | 39.9 | 9.4 | 2.5 | 2.2 | 12.6 | 37.7 | 0 | 0 |
| 3 | 113.9 | 216.6 | 40.2 | 8.8 | 2.4 | 2.7 | 13.4 | 39.9 | 0 | 0 |
| 4 | 122.2 | 233.4 | 41.5 | 8.3 | 2.3 | 4.2 | 13.8 | 47.2 | 0 | 0 |
| 5 | 119.2 | 216.5 | 40.4 | 7.6 | 2.4 | 2.8 | 13.8 | 35 | 0 | 0 |
| 6 | 120.3 | 233.3 | 41 | 8.5 | 2.6 | 2.9 | 14.1 | 49 | 0 | 0 |
| 7 | 124 | 233.3 | 39.2 | 7.6 | 2.6 | 3.2 | 15.3 | 46.9 | 0 | 0 |
| 8 | 141.2 | 249.9 | 41.7 | 9.4 | 2.5 | 2.5 | 14.6 | 42.6 | 0 | 0 |
| 9 | 115.1 | 216.6 | 40.4 | 8.3 | 2.6 | 3 | 13 | 39.6 | 0 | 0 |
| 10 | 114.2 | 216.6 | 43.1 | 8.5 | 2.5 | 5.1 | 15.7 | 34.8 | 0 | 0 |
| 11 | 132.4 | 233.3 | 42.1 | 8 | 2.4 | 3.1 | 12.8 | 37.6 | 0 | 0 |
| 12 | 129.2 | 233.1 | 40.5 | 7.8 | 2.6 | 2.6 | 14.4 | 41 | 0 | 0 |
| 13 | 120.8 | 233.3 | 40.4 | 8.3 | 2.4 | 2.7 | 16.1 | 47.5 | 0 | 0 |
| 14 | 123.8 | 233.3 | 39.9 | 7.6 | 2.4 | 3 | 13.2 | 48.4 | 0 | 0 |
| 15 | 121.4 | 216.5 | 40.1 | 8.3 | 2.6 | 2.3 | 12.3 | 34 | 0 | 0 |
| 16 | 116.6 | 216.6 | 40.9 | 8.7 | 2.3 | 3 | 12.2 | 38 | 0 | 0 |
| 17 | 115.5 | 216.6 | 40.4 | 8.6 | 2.5 | 2.7 | 13.5 | 38.2 | 0 | 0 |
| 18 | 117.9 | 216.5 | 39.6 | 7.7 | 2.7 | 3.1 | 14.2 | 36.7 | 0 | 0 |
| 19 | 114.9 | 216.6 | 39.1 | 8.4 | 2.5 | 3.1 | 13.8 | 40.2 | 0 | 0 |
| 20 | 129.9 | 233.3 | 40.7 | 8 | 2.5 | 3.6 | 13.9 | 40.4 | 0 | 0 |
| 21 | 188.6 | 300 | 41.2 | 8 | 2.4 | 3.6 | 13.5 | 48.4 | 0 | 0 |
| 22 | 126.5 | 233.3 | 41.3 | 7.5 | 2.6 | 2.4 | 12.9 | 44.7 | 0 | 0 |
| 23 | 126.4 | 233.2 | 42.4 | 7.7 | 2.9 | 3 | 13.2 | 43.1 | 0 | 0 |
| 24 | 144.2 | 248.6 | 40.1 | 8.9 | 2.3 | 3 | 11.9 | 43.1 | 0 | 0 |
| 25 | 138.4 | 251.6 | 41.4 | 8.2 | 2.6 | 3.1 | 15.8 | 47.5 | 0 | 0 |
| 26 | 162.8 | 265.5 | 42.3 | 8.7 | 2.5 | 2.3 | 13.2 | 38.1 | 0 | 0 |
| 27 | 135.7 | 249.7 | 44.1 | 9.1 | 2.7 | 2.3 | 13.4 | 47.1 | 0 | 0 |
| 28 | 137.7 | 250 | 40.2 | 8.3 | 2.5 | 3.3 | 16.1 | 47.3 | 0 | 0 |
| 29 | 126.8 | 233.2 | 38.8 | 9.5 | 2.6 | 4.4 | 12.8 | 44.8 | 0 | 0 |
| 30 | 153.7 | 266.3 | 42.3 | 8.8 | 2.7 | 2.7 | 14.2 | 47 | 0 | 0 |

### Cancel and inline trials for release after small reports

| Trial | Cancel drift | Cancel paint | Inline | Parse | Match | Inline drift |
|---|---:|---:|---:|---:|---:|---:|
| p95 | 3.2 | 33.8 | 43 | 32.9 | 12.4 | 39.1 |
| First | 2.5 | 28.9 | 50.9 | 42.3 | 8.6 | 47.3 |
| 1 | 2.9 | 31.5 | 45.9 | 33.1 | 12.8 | 42 |
| 2 | 2.8 | 25.7 | 39.2 | 31 | 8.2 | 35.2 |
| 3 | 2.9 | 27.8 | 37.9 | 31.4 | 6.4 | 33.9 |
| 4 | 2.3 | 30.9 | 37.3 | 31.3 | 6 | 33.3 |
| 5 | 2.6 | 29.9 | 37.8 | 30.9 | 6.8 | 33.8 |
| 6 | 2.6 | 36.8 | 37 | 30.6 | 6.4 | 33 |
| 7 | 2.8 | 24.3 | 39.3 | 32.4 | 6.9 | 35.4 |
| 8 | 2.7 | 28 | 42.6 | 32.3 | 10.3 | 38.6 |
| 9 | 2.7 | 32.9 | 41.3 | 32.9 | 8.4 | 37.3 |
| 10 | 2.3 | 25.8 | 40.6 | 32.4 | 8.2 | 36.7 |
| 11 | 2.6 | 31.2 | 38.4 | 30.2 | 8.2 | 34.5 |
| 12 | 3 | 20.3 | 40.6 | 31.9 | 8.6 | 36.6 |
| 13 | 2.8 | 21.1 | 39.6 | 31.2 | 8.4 | 35.6 |
| 14 | 2.8 | 20.3 | 40.7 | 29.8 | 10.9 | 36.8 |
| 15 | 2.9 | 28.3 | 38.3 | 30.8 | 7.4 | 34.3 |
| 16 | 2.6 | 29.2 | 35.5 | 30.2 | 5.3 | 31.6 |
| 17 | 3.1 | 23.1 | 37.1 | 31.2 | 5.9 | 33.1 |
| 18 | 2.9 | 22.1 | 36.6 | 30.5 | 6.1 | 32.6 |
| 19 | 3.4 | 26.1 | 37 | 30.1 | 6.9 | 33.1 |
| 20 | 3.2 | 27 | 39.9 | 32.2 | 7.7 | 35.9 |
| 21 | 3 | 30.7 | 39.6 | 32.1 | 7.5 | 35.6 |
| 22 | 2.8 | 22.9 | 38.8 | 31.2 | 7.6 | 34.8 |
| 23 | 2.8 | 30.3 | 39.4 | 31.7 | 7.7 | 35.4 |
| 24 | 3.2 | 24.6 | 38.7 | 31.4 | 7.3 | 34.7 |
| 25 | 3.2 | 30.3 | 39.9 | 31.1 | 8.8 | 35.9 |
| 26 | 3.1 | 30.7 | 40.4 | 31.6 | 8.8 | 36.4 |
| 27 | 2.7 | 33.8 | 43 | 30.6 | 12.4 | 39.1 |
| 28 | 2.8 | 32.5 | 37.7 | 30.2 | 7.5 | 33.7 |
| 29 | 2.6 | 29.4 | 37.2 | 30.6 | 6.6 | 33.3 |
| 30 | 2.7 | 32.3 | 40.8 | 32.7 | 8.1 | 36.8 |

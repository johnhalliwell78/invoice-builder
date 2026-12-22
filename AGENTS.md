# Invoice Builder · contributor guide

## Where to start

- For draft concurrency, start with [Phase 7 verification](docs/phase7-evidence.md), [the write contract](docs/integrations.md#draft-writes-with-an-api-key-or-bearer-token) and [the roadmap](docs/superpowers/plans/2026-12-19-phase7-roadmap.md). The editor is in `frontend/src/features/invoices/draft/`.
- For cash activity and local bank transfer review, start with [Phase 6 verification](docs/phase6-evidence.md), [the matching rules](docs/phase6-cash-reconciliation.md) and [the roadmap](docs/superpowers/plans/2026-12-19-phase6-roadmap.md).
- For receivables, see [Phase 5 decisions and verification](docs/phase5-evidence.md), [the plan](docs/superpowers/plans/2026-12-18-phase5-roadmap.md), [reminder operations](docs/reminder-operations.md) and [private metrics](docs/observability.md).
- Read [the Phase 4 plan](docs/superpowers/plans/2026-12-18-phase4-roadmap.md), [initial verification](docs/phase4-evidence.md) and [regression record](docs/phase4-review-2026-12-18.md).
- The [baseline map](docs/codebase-snapshot-2026-12-18.md) describes commit `497ad66`. Follow current code when a historical note differs.
- Backend packages live in `backend/src/main/java/com/invoicebuilder/`. Start at the relevant controller, service, repository and DTO. Tests mirror those packages, with HTTP, concurrency and transaction tests in `it/` and signed deliveries in `stripe/`.
- Database changes live in `backend/src/main/resources/db/changelog/`. Check the master and current last number before adding a migration. Phase 7 added `0025-draft-revision.yaml`. Continue from `0026` if `0025` is still last.
- Frontend code lives in `frontend/src/`. See `router.tsx`, `features/`, `components/`, `hooks/`, `api/`, `store/authStore.ts`, `types/` and `i18n/locales/`. Component tests sit beside the code.
- Development uses `docker/docker-compose.yml`. The isolated browser target is `docker/compose.e2e.yml`. The restricted demo has a separate project and reset service. See [demo instructions](docs/demo.md).

## Verification

Run from the repository root unless a subshell changes directory. Use Java 21 and the wrapper. Check `backend/build.gradle`, `backend/gradle/libs.versions.toml` and `frontend/package.json` before changing tool versions.

```sh
(cd backend && ./gradlew check && python3 scripts/check-integration-results.py)
(cd backend && ./gradlew test --tests '*InvoiceSettlementIT' --tests '*StripeRefundIT')
(cd frontend && corepack pnpm install --frozen-lockfile)
(cd frontend && corepack pnpm lint && corepack pnpm type-check)
(cd frontend && corepack pnpm test:run && corepack pnpm build)
```

- Keep Docker running for Testcontainers. A green build may include skipped integration tests. Check XML counts in `backend/build/test-results/test/`. No dedicated backend lint task is assumed.
- Off VPN, keep the explicit plugin portal and Maven Central in `backend/settings.gradle`. A global Gradle init script may append a private mirror. First use the wrapper online. Offline mode needs a populated cache. For isolation, set a temporary `GRADLE_USER_HOME` for one command. Do not edit machine-wide init scripts.
- Use the pnpm version pinned in the manifest. Keep `frontend/pnpm-lock.yaml` reproducible without private registries.
- For a full-stack change, use the following disposable project. Check ports 15173, 18080 and 18026 first.

```sh
docker compose -f docker/compose.e2e.yml up --build -d --wait
(
  cd frontend
  corepack pnpm exec playwright install --only-shell chromium
  corepack pnpm contract:check
  corepack pnpm e2e
)
docker compose -f docker/compose.e2e.yml down -v
```

After intentional DTO changes run `corepack pnpm contract:generate` in `frontend/` against the rebuilt API. Review the diff and regenerate tests as needed. Never hand-edit `invoices.generated.ts`.

## Invariants

- Derive tenant identity from the authenticated context. Scope every business lookup, association and write lock. Public invoice tokens identify one document. Never accept a client tenant ID as permission.
- Keep money arithmetic in BigDecimal and rounding in `InvoiceCalculator`. Separate currencies in all aggregates. Distinguish net cash, issued credit, outstanding balance and overpayment. A credit changes debt. A reversal changes cash.
- Keep `draftRevision` as a decimal string. For PUT, Delete, Send and Issue, bind `X-Draft-Revision` to the reviewed detail. Compare under the tenant lock. Only accepted replacements advance the revision. On an uncertain response, read before any new decision. Recheck session and opt-in before retrying a draft write.
- Lock the credit note before its source. Recheck type, status, customer, currency and remaining amount. Preserve append-only receipts, reversals, signature checks, unique external references and Stripe event idempotency.
- Age open debt against one UTC business date. Use the shared receivables query for dashboard balances. Keep the automatic reminder transition atomic, perform delivery outside database transactions and never replay UNKNOWN automatically.
- Keep access tokens in memory. Retire query observers and form state on identity changes. Never retry a mutation with another account's token. Anonymous recipient calls stay anonymous.
- Update en/de/fr together, including interpolation, form labels and keyboard behavior. Test both an issuer and an isolated recipient.
- Use synthetic fixtures, Mailpit and signed test events. Keep secrets, build outputs, browser traces and local-only documents out of commits. The demo allows a single read-only example. Never run its reset on business data.

## Executing a milestone

1. Check `git status --short --branch` and preserve existing work. Use a separate feature branch when authorized.
2. Read the chosen milestone and its dependencies. Reproduce the bug or write the failing test first.
3. Implement the smallest coherent change, including error, tenant and concurrency paths.
4. Run targeted tests, then the relevant full gates above. Record failures, counts and skipped checks.
5. Review adversarially. Try stale responses, double submits, cross-tenant IDs and reordered events.
6. Check `git diff --check` and untracked paths. Tick only verified steps. Keep decisions and evidence current.
7. Use conventional commits when requested. Keep credentials and local notes out of staged files.

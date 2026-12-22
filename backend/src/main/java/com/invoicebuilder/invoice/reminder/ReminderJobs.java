package com.invoicebuilder.invoice.reminder;

import com.invoicebuilder.invoice.Invoice;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Repository
public class ReminderJobs {
    private static final String OWNER = """
            WHERE tenant_id = :tenant AND id = :id AND invoice_id = :invoice AND due_date = :due
              AND lease_token = :token AND lease_expires_at > :now AND attempt_count = :attempt
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final Clock clock;

    public ReminderJobs(NamedParameterJdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueue(Invoice invoice, Instant now) {
        jdbc.update("""
                INSERT INTO reminder_job
                    (tenant_id, invoice_id, due_date, kind, next_attempt_at, created_at, updated_at)
                VALUES (:tenant, :invoice, :due, 'AUTO_OVERDUE', :now, :now, :now)
                ON CONFLICT (tenant_id, invoice_id, due_date, kind) DO NOTHING
                """, Map.of("tenant", invoice.getTenantId(), "invoice", invoice.getId(),
                "due", invoice.getDueDate(), "now", Timestamp.from(now)));
    }

    /** Retries and recovery continue after all invoices have left the sweep's candidate set. */
    public List<UUID> dueTenants(Instant now) {
        return jdbc.queryForList("""
                SELECT DISTINCT tenant_id FROM reminder_job
                WHERE (state = 'PENDING' AND next_attempt_at <= :now)
                   OR (state IN ('CLAIMED','SENDING') AND lease_expires_at <= :now)
                ORDER BY tenant_id
                """, Map.of("now", Timestamp.from(now)), UUID.class);
    }

    @Transactional
    public void recover(UUID tenantId, Instant now) {
        // No automatic retry is safe after crossing the transport boundary.
        jdbc.update("""
                WITH expired AS (
                    SELECT id FROM reminder_job
                    WHERE tenant_id = :tenant AND lease_expires_at <= :now
                      AND (state = 'SENDING' OR (state = 'CLAIMED' AND attempt_count >= 3))
                    FOR UPDATE SKIP LOCKED
                )
                UPDATE reminder_job SET
                    state = CASE state WHEN 'SENDING' THEN 'UNKNOWN' ELSE 'FAILED' END,
                    reason_code = CASE state WHEN 'SENDING' THEN 'SEND_EXPIRED' ELSE 'CLAIM_EXPIRED' END,
                    lease_token = NULL, lease_expires_at = NULL, updated_at = :now
                WHERE tenant_id = :tenant AND id IN (SELECT id FROM expired)
                """, Map.of("tenant", tenantId, "now", Timestamp.from(now)));
    }

    /** Never locks an invoice. A dead worker already spent one of the three attempts. */
    @Transactional
    public Optional<ReminderJob> claim(UUID tenantId, Instant now) {
        recover(tenantId, now);
        var args = Map.of("tenant", tenantId, "now", Timestamp.from(now),
                "expires", Timestamp.from(now.plusSeconds(60)));
        return jdbc.query("""
                WITH candidate AS (
                    SELECT id FROM reminder_job
                    WHERE tenant_id = :tenant AND attempt_count < 3 AND (
                        (state = 'PENDING' AND next_attempt_at <= :now)
                        OR (state = 'CLAIMED' AND lease_expires_at <= :now))
                    ORDER BY next_attempt_at, id
                    LIMIT 1 FOR UPDATE SKIP LOCKED
                )
                UPDATE reminder_job SET
                    state = 'CLAIMED', lease_token = gen_random_uuid(),
                    lease_expires_at = :expires,
                    attempt_count = attempt_count + 1, reason_code = NULL, updated_at = :now
                WHERE tenant_id = :tenant AND id = (SELECT id FROM candidate)
                RETURNING id, tenant_id, invoice_id, due_date, lease_token, attempt_count
                """, args, (rs, row) -> new ReminderJob(rs.getObject("id", UUID.class),
                rs.getObject("tenant_id", UUID.class), rs.getObject("invoice_id", UUID.class),
                rs.getObject("due_date", LocalDate.class), rs.getObject("lease_token", UUID.class),
                rs.getInt("attempt_count"))).stream().findFirst();
    }

    private static MapSqlParameterSource owner(ReminderJob job, Instant now) {
        return new MapSqlParameterSource()
                .addValue("tenant", job.tenantId()).addValue("id", job.id())
                .addValue("invoice", job.invoiceId()).addValue("due", job.dueDate())
                .addValue("token", job.leaseToken()).addValue("attempt", job.attemptCount())
                .addValue("now", Timestamp.from(now));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    boolean lockClaim(ReminderJob job) {
        return lock(job, "CLAIMED");
    }

    // Time spent waiting for a lock can outlast a lease. Sample the clock again in each
    // conditional write, after acquiring this lock and observing the committed owner.
    private boolean lock(ReminderJob job, String state) {
        return !jdbc.queryForList("SELECT id FROM reminder_job " + OWNER + " AND state = :expected FOR UPDATE",
                owner(job, clock.instant()).addValue("expected", state), UUID.class).isEmpty();
    }

    @Transactional(propagation = Propagation.MANDATORY)
    boolean sending(ReminderJob job, Instant now, Instant deadline) {
        return jdbc.update("""
                UPDATE reminder_job SET state = 'SENDING', lease_expires_at = :deadline, updated_at = :now
                """ + OWNER + " AND state = 'CLAIMED'",
                owner(job, now).addValue("deadline", Timestamp.from(deadline))) == 1;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    boolean suppress(ReminderJob job, Instant now, String reason) {
        return finish(job, now, "CLAIMED", "SUPPRESSED", reason);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    boolean accept(ReminderJob job) {
        return lock(job, "SENDING") && finish(job, clock.instant(), "SENDING", "ACCEPTED", null);
    }

    @Transactional
    public void uncertain(ReminderJob job) {
        if (lock(job, "SENDING")) {
            finish(job, clock.instant(), "SENDING", "UNKNOWN", "TRANSPORT_ERROR");
        }
    }

    @Transactional
    public String preparationFailed(ReminderJob job, boolean transientFailure) {
        if (!lock(job, "CLAIMED")) {
            return "STALE";
        }
        Instant now = clock.instant();
        if (transientFailure && job.attemptCount() < 3) {
            var retryAt = now.plusSeconds(job.attemptCount() == 1 ? 60 : 300);
            int rows = jdbc.update("""
                    UPDATE reminder_job SET state = 'PENDING', lease_token = NULL, lease_expires_at = NULL,
                        next_attempt_at = :retry, updated_at = :now, reason_code = 'PREPARATION_TRANSIENT'
                    """ + OWNER + " AND state = 'CLAIMED'",
                    owner(job, now).addValue("retry", Timestamp.from(retryAt)));
            return rows == 1 ? "RETRY" : "STALE";
        }
        return finish(job, now, "CLAIMED", "FAILED", "PREPARATION_FAILED") ? "FAILED" : "STALE";
    }

    private boolean finish(ReminderJob job, Instant now, String from, String to, String reason) {
        return jdbc.update("""
                UPDATE reminder_job SET state = :target, lease_token = NULL, lease_expires_at = NULL,
                    updated_at = :now, reason_code = :reason
                """ + OWNER + " AND state = :expected",
                owner(job, now).addValue("expected", from).addValue("target", to).addValue("reason", reason)) == 1;
    }
}

package com.invoicebuilder.invoice.reminder;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Component
@Profile("observability")
public class ReminderMetrics {
    private static final Logger LOG = LoggerFactory.getLogger(ReminderMetrics.class);
    private static final List<String> STATES = List.of(
            "PENDING", "CLAIMED", "SENDING", "SUPPRESSED", "ACCEPTED", "FAILED", "UNKNOWN");
    private static final List<String> OUTCOMES = List.of("ACCEPTED", "UNKNOWN", "SUPPRESSED", "FAILED", "RETRY");
    private static final String QUEUE = """
            select state, count(*) as depth,
                   greatest(0, extract(epoch from current_timestamp - min(next_attempt_at))) as age
            from reminder_job group by state
            """;

    private final JdbcTemplate jdbc;
    private final Map<String, Counter> attempts = new HashMap<>();
    private final Map<String, Timer> durations = new HashMap<>();
    private Snapshot snapshot;
    private long sampledAt;

    public ReminderMetrics(JdbcTemplate jdbc, MeterRegistry registry) {
        this.jdbc = jdbc;
        for (String state : STATES) {
            Gauge.builder("reminder.jobs", () -> sample().depth().getOrDefault(state, 0.0))
                    .tag("state", state).register(registry);
        }
        Gauge.builder("reminder.oldest.due.seconds", () -> sample().age()).register(registry);
        for (String outcome : OUTCOMES) {
            attempts.put(outcome, registry.counter("reminder.attempts", "outcome", outcome));
            durations.put(outcome, registry.timer("reminder.dispatch", "outcome", outcome));
        }
    }

    @EventListener
    public void record(ReminderAttempt event) {
        var counter = attempts.get(event.outcome());
        if (counter == null) {
            return;
        }
        try {
            counter.increment();
            durations.get(event.outcome()).record(event.duration());
        } catch (RuntimeException ignored) {
            // An in-process listener must never change delivery or recovery.
            LOG.warn("Could not record reminder attempt metrics");
        }
    }

    // One aggregate read shared by all gauges per scrape. No query on a dispatch thread.
    private synchronized Snapshot sample() {
        if (snapshot == null || System.nanoTime() - sampledAt >= Duration.ofSeconds(1).toNanos()) {
            var depths = new HashMap<String, Double>();
            double age = 0;
            try {
                for (var row : jdbc.queryForList(QUEUE)) {
                    String state = (String) row.get("state");
                    depths.put(state, ((Number) row.get("depth")).doubleValue());
                    if ("PENDING".equals(state)) {
                        age = ((Number) row.get("age")).doubleValue();
                    }
                }
            } catch (RuntimeException ignored) {
                LOG.warn("Reminder queue metrics unavailable");
                STATES.forEach(state -> depths.put(state, Double.NaN));
                age = Double.NaN;
            }
            snapshot = new Snapshot(depths, age);
            sampledAt = System.nanoTime();
        }
        return snapshot;
    }

    private record Snapshot(Map<String, Double> depth, double age) {}
}

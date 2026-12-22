package com.invoicebuilder.invoice.reminder;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ReminderMetricsTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();

    @Test
    void readsAllStatesInOneSnapshotAndNeverUsesDatabaseTextAsALabel() {
        when(jdbc.queryForList(anyString())).thenReturn(List.of(
                Map.of("state", "PENDING", "depth", 3L, "age", 92.5),
                Map.of("state", "UNKNOWN", "depth", 1L, "age", 3600),
                Map.of("state", "customer@example.test", "depth", 1L, "age", 0)));
        new ReminderMetrics(jdbc, registry);
        assertThat(depth("PENDING")).isEqualTo(3);
        assertThat(depth("UNKNOWN")).isEqualTo(1);
        assertThat(depth("CLAIMED")).isZero();
        assertThat(age()).isEqualTo(92.5);
        assertThat(registry.find("reminder.jobs").gauges()).hasSize(7);
        assertThat(registry.find("reminder.jobs").tag("state", "customer@example.test").gauge()).isNull();
        verify(jdbc).queryForList(anyString());
    }

    @Test
    void unavailableQueryDoesNotMasqueradeAsAnEmptyQueue() {
        when(jdbc.queryForList(anyString())).thenThrow(new DataAccessResourceFailureException("offline"));
        new ReminderMetrics(jdbc, registry);
        assertThat(depth("PENDING")).isNaN();
        assertThat(age()).isNaN();
    }

    @Test
    void onlyKnownOutcomesAreCountedAndTimedWithoutDatabaseAccess() {
        var metrics = new ReminderMetrics(jdbc, registry);
        metrics.record(new ReminderAttempt("RETRY", Duration.ofMillis(250)));
        metrics.record(new ReminderAttempt("ACCEPTED", Duration.ofSeconds(2)));
        metrics.record(new ReminderAttempt("customer@example.test", Duration.ZERO));
        assertThat(registry.get("reminder.attempts").tag("outcome", "RETRY").counter().count()).isOne();
        assertThat(registry.get("reminder.attempts").tag("outcome", "ACCEPTED").counter().count()).isOne();
        assertThat(registry.get("reminder.dispatch").tag("outcome", "RETRY").timer()
                .totalTime(TimeUnit.MILLISECONDS)).isEqualTo(250);
        assertThat(registry.find("reminder.attempts").counters()).hasSize(5);
        assertThat(registry.find("reminder.dispatch").timers()).hasSize(5);
        verifyNoInteractions(jdbc);
    }

    @Test
    void telemetryFailureCannotEscapeTheWorkerListener() {
        var broken = mock(MeterRegistry.class);
        var counter = mock(Counter.class);
        when(broken.counter(anyString(), anyString(), anyString())).thenReturn(counter);
        doThrow(new IllegalStateException()).when(counter).increment();
        var metrics = new ReminderMetrics(jdbc, broken);
        assertThatCode(() -> metrics.record(new ReminderAttempt("UNKNOWN", Duration.ofSeconds(1))))
                .doesNotThrowAnyException();
        verify(counter).increment();
        verifyNoInteractions(jdbc);
    }

    private double depth(String state) {
        return registry.get("reminder.jobs").tag("state", state).gauge().value();
    }

    private double age() {
        return registry.get("reminder.oldest.due.seconds").gauge().value();
    }
}

package com.invoicebuilder.invoice.reminder;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;

/** At most one claim per due tenant per tick. The network call owns no database transaction. */
@Component
public class ReminderWorker {
    private static final Logger log = LoggerFactory.getLogger(ReminderWorker.class);

    private final ReminderSettings settings;
    private final ReminderJobs jobs;
    private final ReminderDispatch dispatch;
    private final ReminderTransport transport;
    private final Clock clock;
    private final ApplicationEventPublisher events;

    public ReminderWorker(ReminderSettings settings, ReminderJobs jobs, ReminderDispatch dispatch,
                          ReminderTransport transport, Clock clock, ApplicationEventPublisher events) {
        this.settings = settings;
        this.jobs = jobs;
        this.dispatch = dispatch;
        this.transport = transport;
        this.clock = clock;
        this.events = events;
    }

    @Scheduled(fixedDelayString = "${app.reminders.poll-delay:PT5S}",
               initialDelayString = "${app.reminders.poll-delay:PT5S}")
    public void runOnce() {
        if (settings.mode() != ReminderSettings.Mode.OUTBOX || !settings.workerEnabled()) {
            return;
        }
        for (var tenant : jobs.dueTenants(clock.instant())) {
            try {
                if (transport.saturated()) {
                    jobs.recover(tenant, clock.instant());
                } else {
                    jobs.claim(tenant, clock.instant()).ifPresent(this::process);
                }
            } catch (RuntimeException ex) {
                log.error("One tenant's reminder cycle failed ({})", ex.getClass().getSimpleName());
            }
        }
    }

    private void process(ReminderJob job) {
        long start = System.nanoTime();
        String outcome = deliver(job);
        if (!"STALE".equals(outcome)) {
            events.publishEvent(new ReminderAttempt(outcome, Duration.ofNanos(System.nanoTime() - start)));
        }
    }

    private String deliver(ReminderJob job) {
        ReminderDispatch.Preparation prepared;
        try {
            prepared = dispatch.prepare(job);
        } catch (RuntimeException ex) {
            return jobs.preparationFailed(job, ex instanceof TransientDataAccessException);
        }
        if (prepared.message() == null) {
            return prepared.state();
        }
        if (!transport.send(prepared)) {
            jobs.uncertain(job);
            return "UNKNOWN";
        }
        // If this transaction fails, leave SENDING for expiry. Never loop back through preparation.
        return dispatch.accept(job, prepared.message().toEmail()) ? "ACCEPTED" : "UNKNOWN";
    }
}

package com.invoicebuilder.invoice.reminder;

import com.invoicebuilder.email.EmailService;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Per-socket timeouts cannot bound a whole SMTP conversation. Never queue a leased send. */
@Component
class ReminderTransport {
    private final EmailService mail;
    private final Clock clock;
    private final Duration timeout;
    private final ThreadPoolExecutor calls = new ThreadPoolExecutor(0, 4, 30, TimeUnit.SECONDS,
            new SynchronousQueue<>(), Thread.ofPlatform().daemon(true).name("reminder-mail-", 0).factory());

    ReminderTransport(EmailService mail, Clock clock,
                      @Value("${app.reminders.transport-timeout:PT60S}") Duration timeout) {
        if (!timeout.isPositive() || timeout.compareTo(Duration.ofSeconds(60)) > 0) {
            throw new IllegalArgumentException("Reminder transport timeout must be positive and at most 60s");
        }
        this.mail = mail;
        this.clock = clock;
        this.timeout = timeout;
    }

    boolean saturated() {
        return calls.getActiveCount() >= calls.getMaximumPoolSize();
    }

    /** Only the caller can finalize. A late provider return can never append a history entry. */
    boolean send(ReminderDispatch.Preparation prepared) {
        var remaining = Duration.between(clock.instant(), prepared.deadline());
        if (!remaining.isPositive()) {
            return false;
        }
        long wait = Math.min(remaining.toNanos(), timeout.toNanos());
        try {
            var call = calls.submit(() -> {
                if (Thread.currentThread().isInterrupted() || !clock.instant().isBefore(prepared.deadline())) {
                    return false;
                }
                mail.send(prepared.message());
                return true;
            });
            try {
                return call.get(wait, TimeUnit.NANOSECONDS);
            } finally {
                // An interrupt is advisory. A stuck call retains its slot until it actually exits.
                if (!call.isDone()) {
                    call.cancel(true);
                }
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return false;
        } catch (ExecutionException | TimeoutException | RejectedExecutionException ex) {
            return false;
        }
    }

    @PreDestroy
    void shutdown() {
        calls.shutdownNow();
    }
}

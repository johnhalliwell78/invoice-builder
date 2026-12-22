package com.invoicebuilder.invoice.reminder;

import com.invoicebuilder.email.EmailService;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ReminderTransportTest {
    @Test
    void saturationPausesNewClaimsWhileRetiringExpiredWork() {
        var now = Instant.parse("2026-12-18T03:15:00Z");
        var clock = Clock.fixed(now, ZoneOffset.UTC);
        var tenant = UUID.randomUUID();
        var jobs = mock(ReminderJobs.class);
        when(jobs.dueTenants(now)).thenReturn(List.of(tenant));
        var mail = mock(EmailService.class);
        var release = new CountDownLatch(1);
        doAnswer(call -> {
            while (release.getCount() > 0) {
                try {
                    release.await();
                } catch (InterruptedException ignored) {
                    // Simulate a blocking provider that ignores the cancellation request.
                }
            }
            return null;
        }).when(mail).send(any());
        var transport = new ReminderTransport(mail, clock, Duration.ofMillis(250));
        try {
            var message = new EmailService.EmailMessage("to@example.test", null, null, null,
                    "Test reminder", "Test content", null, null);
            var preparation = new ReminderDispatch.Preparation("SENDING", message, now.plusSeconds(120));
            for (int i = 0; i < 4; i++) {
                assertThat(transport.send(preparation)).isFalse();
            }
            new ReminderWorker(new ReminderSettings(ReminderSettings.Mode.OUTBOX, true),
                    jobs, mock(ReminderDispatch.class), transport, clock, mock(ApplicationEventPublisher.class))
                    .runOnce();
            verify(jobs).recover(tenant, now);
            verify(jobs, never()).claim(any(), any());
        } finally {
            release.countDown();
            transport.shutdown();
        }
    }
}

package com.invoicebuilder.invoice.reminder;

import com.invoicebuilder.config.AppProperties;
import com.invoicebuilder.customer.Customer;
import com.invoicebuilder.customer.CustomerRepository;
import com.invoicebuilder.email.EmailService;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceReminder;
import com.invoicebuilder.invoice.InvoiceReminderRepository;
import com.invoicebuilder.invoice.InvoiceRepository;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.mail.MailSendException;

import java.math.BigDecimal;
import java.net.SocketTimeoutException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ReminderDispatchTest {
    private static final Instant NOW = Instant.parse("2026-12-18T09:00:00Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private final ReminderJob job = new ReminderJob(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
            LocalDate.of(2026, 12, 17), UUID.randomUUID(), 1);

    @Mock private InvoiceRepository invoices;
    @Mock private CustomerRepository customers;
    @Mock private TenantRepository tenants;
    @Mock private InvoiceReminderRepository history;
    @Mock private ReminderJobs jobs;
    @Mock private AppProperties properties;
    @Mock private EmailService mail;
    @Mock private ApplicationEventPublisher events;
    private final Invoice invoice = new Invoice();
    private ReminderDispatch dispatch;
    private ReminderTransport transport;

    @BeforeEach
    void fixture() {
        transport = new ReminderTransport(mail, CLOCK, Duration.ofSeconds(3));
        var messages = new ResourceBundleMessageSource();
        messages.setBasename("messages");
        messages.setDefaultEncoding("UTF-8");
        messages.setFallbackToSystemLocale(false);
        dispatch = new ReminderDispatch(invoices, history, customers, tenants, jobs, messages, properties, CLOCK);
        invoice.setInvoiceNumber("INV-7");
        invoice.setCustomerId(UUID.randomUUID());
        invoice.setStatus(InvoiceStatus.OVERDUE);
        invoice.setDueDate(job.dueDate());
        invoice.setTotal(new BigDecimal("437.89"));
        invoice.setPublicToken("public_123");
    }

    @AfterEach
    void stopTransport() {
        transport.shutdown();
    }

    private ReminderWorker worker(ReminderSettings.Mode mode, boolean enabled) {
        return new ReminderWorker(new ReminderSettings(mode, enabled), jobs, dispatch, transport, CLOCK, events);
    }

    private void claimed() {
        when(jobs.dueTenants(NOW)).thenReturn(List.of(job.tenantId()));
        when(jobs.claim(job.tenantId(), NOW)).thenReturn(Optional.of(job));
        when(invoices.findByIdAndTenantIdForUpdate(job.invoiceId(), job.tenantId()))
                .thenReturn(Optional.of(invoice));
        when(jobs.lockClaim(job)).thenReturn(true);
    }

    private void eligible(String locale) {
        claimed();
        var customer = new Customer();
        customer.setEmail("changed@example.test");
        when(customers.findActiveForReminder(invoice.getCustomerId(), job.tenantId()))
                .thenReturn(Optional.of(customer));
        var tenant = new Tenant();
        tenant.setDefaultLocale(locale);
        when(tenants.findById(job.tenantId())).thenReturn(Optional.of(tenant));
        when(properties.publicBaseUrl()).thenReturn("https://portal.example.test/");
        when(jobs.sending(job, NOW, NOW.plusSeconds(120))).thenReturn(true);
    }

    @ParameterizedTest
    @CsvSource({"en,Reminder,current balance", "de,Erinnerung,aktuellen Saldo", "fr,Rappel,solde actuel"})
    void singleLiveLinkGoesToCurrentRecipientAndAcceptedAddressIsRecorded(String locale,
                                                                        String subject, String phrase) {
        eligible(locale);
        when(jobs.accept(job)).thenReturn(true);
        worker(ReminderSettings.Mode.OUTBOX, true).runOnce();
        var sent = ArgumentCaptor.forClass(EmailService.EmailMessage.class);
        verify(mail).send(sent.capture());
        var message = sent.getValue();
        assertThat(message.toEmail()).isEqualTo("changed@example.test");
        assertThat(message.subject()).contains(subject, "INV-7");
        assertThat(message.plainTextBody()).contains(phrase, "INV-7")
                .containsOnlyOnce("https://portal.example.test/i/public_123")
                .doesNotContain("437", "89");
        assertThat(message.attachmentBytes()).isNull();
        assertThat(message.attachmentName()).isNull();
        var accepted = ArgumentCaptor.forClass(InvoiceReminder.class);
        verify(history).save(accepted.capture());
        assertThat(accepted.getValue().getRecipient()).isEqualTo("changed@example.test");
    }

    @ParameterizedTest
    @ValueSource(strings = { "rejection", "timeout" })
    void transportErrorsStopAtUnknown(String cause) {
        eligible("en");
        doThrow("timeout".equals(cause) ? new MailSendException("Timeout", new SocketTimeoutException())
                : new MailSendException("Rejected")).when(mail).send(any());
        worker(ReminderSettings.Mode.OUTBOX, true).runOnce();
        verify(jobs).uncertain(job);
        verify(jobs, never()).preparationFailed(job, true);
        verifyNoInteractions(history);
    }

    @Test
    void paidBeforePreparationSkipsRecipientAndTransport() {
        claimed();
        invoice.setStatus(InvoiceStatus.PAID);
        worker(ReminderSettings.Mode.OUTBOX, true).runOnce();
        verify(jobs).suppress(job, NOW, "NOT_OVERDUE");
        verifyNoInteractions(customers, mail, history);
    }

    @Test
    void archivedCustomerCannotReceiveAutomaticEmail() {
        claimed();
        when(customers.findActiveForReminder(invoice.getCustomerId(), job.tenantId()))
                .thenReturn(Optional.empty());
        worker(ReminderSettings.Mode.OUTBOX, true).runOnce();
        verify(jobs).suppress(job, NOW, "NO_RECIPIENT");
        verifyNoInteractions(mail, history);
    }

    @Test
    void pausedOrInactiveWorkersNeverClaim() {
        worker(ReminderSettings.Mode.OUTBOX, false).runOnce();
        worker(ReminderSettings.Mode.OFF, true).runOnce();
        worker(ReminderSettings.Mode.LEGACY, true).runOnce();
        verifyNoInteractions(jobs, invoices, mail);
    }
}

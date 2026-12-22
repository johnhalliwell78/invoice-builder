package com.invoicebuilder.invoice.reminder;

import com.invoicebuilder.config.AppProperties;
import com.invoicebuilder.customer.CustomerRepository;
import com.invoicebuilder.email.EmailService.EmailMessage;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.InvoiceReminder;
import com.invoicebuilder.invoice.InvoiceReminderRepository;
import com.invoicebuilder.invoice.InvoiceRepository;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.invoice.ReminderType;
import com.invoicebuilder.tenant.TenantRepository;
import org.springframework.context.MessageSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;

/** Short transactions on either side of the nontransactional mail call. Always lock invoice before job. */
@Service
public class ReminderDispatch {
    private final InvoiceRepository invoices;
    private final InvoiceReminderRepository history;
    private final CustomerRepository customers;
    private final TenantRepository tenants;
    private final ReminderJobs jobs;
    private final MessageSource messages;
    private final AppProperties properties;
    private final Clock clock;

    public ReminderDispatch(InvoiceRepository invoices, InvoiceReminderRepository history,
                            CustomerRepository customers, TenantRepository tenants, ReminderJobs jobs,
                            MessageSource messages, AppProperties properties, Clock clock) {
        this.invoices = invoices;
        this.history = history;
        this.customers = customers;
        this.tenants = tenants;
        this.jobs = jobs;
        this.messages = messages;
        this.properties = properties;
        this.clock = clock;
    }

    public record Preparation(String state, EmailMessage message, Instant deadline) {
        static final Preparation STALE = new Preparation("STALE", null, null);
        static final Preparation SUPPRESSED = new Preparation("SUPPRESSED", null, null);
    }

    @Transactional
    public Preparation prepare(ReminderJob job) {
        var invoice = invoices.findByIdAndTenantIdForUpdate(job.invoiceId(), job.tenantId()).orElse(null);
        if (!jobs.lockClaim(job)) {
            return Preparation.STALE;
        }
        if (invoice == null || invoice.getDocType() != DocType.INVOICE || invoice.getStatus() != InvoiceStatus.OVERDUE
                || !invoice.getDueDate().equals(job.dueDate()) || !job.dueDate().isBefore(LocalDate.now(clock))
                || invoice.getAmountDue().signum() <= 0) {
            return suppress(job, "NOT_OVERDUE");
        }
        var token = invoice.getPublicToken();
        if (token == null || !token.matches("[a-zA-Z0-9_-]{1,64}")) {
            return suppress(job, "NO_PUBLIC_LINK");
        }
        var customer = customers.findActiveForReminder(invoice.getCustomerId(), job.tenantId())
                .orElse(null);
        if (customer == null || !StringUtils.hasText(customer.getEmail())) {
            return suppress(job, "NO_RECIPIENT");
        }
        var tenant = tenants.findById(job.tenantId()).orElseThrow();
        var locale = Locale.forLanguageTag(tenant.getDefaultLocale() == null ? "en" : tenant.getDefaultLocale());
        var subject = messages.getMessage("email.reminder.link.subject",
                new Object[] { invoice.getInvoiceNumber() }, locale);
        var body = messages.getMessage("email.reminder.link.body",
                new Object[] { invoice.getInvoiceNumber(), publicLink(token) }, locale);
        var message = new EmailMessage(customer.getEmail().trim(), customer.getName(),
                List.of(), List.of(), subject, body, null, null);
        var now = clock.instant();
        var deadline = now.plusSeconds(120);
        return jobs.sending(job, now, deadline) ? new Preparation("SENDING", message, deadline) : Preparation.STALE;
    }

    private Preparation suppress(ReminderJob job, String reason) {
        return jobs.suppress(job, clock.instant(), reason) ? Preparation.SUPPRESSED : Preparation.STALE;
    }

    private String publicLink(String token) {
        var base = URI.create(properties.publicBaseUrl());
        if (base.getHost() == null || !("https".equals(base.getScheme()) || "http".equals(base.getScheme()))
                || base.getUserInfo() != null || base.getQuery() != null || base.getFragment() != null) {
            throw new IllegalStateException("Invalid public base URL");
        }
        return base.toString().replaceFirst("/+$", "") + "/i/" + token;
    }

    @Transactional
    public boolean accept(ReminderJob job, String recipient) {
        // Payment can have committed during handoff. The history records what was actually sent.
        if (invoices.findByIdAndTenantIdForUpdate(job.invoiceId(), job.tenantId()).isEmpty()
                || !jobs.accept(job)) {
            return false;
        }
        var reminder = new InvoiceReminder();
        reminder.setTenantId(job.tenantId());
        reminder.setInvoiceId(job.invoiceId());
        reminder.setType(ReminderType.AUTO_OVERDUE);
        reminder.setRecipient(recipient);
        reminder.setSentAt(OffsetDateTime.now(clock));
        history.save(reminder);
        return true;
    }
}

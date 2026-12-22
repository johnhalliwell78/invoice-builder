package com.invoicebuilder.invoice.reminder;

import com.invoicebuilder.invoice.InvoiceRepository;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.notification.NotificationEvent;
import com.invoicebuilder.notification.NotificationType;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.util.UUID;

/** One candidate per transaction. An exception rolls back the transition and the intent. */
@Service
public class OverdueTransition {
    private final InvoiceRepository invoices;
    private final ReminderJobs jobs;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    public OverdueTransition(InvoiceRepository invoices, ReminderJobs jobs,
                             ApplicationEventPublisher events, Clock clock) {
        this.invoices = invoices;
        this.jobs = jobs;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    public boolean mark(UUID tenantId, UUID invoiceId, LocalDate today) {
        var invoice = invoices.findByIdAndTenantIdForUpdate(invoiceId, tenantId).orElse(null);
        if (invoice == null || !invoice.canMarkOverdue(today)) {
            return false;
        }
        invoice.setStatus(InvoiceStatus.OVERDUE);
        jobs.enqueue(invoice, clock.instant());
        events.publishEvent(new NotificationEvent(tenantId, invoice.getCreatedBy(), NotificationType.INVOICE_OVERDUE,
                "Invoice", invoiceId, invoice.getInvoiceNumber()));
        return true;
    }
}

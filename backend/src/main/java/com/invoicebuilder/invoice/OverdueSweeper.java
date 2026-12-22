package com.invoicebuilder.invoice;

import com.invoicebuilder.invoice.reminder.OverdueTransition;
import com.invoicebuilder.invoice.reminder.ReminderSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Nightly job that flips SENT/VIEWED invoices past their due date to OVERDUE
 * and triggers reminder emails, one tenant at a time so a bad tenant cannot
 * block the rest.
 */
@Component
public class OverdueSweeper {

    private static final Logger log = LoggerFactory.getLogger(OverdueSweeper.class);
    private static final List<InvoiceStatus> CANDIDATE_STATUSES =
            List.of(InvoiceStatus.SENT, InvoiceStatus.VIEWED);

    private final InvoiceRepository invoiceRepository;
    private final InvoiceService invoiceService;
    private final Clock clock;
    private final OverdueTransition transition;
    private final ReminderSettings settings;

    public OverdueSweeper(InvoiceRepository invoiceRepository,
                          InvoiceService invoiceService,
                          Clock clock, OverdueTransition transition, ReminderSettings settings) {
        this.invoiceRepository = invoiceRepository;
        this.invoiceService = invoiceService;
        this.clock = clock;
        this.transition = transition;
        this.settings = settings;
    }

    @Scheduled(cron = "${app.reminders.sweep-cron}", zone = "UTC")
    public void sweep() {
        if (settings.mode() == ReminderSettings.Mode.OFF) {
            return;
        }
        LocalDate today = LocalDate.now(clock);
        List<UUID> tenantIds = invoiceRepository.findTenantIdsWithOverdueCandidates(CANDIDATE_STATUSES, today);
        int total = 0;
        for (UUID tenantId : tenantIds) {
            try {
                total += settings.mode() == ReminderSettings.Mode.LEGACY
                        ? invoiceService.markOverdueForTenant(tenantId, today)
                        : enqueueOverdue(tenantId, today);
            } catch (RuntimeException e) {
                log.error("Overdue sweep failed for one tenant ({})", e.getClass().getSimpleName());
            }
        }
        if (!tenantIds.isEmpty()) {
            log.info("Overdue sweep marked {} invoice(s) across {} tenant(s)", total, tenantIds.size());
        }
    }

    private int enqueueOverdue(UUID tenantId, LocalDate today) {
        int marked = 0;
        for (UUID id : invoiceRepository.findOverdueIds(tenantId, CANDIDATE_STATUSES, today)) {
            try {
                if (transition.mark(tenantId, id, today)) {
                    marked++;
                }
            } catch (RuntimeException e) {
                log.error("Overdue transition failed for one invoice ({})", e.getClass().getSimpleName());
            }
        }
        return marked;
    }
}

package com.invoicebuilder.it;

import com.invoicebuilder.audit.AuditService;
import com.invoicebuilder.customer.Customer;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.invoice.dto.InvoiceRequest;
import com.invoicebuilder.invoice.dto.LineItemRequest;
import com.invoicebuilder.recurring.RecurringInvoiceRunner;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.recurring.Frequency;
import com.invoicebuilder.recurring.RecurringInvoice;
import com.invoicebuilder.recurring.RecurringInvoiceRepository;
import com.invoicebuilder.recurring.RecurringInvoiceService;
import com.invoicebuilder.recurring.RecurringLineItem;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.util.UUID;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Regression for the sweep transaction-poisoning bug: with real transaction
 * proxies, one schedule whose customer was soft-deleted must NOT roll back
 * the other schedules' drafts or freeze nextRun. (The pre-fix code failed
 * this: the inner create() marked the shared per-tenant transaction
 * rollback-only, everything rolled back, and the sweep repeated forever.)
 */
class RecurringSweepIT extends IntegrationTestBase {

    @Autowired private RecurringInvoiceRepository recurringRepository;
    @Autowired private RecurringInvoiceService recurringService;
    @Autowired private RecurringInvoiceRunner realRunner;
    @Autowired private AuditService audit;
    @Autowired private Clock clock;

    @Test
    void editingAfterCreationPreventsRecurringAutoSendAndDoesNotAdvanceTwice() {
        var tenant = createTenant();
        var customer = createCustomer(tenant, "Recurring");
        var today = LocalDate.of(2026, 12, 15);
        var schedule = schedule(tenant, customer, today);
        schedule.setAutoSend(true);
        recurringRepository.save(schedule);
        var withInterleavedEdit = new RecurringInvoiceRunner(recurringRepository, invoiceService) {
            @Override
            public UUID runOne(UUID scheduleId, UUID tenantId, LocalDate date) {
                UUID id = realRunner.runOne(scheduleId, tenantId, date);
                invoiceService.update(id, 0, new InvoiceRequest(customer.getId(), "EUR", today, today.plusDays(14),
                        List.of(new LineItemRequest("Edited before delivery", BigDecimal.ONE,
                                BigDecimal.TEN, BigDecimal.ZERO, BigDecimal.ZERO)),
                        BigDecimal.ZERO, null, null, "classic", DocType.INVOICE));
                return id;
            }
        };
        var service = new RecurringInvoiceService(recurringRepository, invoiceRepository, customerRepository,
                invoiceService, withInterleavedEdit, audit, clock);
        TenantContext.set(tenant.getId());
        assertThat(service.generateDueForTenant(tenant.getId(), today)).isOne();
        assertThat(service.generateDueForTenant(tenant.getId(), today)).isZero();
        var docs = invoiceRepository.search(tenant.getId(), DocType.INVOICE, null, null, null, null,
                org.springframework.data.domain.Pageable.unpaged());
        assertThat(docs.getContent()).singleElement().satisfies(draft -> {
            assertThat(draft.getStatus()).isEqualTo(InvoiceStatus.DRAFT);
            assertThat(draft.getDraftRevision()).isOne();
            assertThat(draft.getPublicToken()).isNull();
        });
        assertThat(recurringRepository.findByIdAndTenantId(schedule.getId(), tenant.getId())
                .orElseThrow().getNextRun()).isEqualTo(today.plusMonths(1));
    }

    private RecurringInvoice schedule(Tenant tenant, Customer customer, LocalDate nextRun) {
        RecurringInvoice r = new RecurringInvoice();
        r.setTenantId(tenant.getId());
        r.setCustomerId(customer.getId());
        r.setFrequency(Frequency.MONTHLY);
        r.setAnchorDay(nextRun.getDayOfMonth());
        r.setNextRun(nextRun);
        r.setActive(true);
        r.setAutoSend(false);
        r.setCurrency("EUR");
        r.setTemplate("classic");
        r.setDueDays(14);
        r.setDiscountAmount(BigDecimal.ZERO);
        r.setLineItems(List.of(new RecurringLineItem("Retainer", BigDecimal.ONE,
                new BigDecimal("100.00"), BigDecimal.ZERO, BigDecimal.ZERO)));
        return recurringRepository.save(r);
    }

    @Test
    void brokenScheduleDoesNotPoisonTheTenantSweep() {
        Tenant tenant = createTenant();
        Customer healthy = createCustomer(tenant, "Healthy Co");
        Customer vanished = createCustomer(tenant, "Vanished Co");
        softDelete(vanished);

        LocalDate today = LocalDate.now();
        RecurringInvoice healthySchedule = schedule(tenant, healthy, today);
        RecurringInvoice brokenSchedule = schedule(tenant, vanished, today);

        TenantContext.set(tenant.getId());
        int created = recurringService.generateDueForTenant(tenant.getId(), today);
        TenantContext.clear();

        // The healthy schedule's draft survived and is committed.
        assertThat(created).isEqualTo(1);
        var generated = invoiceRepository.search(tenant.getId(), DocType.INVOICE, null, null, null, null,
                org.springframework.data.domain.Pageable.unpaged());
        assertThat(generated.getTotalElements()).isEqualTo(1);
        assertThat(generated.getContent().getFirst().getDraftRevision()).isZero();

        // BOTH schedules advanced — the broken one skips its period instead of
        // retry-storming tomorrow.
        assertThat(recurringRepository.findById(healthySchedule.getId()).orElseThrow().getNextRun())
                .isAfter(today);
        assertThat(recurringRepository.findById(brokenSchedule.getId()).orElseThrow().getNextRun())
                .isAfter(today);
    }
}

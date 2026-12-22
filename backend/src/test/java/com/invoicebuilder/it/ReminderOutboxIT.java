package com.invoicebuilder.it;

import com.invoicebuilder.email.EmailService;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceRepository;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.invoice.OverdueSweeper;
import com.invoicebuilder.invoice.dto.SendInvoiceRequest;
import com.invoicebuilder.payment.PaymentMethod;
import com.invoicebuilder.payment.PaymentService;
import com.invoicebuilder.payment.ReversalReason;
import com.invoicebuilder.payment.dto.PaymentRequest;
import com.invoicebuilder.payment.dto.ReversalRequest;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.verifyNoInteractions;

@Import(ReminderTestClock.class)
@TestPropertySource(properties = {"app.reminders.mode=outbox", "app.reminders.worker-enabled=false",
        "app.reminders.sweep-cron=-"})
class ReminderOutboxIT extends IntegrationTestBase {
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 18);

    @Autowired private OverdueSweeper sweeper;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PaymentService payments;
    @MockitoSpyBean private InvoiceRepository invoices;
    @MockitoBean private EmailService mail;
    private Tenant tenant;

    @BeforeEach
    void fixture() {
        tenant = createTenant();
        // The Testcontainers database is shared. Limit discovery to this test's tenant.
        doReturn(List.of(tenant.getId())).when(invoices)
                .findTenantIdsWithOverdueCandidates(anyList(), eq(TODAY));
    }

    @AfterEach
    void removePendingWork() {
        jdbc.update("delete from reminder_job where tenant_id = ?", tenant.getId());
    }

    private Invoice due(InvoiceStatus status) {
        var invoice = createDocument(tenant, createCustomer(tenant, "Ada"), DocType.INVOICE, "25", status);
        invoice.setIssueDate(TODAY.minusDays(20));
        invoice.setDueDate(TODAY.minusDays(1));
        return invoices.save(invoice);
    }

    private List<UUID> pending() {
        return jdbc.queryForList("""
                select invoice_id from reminder_job where tenant_id = ? and state = 'PENDING'
                  and attempt_count = 0 and kind = 'AUTO_OVERDUE' and due_date = ?
                """, UUID.class, tenant.getId(), TODAY.minusDays(1));
    }

    @Test
    void simultaneousSweepsAfterSkippedInitialEmailProduceOneIntentWithoutTransport() throws Exception {
        var draft = due(InvoiceStatus.DRAFT);
        TenantContext.set(tenant.getId());
        invoiceService.send(draft.getId(), draft.getDraftRevision(), new SendInvoiceRequest(null, null, null, null, null, true));
        var together = new CyclicBarrier(2);
        try (var workers = Executors.newFixedThreadPool(2)) {
            var other = workers.submit(() -> {
                together.await(10, TimeUnit.SECONDS);
                sweeper.sweep();
                return null;
            });
            together.await(10, TimeUnit.SECONDS);
            sweeper.sweep();
            other.get(15, TimeUnit.SECONDS);
        }
        assertThat(invoices.findByIdAndTenantId(draft.getId(), tenant.getId()).orElseThrow().getStatus())
                .isEqualTo(InvoiceStatus.OVERDUE);
        verifyNoInteractions(mail);
        assertThat(invoiceService.listReminders(draft.getId())).isEmpty();
        assertThat(pending()).containsExactly(draft.getId());
    }

    @Test
    void aFailedStatusUpdateRollsBackItsIntentAndTheNeighborStillCommits() {
        var failed = due(InvoiceStatus.SENT);
        var healthy = due(InvoiceStatus.VIEWED);
        jdbc.execute("alter table invoice add constraint test_status_failure check (id <> '"
                + failed.getId() + "' or status <> 'OVERDUE')");
        try {
            sweeper.sweep();
            assertThat(pending()).containsExactly(healthy.getId());
            assertThat(invoices.findByIdAndTenantId(failed.getId(), tenant.getId()).orElseThrow().getStatus())
                    .isEqualTo(InvoiceStatus.SENT);
            assertThat(invoices.findByIdAndTenantId(healthy.getId(), tenant.getId()).orElseThrow().getStatus())
                    .isEqualTo(InvoiceStatus.OVERDUE);
            verifyNoInteractions(mail);
        } finally {
            jdbc.execute("alter table invoice drop constraint test_status_failure");
        }
    }

    @Test
    void skipsPaidCoveredAndPreviouslyOverdueDocuments() {
        due(InvoiceStatus.PAID);
        due(InvoiceStatus.OVERDUE);
        var covered = due(InvoiceStatus.VIEWED);
        covered.setAmountPaid(new BigDecimal("5.00"));
        covered.setCreditedAmount(new BigDecimal("20.00"));
        invoices.save(covered);
        sweeper.sweep();
        assertThat(pending()).isEmpty();
        verifyNoInteractions(mail);
    }

    @Test
    void refundReopensOverdueDebtWithoutCreatingAnIntent() {
        var invoice = due(InvoiceStatus.SENT);
        TenantContext.set(tenant.getId());
        var payment = payments.record(invoice.getId(), new PaymentRequest(
                new BigDecimal("25.00"), PaymentMethod.CASH, null, null));
        payments.recordReversal(payment.id(),
                new ReversalRequest(new BigDecimal("15.00"), ReversalReason.REFUND, null));

        sweeper.sweep();

        var reopened = invoiceService.get(invoice.getId());
        assertThat(reopened.getStatus()).isEqualTo(InvoiceStatus.OVERDUE);
        assertThat(reopened.getAmountDue()).isEqualByComparingTo("15.00");
        assertThat(pending()).isEmpty();
        verifyNoInteractions(mail);
    }
}

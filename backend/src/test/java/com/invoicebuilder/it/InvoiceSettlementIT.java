package com.invoicebuilder.it;

import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.customer.Customer;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.invoice.dto.InvoiceRequest;
import com.invoicebuilder.invoice.dto.LineItemRequest;
import com.invoicebuilder.payment.PaymentMethod;
import com.invoicebuilder.payment.PaymentService;
import com.invoicebuilder.payment.ReversalReason;
import com.invoicebuilder.payment.dto.PaymentRequest;
import com.invoicebuilder.payment.dto.ReversalRequest;
import com.invoicebuilder.receivables.ReceivablesQuery;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class InvoiceSettlementIT extends IntegrationTestBase {

    @Autowired private PaymentService payments;
    @Autowired private ReceivablesQuery receivables;
    private Tenant tenant;
    private Customer customer;
    private UUID invoiceId;
    private UUID noteId;

    @BeforeEach
    void draftPartialCredit() {
        tenant = createTenant();
        customer = createCustomer(tenant, "Credited");
        invoiceId = createDocument(tenant, customer, DocType.INVOICE, "100.00", InvoiceStatus.SENT).getId();
        TenantContext.set(tenant.getId());
        noteId = invoiceService.createCreditNote(invoiceId).getId();
        assertThat(invoiceService.get(noteId).getDraftRevision()).isZero();
        invoiceService.update(noteId, 0, credit(customer.getId(), "EUR"));
    }

    private InvoiceRequest credit(UUID customerId, String currency) {
        return new InvoiceRequest(customerId, currency, LocalDate.now(), LocalDate.now(),
                List.of(new LineItemRequest("Adjustment", BigDecimal.ONE, new BigDecimal("20.00"),
                        BigDecimal.ZERO, BigDecimal.ZERO)), BigDecimal.ZERO, null, null, null, DocType.CREDIT_NOTE);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void mixedSettlementIsOrderIndependentAndReversesOnlyCash(boolean creditFirst) {
        if (creditFirst) {
            invoiceService.issueCreditNote(noteId, 1);
        }
        var payment = payments.record(invoiceId,
                new PaymentRequest(new BigDecimal("80.00"), PaymentMethod.CASH, null, null));
        if (!creditFirst) {
            invoiceService.issueCreditNote(noteId, 1);
        }
        Invoice settled = invoiceService.get(invoiceId);
        assertThat(settled.getStatus()).isEqualTo(InvoiceStatus.PAID);
        assertThat(settled.getAmountPaid()).isEqualByComparingTo("80.00");
        assertThat(settled.getCreditedAmount()).isEqualByComparingTo("20.00");
        assertThat(settled.getPaidAt()).isNotNull();
        var since = OffsetDateTime.now().minusDays(1);
        assertThat(invoiceRepository.sumPaidSinceByCurrency(tenant.getId(), since))
                .singleElement().satisfies(row -> assertThat((BigDecimal) row[1]).isEqualByComparingTo("80.00"));
        assertThat(invoiceRepository.revenueByMonth(tenant.getId(), since))
                .singleElement().satisfies(row -> assertThat((BigDecimal) row[2]).isEqualByComparingTo("80.00"));

        payments.recordReversal(payment.id(), new ReversalRequest(
                new BigDecimal("5.00"), ReversalReason.REFUND, null));
        Invoice reopened = invoiceService.get(invoiceId);
        assertThat(reopened.getStatus()).isEqualTo(InvoiceStatus.SENT);
        assertThat(reopened.getPaidAt()).isNull();
        assertThat(reopened.getAmountPaid()).isEqualByComparingTo("75.00");
        assertThat(reopened.getCreditedAmount()).isEqualByComparingTo("20.00");
        assertThat(invoiceService.get(invoiceId).getDraftRevision()).isZero();
        assertThat(invoiceService.get(noteId).getDraftRevision()).isOne();
        assertThat(receivables.summary(tenant.getId(), LocalDate.now(), null).get("EUR").open())
                .isEqualByComparingTo("5.00");
    }

    @Test
    void lateCashOnFullyCreditedInvoiceIsReportedUntilReversed() {
        var fullCredit = invoiceService.createCreditNote(invoiceId);
        invoiceService.issueCreditNote(fullCredit.getId(), fullCredit.getDraftRevision());
        assertThat(invoiceService.get(invoiceId).getPaidAt()).isNull();

        var receipt = payments.recordExternal(invoiceId, new BigDecimal("100.00"), "EUR",
                PaymentMethod.CARD, "pi_" + UUID.randomUUID(), "Late payment").orElseThrow();
        var current = invoiceService.get(invoiceId);
        assertThat(current.getAmountDue()).isZero();
        assertThat(current.getOverpayment()).isEqualByComparingTo("100.00");
        var since = OffsetDateTime.now().minusDays(1);
        assertThat(invoiceRepository.sumPaidSinceByCurrency(tenant.getId(), since))
                .singleElement().satisfies(row -> assertThat((BigDecimal) row[1]).isEqualByComparingTo("100.00"));
        assertThat(current.getPaidAt()).isNotNull();

        payments.recordReversal(receipt.id(), new ReversalRequest(new BigDecimal("100.00"),
                ReversalReason.REFUND, "Return excess"));
        current = invoiceService.get(invoiceId);
        assertThat(current.getStatus()).isEqualTo(InvoiceStatus.PAID);
        assertThat(current.getPaidAt()).isNull();
        assertThat(current.getOverpayment()).isZero();
        assertThat(invoiceRepository.sumPaidSinceByCurrency(tenant.getId(), since)).isEmpty();
    }

    @Test
    void tenantCustomerAndCurrencyCannotBeSubstituted() {
        assertThatThrownBy(() -> invoiceService.create(credit(customer.getId(), "EUR")))
                .isInstanceOf(AppException.class);
        assertThatThrownBy(() -> invoiceService.update(noteId, 1, credit(customer.getId(), "USD")))
                .isInstanceOf(AppException.class);
        UUID otherCustomer = createCustomer(tenant, "Other").getId();
        assertThatThrownBy(() -> invoiceService.update(noteId, 1, credit(otherCustomer, "EUR")))
                .isInstanceOf(AppException.class);
        TenantContext.set(createTenant().getId());
        assertThatThrownBy(() -> invoiceService.issueCreditNote(noteId, 1)).isInstanceOf(AppException.class);
        TenantContext.set(tenant.getId());
        assertThat(invoiceService.get(invoiceId).getCreditedAmount()).isZero();
    }

    @Test
    void concurrentCashAndCreditCannotBothConsumeTheSameRemainingDebt() throws Exception {
        var start = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var credit = pool.submit(() -> issue(start));
            var cash = pool.submit(() -> {
                TenantContext.set(tenant.getId());
                try {
                    start.await(10, TimeUnit.SECONDS);
                    payments.record(invoiceId, new PaymentRequest(
                            new BigDecimal("90.00"), PaymentMethod.CASH, null, null));
                    return true;
                } catch (AppException exceedsBalance) {
                    assertThat(exceedsBalance.errorCode()).isEqualTo(ErrorCode.VALIDATION_FAILED);
                    return false;
                } finally {
                    TenantContext.clear();
                }
            });
            boolean issued = credit.get(20, TimeUnit.SECONDS);
            assertThat(cash.get(20, TimeUnit.SECONDS)).isEqualTo(!issued);
            Invoice current = invoiceService.get(invoiceId);
            assertThat(current.getAmountPaid()).isEqualByComparingTo(issued ? "0.00" : "90.00");
            assertThat(current.getCreditedAmount()).isEqualByComparingTo(issued ? "20.00" : "0.00");
            assertThat(current.getAmountDue()).isEqualByComparingTo(issued ? "80.00" : "10.00");
            assertThat(current.getOverpayment()).isZero();
        }
    }

    @Test
    void concurrentIssueOfOnePartialCreditAppliesExactlyOnce() throws Exception {
        var start = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> issue(start));
            var second = pool.submit(() -> issue(start));
            assertThat(List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(true, false);
        }
        assertThat(invoiceService.get(invoiceId).getCreditedAmount()).isEqualByComparingTo("20.00");
        assertThat(invoiceService.get(noteId).getStatus()).isEqualTo(InvoiceStatus.SENT);
    }

    private boolean issue(CyclicBarrier start) throws Exception {
        TenantContext.set(tenant.getId());
        try {
            start.await(10, TimeUnit.SECONDS);
            invoiceService.issueCreditNote(noteId, 1);
            return true;
        } catch (AppException rejected) {
            assertThat(rejected.errorCode()).isIn(ErrorCode.INVALID_STATE_TRANSITION, ErrorCode.VALIDATION_FAILED);
            return false;
        } finally {
            TenantContext.clear();
        }
    }
}

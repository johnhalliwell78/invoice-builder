package com.invoicebuilder.stripe;

import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.it.IntegrationTestBase;
import com.invoicebuilder.payment.PaymentMethod;
import com.invoicebuilder.payment.PaymentReversalRepository;
import com.invoicebuilder.payment.PaymentService;
import com.invoicebuilder.payment.ReversalReason;
import com.invoicebuilder.payment.dto.ReversalRequest;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static com.invoicebuilder.stripe.StripeWebhookService.Outcome.ACKNOWLEDGED;
import static com.invoicebuilder.stripe.StripeWebhookService.Outcome.PROCESSED;
import static com.invoicebuilder.stripe.StripeWebhookService.Outcome.RETRY;
import static org.assertj.core.api.Assertions.assertThat;

@TestPropertySource(properties = "app.stripe.webhook-secret=" + StripeRefundIT.SECRET)
class StripeRefundIT extends IntegrationTestBase {

    static final String SECRET = "synthetic-refund-test";
    private final String suffix = UUID.randomUUID().toString();
    private final String intent = "pi_" + suffix;
    private Invoice invoice;
    private UUID paymentId;

    @Autowired private StripeWebhookService webhooks;
    @Autowired private StripeEventRepository events;
    @Autowired private PaymentService payments;
    @Autowired private PaymentReversalRepository reversals;

    @BeforeEach
    void collectCardPayment() {
        Tenant tenant = createTenant();
        invoice = createDocument(tenant, createCustomer(tenant, "Card"), DocType.INVOICE,
                "100.00", InvoiceStatus.SENT);
        TenantContext.set(tenant.getId());
        paymentId = payments.recordExternal(invoice.getId(), new BigDecimal("100.00"), "EUR",
                PaymentMethod.CARD, intent, "Test checkout").orElseThrow().id();
        TenantContext.clear();
    }

    private StripeWebhookService.Outcome refund(int event, int totalMinor) {
        return refund(intent, event, totalMinor);
    }

    private StripeWebhookService.Outcome refund(String paymentIntent, int event, int totalMinor) {
        String body = """
                {"id":"evt_%s_%d","type":"charge.refunded","object":"event","api_version":"%s",
                 "data":{"object":{"object":"charge","id":"ch_%s","payment_intent":"%s",
                   "currency":"eur","amount_refunded":%d}}}
                """.formatted(suffix, event, com.stripe.Stripe.API_VERSION, suffix, paymentIntent, totalMinor);
        return webhooks.handle(body, StripeSignatures.header(body, SECRET));
    }

    private StripeWebhookService.Outcome checkout(Invoice target, int event, String type, String intentJson) {
        String body = """
                {"id":"evt_%s_%d","type":"checkout.session.%s","object":"event","api_version":"%s",
                 "data":{"object":{"object":"checkout.session","id":"cs_%s","payment_intent":%s,
                   "payment_status":"paid","amount_total":10000,"currency":"eur",
                   "metadata":{"invoiceId":"%s","tenantId":"%s"}}}}
                """.formatted(suffix, event, type, com.stripe.Stripe.API_VERSION, suffix, intentJson,
                target.getId(), target.getTenantId());
        return webhooks.handle(body, StripeSignatures.header(body, SECRET));
    }

    @Test
    void earlyRefundBooksOnceAfterTheMatchingCheckoutArrives() {
        Tenant tenant = createTenant();
        Invoice target = createDocument(tenant, createCustomer(tenant, "Later checkout"),
                DocType.INVOICE, "100.00", InvoiceStatus.SENT);
        String delayed = "pi_later_" + suffix;
        assertThat(refund(delayed, 1, 1001)).isEqualTo(RETRY);
        assertThat(events.existsById("evt_" + suffix + "_1")).isFalse();

        assertThat(checkout(target, 2, "completed", "\"" + delayed + "\"")).isEqualTo(PROCESSED);
        assertThat(refund(delayed, 1, 1001)).isEqualTo(PROCESSED);
        assertThat(refund(delayed, 1, 1001)).isEqualTo(ACKNOWLEDGED);
        Invoice current = invoiceRepository.findById(target.getId()).orElseThrow();
        assertThat(current.getAmountPaid()).isEqualByComparingTo("89.99");
        assertThat(current.getAmountDue()).isEqualByComparingTo("10.01");
        assertThat(current.getStatus()).isEqualTo(InvoiceStatus.SENT);
        assertThat(invoiceRepository.findById(invoice.getId()).orElseThrow().getAmountPaid())
                .isEqualByComparingTo("100.00");
    }

    @Test
    void paidSessionWithoutIntentCannotDoubleBookWhenTheIntentArrives() {
        Tenant tenant = createTenant();
        Invoice target = createDocument(tenant, createCustomer(tenant, "Delayed"), DocType.INVOICE,
                "100.00", InvoiceStatus.SENT);
        String delayed = "\"pi_delayed_" + suffix + "\"";
        var incomplete = checkout(target, 1, "completed", "null");
        assertThat(checkout(target, 2, "async_payment_succeeded", delayed)).isEqualTo(PROCESSED);
        assertThat(invoiceRepository.findById(target.getId()).orElseThrow().getAmountPaid())
                .isEqualByComparingTo("100.00");
        assertThat(incomplete).isEqualTo(RETRY);
        assertThat(events.existsById("evt_" + suffix + "_1")).isFalse();
        assertThat(checkout(target, 1, "completed", delayed)).isEqualTo(ACKNOWLEDGED);
    }

    @Test
    void simultaneousCompletionAndAsyncSuccessBookOneReceipt() throws Exception {
        Tenant tenant = createTenant();
        Invoice target = createDocument(tenant, createCustomer(tenant, "Concurrent"), DocType.INVOICE,
                "100.00", InvoiceStatus.SENT);
        String delayed = "\"pi_delayed_" + suffix + "\"";
        var gate = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> {
                gate.await(10, TimeUnit.SECONDS);
                return checkout(target, 1, "completed", delayed);
            });
            var second = pool.submit(() -> {
                gate.await(10, TimeUnit.SECONDS);
                return checkout(target, 2, "async_payment_succeeded", delayed);
            });
            assertThat(List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(PROCESSED, ACKNOWLEDGED);
        }
        assertThat(invoiceRepository.findById(target.getId()).orElseThrow().getAmountPaid())
                .isEqualByComparingTo("100.00");
    }

    @Test
    void existingIntentOnAnotherInvoiceRetriesWithoutConsumingTheEvent() {
        Tenant tenant = tenantRepository.findById(invoice.getTenantId()).orElseThrow();
        Invoice target = createDocument(tenant, createCustomer(tenant, "Conflict"), DocType.INVOICE,
                "100.00", InvoiceStatus.SENT);
        assertThat(checkout(target, 1, "completed", "\"" + intent + "\"")).isEqualTo(RETRY);
        assertThat(events.existsById("evt_" + suffix + "_1")).isFalse();
        assertThat(invoiceRepository.findById(target.getId()).orElseThrow().getAmountPaid()).isZero();
    }

    @Test
    void historicalSessionReceiptRequiresReconciliationBeforeBookingAnIntent() {
        Tenant tenant = createTenant();
        Invoice target = createDocument(tenant, createCustomer(tenant, "Legacy"), DocType.INVOICE,
                "100.00", InvoiceStatus.SENT);
        TenantContext.set(tenant.getId());
        payments.recordExternal(target.getId(), new BigDecimal("100.00"), "EUR", PaymentMethod.CARD,
                "cs_" + suffix, "Legacy checkout");
        TenantContext.clear();

        var result = checkout(target, 1, "completed", "\"pi_delayed_" + suffix + "\"");
        assertThat(invoiceRepository.findById(target.getId()).orElseThrow().getAmountPaid())
                .isEqualByComparingTo("100.00");
        assertThat(result).isEqualTo(RETRY);
        assertThat(events.existsById("evt_" + suffix + "_1")).isFalse();
    }

    private StripeWebhookService.Outcome dispute(int event, int amountMinor) {
        String body = """
                {"id":"evt_%s_%d","type":"charge.dispute.created","object":"event","api_version":"%s",
                 "data":{"object":{"object":"dispute","id":"dp_%s","payment_intent":"%s",
                   "currency":"eur","amount":%d}}}
                """.formatted(suffix, event, com.stripe.Stripe.API_VERSION, suffix, intent, amountMinor);
        return webhooks.handle(body, StripeSignatures.header(body, SECRET));
    }

    @Test
    void concurrentDisputeAndRefundStaySeparateAndReplaysCannotIncreaseThem() throws Exception {
        var gate = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> { gate.await(10, TimeUnit.SECONDS); return dispute(1, 3000); });
            var second = pool.submit(() -> { gate.await(10, TimeUnit.SECONDS); return refund(2, 4000); });
            assertThat(first.get(20, TimeUnit.SECONDS)).isEqualTo(PROCESSED);
            assertThat(second.get(20, TimeUnit.SECONDS)).isEqualTo(PROCESSED);
        }
        assertThat(dispute(3, 3000)).isEqualTo(ACKNOWLEDGED);
        assertThat(refund(4, 4000)).isEqualTo(ACKNOWLEDGED);
        assertThat(refund(5, 7000)).isEqualTo(PROCESSED);
        assertReopenedWithCash("0.00");
    }

    @Test
    void refundBeyondUndisputedCashRetriesWithoutConsumingTheEvent() {
        assertThat(dispute(1, 3000)).isEqualTo(PROCESSED);
        assertThat(refund(2, 2000)).isEqualTo(PROCESSED);
        assertThat(refund(3, 7001)).isEqualTo(RETRY);
        assertThat(events.existsById("evt_" + suffix + "_3")).isFalse();
        assertReopenedWithCash("50.00");
        assertThat(refund(3, 7000)).isEqualTo(PROCESSED);
        assertReopenedWithCash("0.00");
    }

    @Test
    void historicalBareChargeReferenceCountsTowardTheWatermark() {
        TenantContext.set(invoice.getTenantId());
        var manual = payments.recordReversal(paymentId, new ReversalRequest(new BigDecimal("20.00"),
                ReversalReason.REFUND, "Legacy refund"));
        var legacy = reversals.findById(manual.id()).orElseThrow();
        legacy.setExternalId("refund:ch_" + suffix);
        reversals.saveAndFlush(legacy);
        TenantContext.clear();

        assertThat(refund(2, 5000)).isEqualTo(PROCESSED);
        assertThat(refund(3, 5000)).isEqualTo(ACKNOWLEDGED);
        assertReopenedWithCash("50.00");
    }

    @Test
    void signedEventWithoutChargeIdDoesNotBookOrConsumeTheEvent() {
        String body = """
                {"id":"evt_%s_1","type":"charge.refunded","object":"event","api_version":"%s",
                 "data":{"object":{"object":"charge","payment_intent":"%s",
                   "currency":"eur","amount_refunded":2000}}}
                """.formatted(suffix, com.stripe.Stripe.API_VERSION, intent);
        assertThat(webhooks.handle(body, StripeSignatures.header(body, SECRET))).isEqualTo(RETRY);
        assertThat(refund(1, 5000)).isEqualTo(PROCESSED);
        assertReopenedWithCash("50.00");
    }

    @Test
    void signedSuccessiveRefundsOnOneChargeBookOnlyTheDelta() {
        assertThat(refund(1, 2000)).isEqualTo(PROCESSED);
        assertThat(refund(1, 2000)).isEqualTo(ACKNOWLEDGED);
        assertThat(refund(2, 5000)).isEqualTo(PROCESSED);
        assertThat(refund(3, 5000)).isEqualTo(ACKNOWLEDGED);
        assertThat(refund(4, 2000)).isEqualTo(ACKNOWLEDGED);

        TenantContext.set(invoice.getTenantId());
        assertThat(payments.listReversals(invoice.getId())).extracting(r -> r.amount().toPlainString())
                .containsExactlyInAnyOrder("20.00", "30.00");
        assertReopenedWithCash("50.00");
    }

    @Test
    void reverseOrderIgnoresSmallerTotalAndKeepsManualReversalsSeparate() {
        TenantContext.set(invoice.getTenantId());
        payments.recordReversal(paymentId, new ReversalRequest(new BigDecimal("10.00"),
                ReversalReason.REFUND, "Separate manual refund"));
        TenantContext.clear();
        assertThat(refund(2, 5000)).isEqualTo(PROCESSED);
        assertThat(refund(1, 2000)).isEqualTo(ACKNOWLEDGED);
        assertReopenedWithCash("40.00");
    }

    @Test
    void concurrentDeliveriesReconcileToTheLargestSignedTotal() throws Exception {
        var gate = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> { gate.await(10, TimeUnit.SECONDS); return refund(1, 2000); });
            var second = pool.submit(() -> { gate.await(10, TimeUnit.SECONDS); return refund(2, 5000); });
            assertThat(first.get(20, TimeUnit.SECONDS)).isIn(PROCESSED, ACKNOWLEDGED);
            assertThat(second.get(20, TimeUnit.SECONDS)).isEqualTo(PROCESSED);
        }
        assertReopenedWithCash("50.00");
    }

    private void assertReopenedWithCash(String cash) {
        Invoice current = invoiceRepository.findById(invoice.getId()).orElseThrow();
        assertThat(current.getAmountPaid()).isEqualByComparingTo(cash);
        assertThat(current.getStatus()).isEqualTo(InvoiceStatus.SENT);
        assertThat(current.getPaidAt()).isNull();
    }
}

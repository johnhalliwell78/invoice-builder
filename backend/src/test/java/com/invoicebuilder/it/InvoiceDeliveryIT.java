package com.invoicebuilder.it;

import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.email.EmailService;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.payment.PaymentMethod;
import com.invoicebuilder.payment.PaymentService;
import com.invoicebuilder.payment.dto.PaymentRequest;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.verifyNoInteractions;

class InvoiceDeliveryIT extends IntegrationTestBase {

    @Autowired private PaymentService payments;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate transaction;
    @MockitoBean private EmailService mail;

    @Test
    void manualReminderWaitsForConcurrentSettlementAndDoesNotSendAStaleBalance() throws Exception {
        var tenant = createTenant();
        var id = createDocument(tenant, createCustomer(tenant, "Recipient"), DocType.INVOICE,
                "25.00", InvoiceStatus.SENT).getId();
        TenantContext.set(tenant.getId());
        try (var worker = Executors.newSingleThreadExecutor()) {
            var resend = transaction.execute(status -> {
                payments.record(id, new PaymentRequest(new BigDecimal("25.00"), PaymentMethod.CASH, null, null));
                var request = worker.submit(() -> {
                    TenantContext.set(tenant.getId());
                    try {
                        invoiceService.resend(id, null);
                        return null;
                    } catch (AppException e) {
                        return e.errorCode();
                    } finally {
                        TenantContext.clear();
                    }
                });
                await().atMost(Duration.ofSeconds(10)).until(() -> request.isDone() || jdbc.queryForObject("""
                        select count(*) from pg_stat_activity where datname = current_database()
                        and wait_event_type = 'Lock' and query like '%invoice%'
                        """, Integer.class) > 0);
                return request;
            });
            verifyNoInteractions(mail);
            assertThat(resend.get(10, TimeUnit.SECONDS)).isEqualTo(ErrorCode.INVALID_STATE_TRANSITION);
            assertThat(invoiceService.listReminders(id)).isEmpty();
        }
    }
}

package com.invoicebuilder.it;

import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.receivables.ReceivablesFilter;
import com.invoicebuilder.receivables.ReceivablesService;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mockingDetails;

@Transactional
class ReceivablesScaleIT extends IntegrationTestBase {
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ReceivablesService service;
    @MockitoSpyBean private NamedParameterJdbcTemplate statements;

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void paymentCommittingBetweenTotalsAndRowsOnlyAppearsOnTheNextRead() {
        var tenant = createTenant();
        var invoice = createDocument(tenant, createCustomer(tenant, "Snapshot"),
                DocType.INVOICE, "100.00", InvoiceStatus.SENT);
        TenantContext.set(tenant.getId());
        var filter = new ReceivablesFilter(invoice.getCurrency(), null, null, 0, 25, null);
        doAnswer(call -> {
            call.callRealMethod();
            // Commit on a different connection, before the request issues the page query.
            try (var pool = Executors.newSingleThreadExecutor()) {
                assertThat(pool.submit(() -> jdbc.update(
                        "update invoice set amount_paid = total, status = 'PAID' where id = ?", invoice.getId()))
                        .get(5, TimeUnit.SECONDS)).isOne();
            }
            return null;
        }).doCallRealMethod().when(statements).query(anyString(), any(SqlParameterSource.class),
                any(RowCallbackHandler.class));

        var first = service.list(filter);
        assertThat(first.summaries().getFirst().open()).isEqualTo("100.00");
        assertThat(first.rows()).singleElement().satisfies(row -> assertThat(row.amountDue()).isEqualTo("100.00"));
        var next = service.list(filter);
        assertThat(next.summaries()).isEmpty();
        assertThat(next.rows()).isEmpty();
    }

    @Test
    void queueAndSelectiveCustomerFilterUseTwoBoundedQueriesAtEitherPageSize() {
        var tenant = createTenant();
        var ordinary = createCustomer(tenant, "Primary");
        var rare = createCustomer(tenant, "Secondary");
        customerRepository.flush();
        jdbc.update("""
                insert into invoice (tenant_id, customer_id, invoice_number, status, doc_type,
                                     currency, issue_date, due_date, total, amount_paid, credited_amount)
                select ?, case when n % 500 = 0 then ? else ? end, 'SCALE-' || n,
                       'SENT', 'INVOICE', 'EUR', current_date - 365, current_date - n % 120,
                       100.00, 30.00, 20.00
                from generate_series(1, 10000) n
                """, tenant.getId(), rare.getId(), ordinary.getId());
        TenantContext.set(tenant.getId());
        for (int size : List.of(25, 50)) {
            verifyPage(size, null, 10000);
            verifyPage(size, rare.getId(), 20);
        }
    }

    private void verifyPage(int size, UUID customer, int expected) {
        clearInvocations(statements);
        var page = service.list(new ReceivablesFilter("EUR", customer, null, 0, size, null));
        assertThat(page.rows()).hasSize(Math.min(size, expected));
        assertThat(page.totalElements()).isEqualTo(expected);
        assertThat(page.summaries().getFirst().open()).isEqualTo(expected * 50 + ".00");
        var queries = mockingDetails(statements).getInvocations().stream()
                .filter(call -> call.getMethod().getName().equals("query")).toList();
        assertThat(queries).hasSize(2);
        if (size == 25) {
            for (var call : queries) {
                String sql = call.getArgument(0);
                SqlParameterSource params = call.getArgument(1);
                var plan = statements.queryForList("EXPLAIN (ANALYZE, BUFFERS) " + sql, params, String.class);
                System.out.printf("Customer filter %s%n%s%n", customer != null, String.join("\n", plan));
            }
        }
    }
}

package com.invoicebuilder.it;

import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.reporting.CashActivityService;
import com.invoicebuilder.reporting.dto.CashActivityResponse;
import com.invoicebuilder.reporting.dto.CashActivityResponse.CashTotals;
import com.invoicebuilder.reporting.dto.CashActivityResponse.Kind;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.Test;
import org.mockito.invocation.Invocation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mockingDetails;

@Transactional
class CashActivityScaleIT extends IntegrationTestBase {
    private static final LocalDate START = LocalDate.of(2026, 2, 1);
    private static final LocalDate END = LocalDate.of(2026, 2, 28);

    @Autowired private JdbcTemplate jdbc;
    @Autowired private CashActivityService service;
    @MockitoSpyBean private NamedParameterJdbcTemplate statements;

    @Test
    void repeatedSmallReadsDoNotPinAGenericPlanForTheNextImport() {
        Tenant tenant = createTenant();
        TenantContext.set(tenant.getId());
        // Reuse this transaction's connection beyond the driver's preparation
        // threshold. Check plan reuse directly, without a machine-specific timer.
        jdbc.execute("set local plan_cache_mode = force_generic_plan");
        clearInvocations(statements);
        assertThat(service.read(START, END).events()).isEmpty();
        String sql = onlyRead().getArgument(0);
        // Match the actual SQL up to the first bind, before PostgreSQL numbers it.
        String prefix = sql.substring(0, sql.indexOf(':'));
        String genericPlans = """
                select coalesce(sum(generic_plans), 0) from pg_prepared_statements
                where starts_with(statement, ?)
                """;
        Long before = jdbc.queryForObject(genericPlans, Long.class, prefix);
        for (int n = 1; n < 12; n++) {
            assertThat(service.read(START, END).events()).isEmpty();
        }
        assertThat(jdbc.queryForObject(genericPlans, Long.class, prefix)).isEqualTo(before);

        seed(tenant);
        assertThat(service.read(START, END).events()).hasSize(10_000);
        assertThat(jdbc.queryForObject(genericPlans, Long.class, prefix)).isEqualTo(before);
    }

    @Test
    void oneSnapshotAtTheExactLimitWithConcentratedReversalsAndAnotherBusyTenant() {
        Tenant tenant = createTenant();
        seed(tenant);
        seed(createTenant());
        jdbc.execute("set local time zone 'America/Los_Angeles'");
        TenantContext.set(tenant.getId());
        // A newly loaded tenant may not be represented in table statistics yet.
        var fresh = measure(START, END);
        jdbc.execute("analyze invoice");
        jdbc.execute("analyze payment");
        jdbc.execute("analyze payment_reversal");

        var broad = measure(START, END);
        assertThat(fresh.events()).isEqualTo(broad.events());
        assertThat(fresh.totals()).isEqualTo(broad.totals());
        assertThat(broad.events()).hasSize(10_000);
        assertThat(broad.events()).filteredOn(e -> e.kind() == Kind.RECEIPT && e.hasReversal()).hasSize(500);
        assertThat(broad.events()).filteredOn(e -> e.kind() == Kind.REVERSAL).hasSize(5_000)
                .allMatch(e -> e.occurredOn().equals(END));
        assertThat(broad.totals()).containsExactly(new CashTotals("EUR", "5000.00", "50.00", "4950.00"));

        var narrow = measure(START, START);
        assertThat(narrow.events()).hasSize(200);
        assertThat(narrow.totals()).containsExactly(new CashTotals("EUR", "200.00", "0.00", "200.00"));

        jdbc.update("""
                insert into payment (tenant_id, invoice_id, amount, method, paid_on)
                select tenant_id, id, 1.00, 'BANK_TRANSFER', ? from invoice
                where tenant_id = ? and invoice_number = 'SCALE-1'
                """, START, tenant.getId());
        assertTooLarge();
    }

    private void seed(Tenant tenant) {
        var customer = createCustomer(tenant, "Scale");
        customerRepository.flush();
        jdbc.update("""
                insert into invoice (tenant_id, customer_id, invoice_number, status, doc_type,
                                     currency, issue_date, due_date, total)
                select ?, ?, 'SCALE-' || n, 'SENT', 'INVOICE', 'EUR', date '2026-02-01' + (n % 25),
                       '2026-02-28', 2.00 from generate_series(1, 5000) n
                """, tenant.getId(), customer.getId());
        jdbc.update("""
                insert into payment (tenant_id, invoice_id, amount, method, paid_on)
                select tenant_id, id, 1.00, 'BANK_TRANSFER', issue_date from invoice where tenant_id = ?
                """, tenant.getId());
        jdbc.update("""
                insert into payment_reversal (tenant_id, payment_id, invoice_id, amount, reason, created_at)
                select p.tenant_id, p.id, p.invoice_id, 0.01, 'REFUND', '2026-02-28T00:00:00Z'
                from (select * from payment where tenant_id = ? order by id limit 500) p
                cross join generate_series(1, 10)
                """, tenant.getId());
    }

    private CashActivityResponse measure(LocalDate from, LocalDate to) {
        clearInvocations(statements);
        var snapshot = service.read(from, to);
        var query = onlyRead();
        String sql = query.getArgument(0);
        SqlParameterSource params = query.getArgument(1);
        var plan = statements.queryForList("EXPLAIN (ANALYZE, BUFFERS) " + sql, params, String.class);
        System.out.printf("Cash activity %s through %s (%d rows)%n%s%n",
                from, to, snapshot.events().size(), String.join("\n", plan));
        return snapshot;
    }

    @Test
    void oversizedPeriodAlwaysAsksForAShorterRangeEvenWithMalformedFirstRow() {
        Tenant tenant = createTenant();
        var customer = createCustomer(tenant, "Repeated");
        customerRepository.flush();
        TenantContext.set(tenant.getId());
        jdbc.update("""
                insert into invoice (tenant_id, customer_id, invoice_number, status, doc_type,
                                     currency, issue_date, due_date, total)
                values (?, ?, 'REPEAT', 'SENT', 'INVOICE', 'EUR', '2026-01-01', '2026-02-28', 20000)
                """, tenant.getId(), customer.getId());
        jdbc.update("""
                insert into payment (tenant_id, invoice_id, amount, method, paid_on)
                select i.tenant_id, i.id, 1.00, case when n = 1 then 'LEGACY' else 'BANK_TRANSFER' end,
                       case when n = 1 then date '2026-02-01' else date '2026-02-02' end
                from invoice i cross join generate_series(1, 10001) n where i.tenant_id = ?
                """, tenant.getId());
        var repeated = measure(START.plusDays(1), END);
        assertThat(repeated.events()).hasSize(10_000);
        assertThat(repeated.totals()).containsExactly(new CashTotals("EUR", "10000.00", "0.00", "10000.00"));
        assertTooLarge();

        // A later reversal belongs to its exact payment, even when thousands
        // of other receipts share the invoice, date and amount.
        jdbc.update("""
                insert into payment_reversal (tenant_id, payment_id, invoice_id, amount, reason, created_at)
                select tenant_id, id, invoice_id, 0.01, 'REFUND', '2026-03-01T00:00:00Z'
                from payment where tenant_id = ? and paid_on = ? order by id limit 9999
                """, tenant.getId(), START.plusDays(1));
        var flagged = measure(START.plusDays(1), END);
        assertThat(flagged.events()).hasSize(10_000);
        assertThat(flagged.events().subList(0, 9999)).allMatch(e -> e.hasReversal());
        assertThat(flagged.events().getLast().hasReversal()).isFalse();
        assertThat(flagged.totals()).isEqualTo(repeated.totals());
    }

    private void assertTooLarge() {
        clearInvocations(statements);
        assertThatThrownBy(() -> service.read(START, END)).isInstanceOfSatisfying(AppException.class,
                ex -> assertThat(ex.errorCode()).isEqualTo(ErrorCode.ACTIVITY_RANGE_TOO_LARGE));
        onlyRead();
    }

    private Invocation onlyRead() {
        var reads = mockingDetails(statements).getInvocations().stream()
                .filter(call -> call.getMethod().getName().equals("execute")
                        || call.getMethod().getName().startsWith("query"))
                .toList();
        assertThat(reads).hasSize(1);
        return reads.getFirst();
    }
}

package com.invoicebuilder.receivables;

import com.invoicebuilder.receivables.ReceivablesResponse.Age;
import com.invoicebuilder.receivables.ReceivablesResponse.ReceivableRow;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

import static com.invoicebuilder.receivables.ReceivablesResponse.decimal;

/** Both the dashboard and the queue age the same live debt, even before the daily sweep. */
@Repository
public class ReceivablesQuery {
    private static final String OPEN = """
            with open_debt as (
                select i.id, i.invoice_number, i.currency, i.due_date, i.total, c.name as customer_name,
                       coalesce(i.amount_paid, 0) as paid, i.credited_amount,
                       i.total - coalesce(i.amount_paid, 0) - i.credited_amount as due,
                       greatest(cast(:today as date) - i.due_date, 0) as days_late
                from invoice i
                left join customer c on c.id = i.customer_id and c.tenant_id = i.tenant_id
                where i.tenant_id = :tenant and i.doc_type = 'INVOICE'
                  and i.status in ('SENT','VIEWED','OVERDUE')
                  and (cast(:customer as uuid) is null or c.id = :customer)
            ), aged as (
                select *, case when days_late = 0 then 'CURRENT'
                               when days_late <= 30 then 'D1_30'
                               when days_late <= 60 then 'D31_60'
                               when days_late <= 90 then 'D61_90'
                               else 'D91_PLUS' end as age
                from open_debt where due > 0
            )
            """;

    private final NamedParameterJdbcTemplate jdbc;

    public ReceivablesQuery(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record AgeTotal(long count, BigDecimal amount) {}

    public record CurrencyDebt(Map<Age, AgeTotal> buckets) {
        public BigDecimal open() {
            return buckets.values().stream().map(AgeTotal::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        }

        public BigDecimal pastDue() {
            return open().subtract(buckets.containsKey(Age.CURRENT) ? buckets.get(Age.CURRENT).amount() : BigDecimal.ZERO);
        }
    }

    public Map<String, CurrencyDebt> summary(UUID tenantId, LocalDate today, UUID customerId) {
        Map<String, CurrencyDebt> totals = new TreeMap<>();
        jdbc.query(OPEN + """
                select currency, age, count(*) as entries, sum(due) as amount
                from aged group by currency, age
                """, parameters(tenantId, today, customerId), rs -> {
            var currency = totals.computeIfAbsent(rs.getString("currency"),
                    ignored -> new CurrencyDebt(new EnumMap<>(Age.class)));
            currency.buckets().put(Age.valueOf(rs.getString("age")),
                    new AgeTotal(rs.getLong("entries"), rs.getBigDecimal("amount")));
        });
        return totals;
    }

    List<ReceivableRow> page(UUID tenantId, LocalDate today, ReceivablesFilter filter, String currency, List<String> ages) {
        var params = parameters(tenantId, today, filter.customerId()).addValue("currency", currency)
                .addValue("ages", ages).addValue("limit", filter.size()).addValue("offset", filter.page() * filter.size());
        String direction = filter.sort() == ReceivablesFilter.Sort.OLDEST ? "asc" : "desc";
        return jdbc.query(OPEN + """
                select * from aged where currency = :currency and age in (:ages)
                order by due_date %s, id asc limit :limit offset :offset
                """.formatted(direction), params,
                (rs, index) -> new ReceivableRow(rs.getObject("id", UUID.class), rs.getString("invoice_number"),
                        rs.getString("customer_name") == null ? "—" : rs.getString("customer_name"),
                        rs.getObject("due_date", LocalDate.class), rs.getInt("days_late"),
                        Age.valueOf(rs.getString("age")), rs.getString("currency"), decimal(rs.getBigDecimal("total")),
                        decimal(rs.getBigDecimal("paid")), decimal(rs.getBigDecimal("credited_amount")),
                        decimal(rs.getBigDecimal("due"))));
    }

    private static MapSqlParameterSource parameters(UUID tenantId, LocalDate today, UUID customerId) {
        return new MapSqlParameterSource("tenant", tenantId).addValue("today", today).addValue("customer", customerId);
    }
}

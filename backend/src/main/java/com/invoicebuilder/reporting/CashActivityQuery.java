package com.invoicebuilder.reporting;

import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.payment.PaymentMethod;
import com.invoicebuilder.reporting.dto.CashActivityResponse.CashEvent;
import com.invoicebuilder.reporting.dto.CashActivityResponse.Kind;
import org.postgresql.PGStatement;
import org.springframework.jdbc.core.RowMapperResultSetExtractor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

@Repository
public class CashActivityQuery {
    private static final int MAX_EVENTS = 10_000;
    private static final Pattern CURRENCY = Pattern.compile("[A-Z]{3}");

    // Bound the event set before enrichment. After a large import the planner can
    // underestimate the tenant's size and repeatedly scan all its invoices.
    // Keep equality lookups on payment and invoice IDs. IS NOT DISTINCT FROM
    // checks the other NOT NULL keys without making a whole tenant or all
    // partials of one invoice the index lookup for each event.
    // Keep broken associations visible so the mapper can reject the entire read.
    private static final String EVENTS = """
            with activity as materialized (
                select p.tenant_id, p.id as event_id, p.id as payment_id, p.invoice_id,
                       'RECEIPT' as kind, p.paid_on as occurred_on, p.amount
                  from payment p
                 where p.tenant_id = :tenant and p.paid_on between :from and :to
                union all
                select r.tenant_id, r.id, r.payment_id, r.invoice_id, 'REVERSAL',
                       cast(r.created_at at time zone 'UTC' as date), r.amount
                  from payment_reversal r
                 where r.tenant_id = :tenant and r.created_at >= :start and r.created_at < :end
                 order by occurred_on, kind, event_id
                 limit :limit
            )
            select a.event_id, a.payment_id, i.id as invoice_id, i.invoice_number,
                   a.kind, p.method, a.occurred_on, a.amount, i.currency,
                   a.kind = 'REVERSAL' or exists (
                       select 1 from payment_reversal r
                        where r.tenant_id = a.tenant_id and r.payment_id = a.payment_id
                          and r.invoice_id is not distinct from a.invoice_id) as has_reversal,
                   a.kind = 'RECEIPT' and exists (
                       select 1 from payment_reversal r
                        where r.tenant_id = a.tenant_id and r.payment_id = a.payment_id
                          and r.invoice_id <> a.invoice_id) as mismatched
              from activity a
              left join payment p on p.id = a.payment_id
                                 and p.tenant_id is not distinct from a.tenant_id
                                 and p.invoice_id is not distinct from a.invoice_id
              left join invoice i on i.id = a.invoice_id
                                 and i.tenant_id is not distinct from a.tenant_id
                                 and i.doc_type = 'INVOICE'
             order by a.occurred_on, a.kind, a.event_id
            """;

    private final NamedParameterJdbcTemplate jdbc;

    public CashActivityQuery(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    List<CashEvent> events(UUID tenant, LocalDate from, LocalDate to) {
        var params = new MapSqlParameterSource("tenant", tenant)
                .addValue("from", from).addValue("to", to)
                .addValue("start", from.atStartOfDay().atOffset(ZoneOffset.UTC))
                .addValue("end", to.plusDays(1).atStartOfDay().atOffset(ZoneOffset.UTC))
                .addValue("limit", MAX_EVENTS + 1);
        // An invalid row still counts towards the limit. Decide whether the range fits
        // before reporting a data error, so an oversized prefix is never authoritative.
        var rows = jdbc.execute(EVENTS, params, statement -> {
            // A plan cached for a small tenant can rescan whole tables for every
            // event after an import. Replan only this statement, keeping all binds.
            statement.unwrap(PGStatement.class).setPrepareThreshold(0);
            try (var results = statement.executeQuery()) {
                return new RowMapperResultSetExtractor<>(CashActivityQuery::event).extractData(results);
            }
        });
        if (rows.size() > MAX_EVENTS) {
            throw new AppException(ErrorCode.ACTIVITY_RANGE_TOO_LARGE, "Too many events. Select a shorter period");
        }
        return rows.stream().map(row -> row.orElseThrow(CashActivityQuery::inconsistent)).toList();
    }

    private static Optional<CashEvent> event(ResultSet rs, int index) throws SQLException {
        String currency = rs.getString("currency");
        String number = rs.getString("invoice_number");
        String method = rs.getString("method");
        if (currency == null || !CURRENCY.matcher(currency).matches() || number == null || number.isBlank()
                || method == null || rs.getBoolean("mismatched")) {
            return Optional.empty();
        }
        try {
            BigDecimal amount = new BigDecimal(rs.getString("amount"));
            if (amount.signum() <= 0) {
                return Optional.empty();
            }
            return Optional.of(new CashEvent(rs.getObject("event_id", UUID.class), rs.getObject("payment_id", UUID.class),
                    rs.getObject("invoice_id", UUID.class), number, Kind.valueOf(rs.getString("kind")),
                    PaymentMethod.valueOf(method), rs.getObject("occurred_on", LocalDate.class),
                    amount.setScale(2).toPlainString(), rs.getBoolean("has_reversal"), currency));
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
    }

    private static AppException inconsistent() {
        return new AppException(ErrorCode.ACTIVITY_DATA_INCONSISTENT, "Cash activity could not be reconciled");
    }
}

package com.invoicebuilder.reporting;

import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.reporting.dto.CashActivityResponse;
import com.invoicebuilder.reporting.dto.CashActivityResponse.CashEvent;
import com.invoicebuilder.reporting.dto.CashActivityResponse.CashTotals;
import com.invoicebuilder.reporting.dto.CashActivityResponse.Kind;
import com.invoicebuilder.tenant.TenantContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.TreeMap;

@Service
public class CashActivityService {
    private final CashActivityQuery query;
    private final Clock clock;

    public CashActivityService(CashActivityQuery query, Clock clock) {
        this.query = query;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public CashActivityResponse read(LocalDate from, LocalDate to) {
        var tenant = TenantContext.require();
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) >= 31) {
            throw new AppException(ErrorCode.VALIDATION_FAILED, "Select a period of 1 to 31 days");
        }
        var readAt = clock.instant();
        var events = query.events(tenant, from, to);

        // Derive every sum from the same statement snapshot, including reversal-only currencies.
        var sums = new TreeMap<String, Sums>();
        for (var event : events) {
            sums.computeIfAbsent(event.currency(), ignored -> new Sums()).add(event);
        }
        var totals = sums.entrySet().stream().map(entry -> entry.getValue().totals(entry.getKey())).toList();
        return new CashActivityResponse(from, to, readAt, events, totals);
    }

    private static final class Sums {
        private BigDecimal received = BigDecimal.ZERO.setScale(2);
        private BigDecimal reversed = BigDecimal.ZERO.setScale(2);

        void add(CashEvent event) {
            var amount = new BigDecimal(event.amount());
            if (event.kind() == Kind.RECEIPT) {
                received = received.add(amount);
            } else {
                reversed = reversed.add(amount);
            }
        }

        CashTotals totals(String currency) {
            return new CashTotals(currency, received.toPlainString(), reversed.toPlainString(),
                    received.subtract(reversed).toPlainString());
        }
    }
}

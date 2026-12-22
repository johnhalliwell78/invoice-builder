package com.invoicebuilder.reporting.dto;

import com.invoicebuilder.payment.PaymentMethod;
import jakarta.validation.constraints.NotNull;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** One bounded snapshot. All amounts are exact two-place decimal strings. */
public record CashActivityResponse(
        @NotNull LocalDate from,
        @NotNull LocalDate to,
        @NotNull Instant readAt,
        @NotNull List<CashEvent> events,
        @NotNull List<CashTotals> totals
) {
    public enum Kind { RECEIPT, REVERSAL }

    public record CashEvent(
            @NotNull UUID eventId, @NotNull UUID paymentId,
            @NotNull UUID invoiceId, @NotNull String invoiceNumber,
            @NotNull Kind kind, @NotNull PaymentMethod method,
            @NotNull LocalDate occurredOn, @NotNull String amount,
            @NotNull boolean hasReversal, @NotNull String currency
    ) {}

    public record CashTotals(
            @NotNull String currency, @NotNull String received,
            @NotNull String reversed, @NotNull String net
    ) {}
}

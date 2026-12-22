package com.invoicebuilder.receivables;

import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record ReceivablesResponse(
        @NotNull LocalDate businessDate,
        @NotNull String currency,
        @NotNull List<ReceivableSummary> summaries,
        @NotNull List<AgeBucket> buckets,
        @NotNull int page,
        @NotNull int size,
        @NotNull long totalElements,
        @NotNull List<ReceivableRow> rows
) {
    public enum Age { CURRENT, D1_30, D31_60, D61_90, D91_PLUS }

    public record ReceivableSummary(@NotNull String currency, @NotNull String open, @NotNull String pastDue) {}

    public record AgeBucket(@NotNull Age key, @NotNull long count, @NotNull String amount) {}

    public record ReceivableRow(
            @NotNull UUID id, @NotNull String number, @NotNull String customerName,
            @NotNull LocalDate dueDate, @NotNull int daysPastDue, @NotNull Age bucket,
            @NotNull String currency, @NotNull String total, @NotNull String amountPaid,
            @NotNull String creditedAmount, @NotNull String amountDue
    ) {}

    static String decimal(BigDecimal value) {
        return value.setScale(2).toPlainString();
    }
}

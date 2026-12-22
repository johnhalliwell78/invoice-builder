package com.invoicebuilder.receivables;

import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;

import java.util.UUID;

public record ReceivablesFilter(
        @Pattern(regexp = "[A-Za-z]{3}") String currency,
        UUID customerId,
        Bucket bucket,
        @Min(0) @Max(10000) Integer page,
        Integer size,
        Sort sort
) {
    public enum Sort { OLDEST, NEWEST }
    public enum Bucket {
        ALL, PAST_DUE, CURRENT, D1_30, D31_60, D61_90, D91_PLUS;

        boolean includes(ReceivablesResponse.Age age) {
            return switch (this) {
                case ALL -> true;
                case PAST_DUE -> age != ReceivablesResponse.Age.CURRENT;
                default -> name().equals(age.name());
            };
        }
    }

    public ReceivablesFilter {
        if (page == null) page = 0;
        if (size == null) size = 25;
        if (sort == null) sort = Sort.OLDEST;
        if (bucket == null) bucket = Bucket.ALL;
    }

    void validatePageSize() {
        if (size != 25 && size != 50) {
            throw new AppException(ErrorCode.VALIDATION_FAILED, "Page size must be 25 or 50");
        }
    }
}

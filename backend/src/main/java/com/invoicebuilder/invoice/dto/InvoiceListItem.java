package com.invoicebuilder.invoice.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

/**
 * Slim invoice projection for list views — no line items, no notes/terms.
 */
public record InvoiceListItem(
        UUID id,
        UUID customerId,
        String customerName,
        String invoiceNumber,
        DocType docType,
        InvoiceStatus status,
        String currency,
        BigDecimal total,
        BigDecimal amountPaid,
        @JsonFormat(shape = JsonFormat.Shape.STRING) @Schema(type = "string", requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal creditedAmount,
        @JsonFormat(shape = JsonFormat.Shape.STRING) @Schema(type = "string", requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal amountDue,
        @JsonFormat(shape = JsonFormat.Shape.STRING) @Schema(type = "string", requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal overpayment,
        LocalDate issueDate,
        LocalDate dueDate
) {

    public static InvoiceListItem from(Invoice i, String customerName) {
        return new InvoiceListItem(
                i.getId(),
                i.getCustomerId(),
                customerName,
                i.getInvoiceNumber(),
                i.getDocType(),
                i.getStatus(),
                i.getCurrency(),
                i.getTotal(),
                i.getAmountPaid(),
                i.getCreditedAmount(),
                i.getAmountDue(),
                i.getOverpayment(),
                i.getIssueDate(),
                i.getDueDate()
        );
    }
}

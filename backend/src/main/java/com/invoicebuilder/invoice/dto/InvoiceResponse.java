package com.invoicebuilder.invoice.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

public record InvoiceResponse(
        UUID id,
        @Schema(type = "string", requiredMode = Schema.RequiredMode.REQUIRED) String draftRevision,
        UUID customerId,
        String invoiceNumber,
        DocType docType,
        InvoiceStatus status,
        UUID convertedInvoiceId,
        UUID creditedInvoiceId,
        String currency,
        BigDecimal subtotal,
        BigDecimal taxTotal,
        BigDecimal discountAmount,
        BigDecimal total,
        BigDecimal amountPaid,
        @JsonFormat(shape = JsonFormat.Shape.STRING) @Schema(type = "string", requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal creditedAmount,
        @JsonFormat(shape = JsonFormat.Shape.STRING) @Schema(type = "string", requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal amountDue,
        @JsonFormat(shape = JsonFormat.Shape.STRING) @Schema(type = "string", requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal overpayment,
        LocalDate issueDate,
        LocalDate dueDate,
        String notes,
        String terms,
        String template,
        String publicToken,
        OffsetDateTime sentAt,
        OffsetDateTime viewedAt,
        OffsetDateTime paidAt,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt,
        List<LineItemResponse> lineItems
) {

    public static InvoiceResponse from(Invoice i) {
        return new InvoiceResponse(
                i.getId(),
                Long.toString(i.getDraftRevision()),
                i.getCustomerId(),
                i.getInvoiceNumber(),
                i.getDocType(),
                i.getStatus(),
                i.getConvertedInvoiceId(),
                i.getCreditedInvoiceId(),
                i.getCurrency(),
                i.getSubtotal(),
                i.getTaxTotal(),
                i.getDiscountAmount(),
                i.getTotal(),
                i.getAmountPaid(),
                i.getCreditedAmount(),
                i.getAmountDue(),
                i.getOverpayment(),
                i.getIssueDate(),
                i.getDueDate(),
                i.getNotes(),
                i.getTerms(),
                i.getTemplate(),
                i.getPublicToken(),
                i.getSentAt(),
                i.getViewedAt(),
                i.getPaidAt(),
                i.getCreatedAt(),
                i.getUpdatedAt(),
                i.getLineItems().stream().map(LineItemResponse::from).toList()
        );
    }
}

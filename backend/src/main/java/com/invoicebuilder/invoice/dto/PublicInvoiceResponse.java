package com.invoicebuilder.invoice.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.invoicebuilder.common.Address;
import com.invoicebuilder.customer.Customer;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.tenant.Tenant;
import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/**
 * Customer-facing read-only view of an invoice. Excludes any tenant id /
 * user id surfaces; only renders what an external recipient should see.
 */
public record PublicInvoiceResponse(
        Issuer issuer,
        Recipient recipient,
        String invoiceNumber,
        DocType docType,
        InvoiceStatus status,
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
        List<LineItemResponse> lineItems,
        /** Whether the recipient can pay this document online right now. */
        boolean paymentEnabled
) {

    public record Issuer(String name, Address address, String taxId) {
    }

    public record Recipient(String name, Address address) {
    }

    public static PublicInvoiceResponse of(Invoice invoice, Tenant tenant, Customer customer) {
        return of(invoice, tenant, customer, false);
    }

    public static PublicInvoiceResponse of(Invoice invoice, Tenant tenant, Customer customer,
                                           boolean paymentEnabled) {
        return new PublicInvoiceResponse(
                new Issuer(tenant.getName(), tenant.getAddress(), tenant.getTaxId()),
                new Recipient(customer.getName(), customer.getAddress()),
                invoice.getInvoiceNumber(),
                invoice.getDocType(),
                invoice.getStatus(),
                invoice.getCurrency(),
                invoice.getSubtotal(),
                invoice.getTaxTotal(),
                invoice.getDiscountAmount(),
                invoice.getTotal(),
                invoice.getAmountPaid(),
                invoice.getCreditedAmount(),
                invoice.getAmountDue(),
                invoice.getOverpayment(),
                invoice.getIssueDate(),
                invoice.getDueDate(),
                invoice.getNotes(),
                invoice.getTerms(),
                invoice.getLineItems().stream().map(LineItemResponse::from).toList(),
                paymentEnabled
        );
    }
}

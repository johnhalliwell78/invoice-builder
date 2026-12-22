package com.invoicebuilder.invoice;

import com.invoicebuilder.common.dto.ApiResponse;
import com.invoicebuilder.invoice.dto.LineItemRequest;
import com.invoicebuilder.tenant.TenantContext;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.List;

@RestController
@Tag(name = "Invoices")
public class InvoicePreviewController {
    private final InvoiceCalculator calculator;

    public InvoicePreviewController(InvoiceCalculator calculator) {
        this.calculator = calculator;
    }

    public record PreviewRequest(
            @NotEmpty List<@NotNull @Valid LineItemRequest> lineItems,
            @DecimalMin("0.00") @Digits(integer = 13, fraction = 2) BigDecimal discountAmount
    ) {}

    public record PreviewTotals(@NotNull String subtotal, @NotNull String taxTotal,
                                @NotNull String discountAmount, @NotNull String total) {}

    @PostMapping("/api/v1/invoices/preview-totals")
    public ApiResponse<PreviewTotals> preview(@RequestBody @Valid PreviewRequest request) {
        TenantContext.require();
        // A transient draft never consumes a number or touches persistence.
        Invoice draft = new Invoice();
        InvoiceService.applyLineItems(draft, request.lineItems());
        InvoiceCalculator.Totals totals = calculator.recompute(draft, request.discountAmount());
        return ApiResponse.of(new PreviewTotals(totals.subtotal().toPlainString(),
                totals.taxTotal().toPlainString(), totals.discountAmount().toPlainString(),
                totals.total().toPlainString()));
    }
}

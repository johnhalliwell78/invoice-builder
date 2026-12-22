package com.invoicebuilder.reporting;

import com.invoicebuilder.common.dto.ApiResponse;
import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.reporting.dto.CashActivityResponse;
import com.invoicebuilder.reporting.dto.TaxSummaryRow;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "Reports & exports")
public class ReportController {

    private final ReportService reportService;
    private final ExportService exportService;
    private final CashActivityService cashActivityService;

    public ReportController(ReportService reportService, ExportService exportService,
                            CashActivityService cashActivityService) {
        this.reportService = reportService;
        this.exportService = exportService;
        this.cashActivityService = cashActivityService;
    }

    @GetMapping("/reports/cash-activity")
    @Operation(summary = "Receipts and reversals by booking date, up to 31 days inclusive", parameters = {
            @Parameter(name = "from", in = ParameterIn.QUERY, required = true, schema = @Schema(type = "string", format = "date")),
            @Parameter(name = "to", in = ParameterIn.QUERY, required = true, schema = @Schema(type = "string", format = "date"))
    })
    public ResponseEntity<ApiResponse<CashActivityResponse>> cashActivity(HttpServletRequest request) {
        var report = cashActivityService.read(singleDate(request, "from"), singleDate(request, "to"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.of(report));
    }

    // Check raw values before Spring can coerce duplicate or blank parameters.
    private static LocalDate singleDate(HttpServletRequest request, String name) {
        String[] values = request.getParameterValues(name);
        if (values != null && values.length == 1 && values[0].length() == 10) {
            try {
                LocalDate date = LocalDate.parse(values[0]);
                if (date.getYear() > 0) {
                    return date;
                }
            } catch (DateTimeParseException ignored) {
                // Report invalid dates and missing parameters through the same validation path.
            }
        }
        throw new AppException(ErrorCode.VALIDATION_FAILED, "Expected one ISO calendar date for " + name);
    }

    @GetMapping("/reports/tax-summary")
    @Operation(summary = "Net, tax, and gross per tax rate for a period")
    public ApiResponse<List<TaxSummaryRow>> taxSummary(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ApiResponse.of(reportService.taxSummary(from, to));
    }

    @GetMapping(value = "/exports/invoices.csv", produces = "text/csv")
    @Operation(summary = "Export invoices as CSV")
    public ResponseEntity<StreamingResponseBody> exportInvoices(
            @RequestParam(required = false, defaultValue = "INVOICE") DocType docType,
            @RequestParam(required = false) InvoiceStatus status,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        // The tenant lives in a ThreadLocal, and the body streams after this
        // method returns — capture it now rather than reading it on the
        // writer thread, where it would be gone.
        java.util.UUID tenantId = com.invoicebuilder.tenant.TenantContext.require();
        StreamingResponseBody body = stream -> withTenant(tenantId, () -> {
            Writer out = new OutputStreamWriter(stream, StandardCharsets.UTF_8);
            exportService.writeInvoices(out, docType, status, from, to);
        });
        return csvResponse(body, "invoices.csv");
    }

    @GetMapping(value = "/exports/payments.csv", produces = "text/csv")
    @Operation(summary = "Export payments and reversals as CSV")
    public ResponseEntity<StreamingResponseBody> exportPayments(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        java.util.UUID tenantId = com.invoicebuilder.tenant.TenantContext.require();
        StreamingResponseBody body = stream -> withTenant(tenantId, () -> {
            Writer out = new OutputStreamWriter(stream, StandardCharsets.UTF_8);
            exportService.writePayments(out, from, to);
        });
        return csvResponse(body, "payments.csv");
    }

    private static void withTenant(java.util.UUID tenantId, Runnable work) {
        com.invoicebuilder.tenant.TenantContext.set(tenantId);
        try {
            work.run();
        } finally {
            com.invoicebuilder.tenant.TenantContext.clear();
        }
    }

    private static ResponseEntity<StreamingResponseBody> csvResponse(StreamingResponseBody body,
                                                                     String filename) {
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(filename).build().toString())
                .body(body);
    }
}

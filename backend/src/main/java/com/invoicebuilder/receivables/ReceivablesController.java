package com.invoicebuilder.receivables;

import com.invoicebuilder.common.dto.ApiResponse;
import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springdoc.core.annotations.ParameterObject;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
public class ReceivablesController {
    private final ReceivablesService service;

    public ReceivablesController(ReceivablesService service) {
        this.service = service;
    }

    @GetMapping("/api/v1/receivables")
    public ApiResponse<ReceivablesResponse> list(
            @Valid @ParameterObject @ModelAttribute ReceivablesFilter filter, HttpServletRequest request) {
        // Spring can turn blank parameters into defaults and pad short UUID groups.
        // A supplied customer filter must never silently widen the query.
        for (String key : List.of("customerId", "bucket", "sort", "page", "size", "currency")) {
            String[] values = request.getParameterValues(key);
            if (values != null && (values.length != 1 || values[0].isBlank())) {
                throw new AppException(ErrorCode.VALIDATION_FAILED, "Expected one value for " + key);
            }
        }
        String customer = request.getParameter("customerId");
        if (customer != null && !customer.equalsIgnoreCase(String.valueOf(filter.customerId()))) {
            throw new AppException(ErrorCode.VALIDATION_FAILED, "Invalid customer ID");
        }
        return ApiResponse.of(service.list(filter));
    }
}

package com.invoicebuilder.invoice;

import com.invoicebuilder.common.dto.ApiResponse;
import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.customer.Customer;
import com.invoicebuilder.customer.CustomerRepository;
import com.invoicebuilder.invoice.dto.PublicInvoiceResponse;
import com.invoicebuilder.notification.NotificationEvent;
import com.invoicebuilder.notification.NotificationType;
import com.invoicebuilder.stripe.StripeCheckoutService;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantRepository;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Controller;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseBody;

import java.time.Clock;
import java.time.OffsetDateTime;

/**
 * Anonymous endpoint for invoice recipients who land on the link in the
 * sent email. Looks the invoice up by its opaque {@code publicToken} and,
 * on first view from a SENT invoice, transitions it to VIEWED so the
 * issuer's dashboard updates.
 */
@Controller
@RequestMapping("/api/v1/public/invoices")
@Tag(name = "Public invoice view", description = "Anonymous, token-scoped read access for recipients")
public class PublicInvoiceController {

    private final InvoiceRepository invoiceRepository;
    private final TenantRepository tenantRepository;
    private final CustomerRepository customerRepository;
    private final ApplicationEventPublisher eventPublisher;
    private final StripeCheckoutService checkoutService;
    private final Clock clock;

    public PublicInvoiceController(InvoiceRepository invoiceRepository,
                                   TenantRepository tenantRepository,
                                   CustomerRepository customerRepository,
                                   ApplicationEventPublisher eventPublisher,
                                   StripeCheckoutService checkoutService,
                                   Clock clock) {
        this.checkoutService = checkoutService;
        this.invoiceRepository = invoiceRepository;
        this.tenantRepository = tenantRepository;
        this.customerRepository = customerRepository;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
    }

    @GetMapping("/{token}")
    @Operation(summary = "View an invoice by its public token (anonymous)")
    @ResponseBody
    @Transactional
    public ApiResponse<PublicInvoiceResponse> view(@PathVariable String token) {
        // First view is a write. Serialize it with credits and payments, even on a stale link.
        Invoice invoice = invoiceRepository.findByPublicTokenForUpdate(token)
                .orElseThrow(() -> new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found"));

        // First view of a SENT invoice → mark VIEWED and notify the issuer.
        if (invoice.getStatus().canTransitionTo(invoice.getDocType(), InvoiceStatus.VIEWED)) {
            invoice.setStatus(InvoiceStatus.VIEWED);
            invoice.setViewedAt(OffsetDateTime.now(clock));
            eventPublisher.publishEvent(new NotificationEvent(invoice.getTenantId(), invoice.getCreatedBy(),
                    NotificationType.INVOICE_VIEWED, "Invoice", invoice.getId(), invoice.getInvoiceNumber()));
        }

        Tenant tenant = tenantRepository.findById(invoice.getTenantId())
                .orElseThrow(() -> new AppException(ErrorCode.TENANT_NOT_FOUND, "Tenant not found"));
        Customer customer = customerRepository.findByIdAndTenantId(invoice.getCustomerId(), invoice.getTenantId())
                .orElseThrow(() -> new AppException(ErrorCode.CUSTOMER_NOT_FOUND, "Customer not found"));

        return ApiResponse.of(PublicInvoiceResponse.of(invoice, tenant, customer,
                checkoutService.payableNow(invoice)));
    }
}

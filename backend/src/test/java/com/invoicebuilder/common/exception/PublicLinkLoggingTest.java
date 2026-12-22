package com.invoicebuilder.common.exception;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.assertj.core.api.Assertions.assertThat;

@ExtendWith(OutputCaptureExtension.class)
class PublicLinkLoggingTest {
    @Test
    void publicErrorsNeverLogTheRecipientLinkOrExceptionPayload(CapturedOutput output) {
        var request = new MockHttpServletRequest("GET", "/api/v1/public/invoices/private-test-link");
        var handler = new GlobalExceptionHandler();
        handler.handleAppException(new AppException(ErrorCode.INVALID_TOKEN, "private-test-link"), request);
        handler.handleUnexpected(new RuntimeException("mailbox@example.test"), request);
        assertThat(output.getAll()).contains("RuntimeException")
                .doesNotContain("private-test-link", "mailbox@example.test");
    }
}

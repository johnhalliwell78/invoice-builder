package com.invoicebuilder.invoice;

import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.MessageSource;

import java.util.regex.Pattern;

/** A draft version identifies content the operator actually saw before starting a write. */
public final class DraftRevision {
    public static final String HEADER = "X-Draft-Revision";
    static final String FORMAT = "^(0|[1-9][0-9]{0,18})$";
    private static final Pattern CANONICAL = Pattern.compile(FORMAT);

    private DraftRevision() {}

    static long from(HttpServletRequest request, MessageSource messages) {
        var values = request.getHeaders(HEADER);
        if (values.hasMoreElements()) {
            String raw = values.nextElement();
            if (!values.hasMoreElements() && CANONICAL.matcher(raw).matches()) {
                try {
                    return Long.parseLong(raw);
                } catch (NumberFormatException ignored) {
                    // A canonical 19-digit value may still exceed BIGINT.
                }
            }
        }
        // Older browser tabs display this detail directly and cannot interpret the error code.
        throw new AppException(ErrorCode.INVALID_DRAFT_REVISION, messages.getMessage(
                "draft.invalidRevision", new Object[]{HEADER}, request.getLocale()));
    }

    static void require(Invoice locked, long expected) {
        if (locked.getDraftRevision() != expected) {
            throw new AppException(ErrorCode.DRAFT_REVISION_CONFLICT, "Review the latest draft before continuing");
        }
    }
}

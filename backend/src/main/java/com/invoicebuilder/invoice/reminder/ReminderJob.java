package com.invoicebuilder.invoice.reminder;

import java.time.LocalDate;
import java.util.UUID;

/** A single claim. No recipient, public token or message is persisted with it. */
public record ReminderJob(UUID id, UUID tenantId, UUID invoiceId, LocalDate dueDate,
                          UUID leaseToken, int attemptCount) {
}

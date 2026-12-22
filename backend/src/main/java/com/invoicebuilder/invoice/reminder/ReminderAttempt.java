package com.invoicebuilder.invoice.reminder;

import java.time.Duration;

/** Bounded result of a single automatic dispatch, with no document or recipient fields. */
public record ReminderAttempt(String outcome, Duration duration) {
}

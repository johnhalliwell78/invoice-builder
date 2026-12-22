package com.invoicebuilder.invoice.reminder;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.reminders")
public record ReminderSettings(Mode mode, boolean workerEnabled) {
    public ReminderSettings {
        if (mode == null) {
            throw new IllegalArgumentException("app.reminders.mode must be legacy, off or outbox");
        }
    }

    public enum Mode { LEGACY, OFF, OUTBOX }
}

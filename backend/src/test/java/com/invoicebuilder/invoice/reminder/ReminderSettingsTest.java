package com.invoicebuilder.invoice.reminder;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.BindException;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ReminderSettingsTest {
    @Test
    void anEmptyModeCannotStartAPartiallyEnabledOutbox() {
        assertThatThrownBy(() -> bind("")).isInstanceOf(BindException.class);
        assertThat(bind("off").mode()).isEqualTo(ReminderSettings.Mode.OFF);
        assertThat(bind("legacy").mode()).isEqualTo(ReminderSettings.Mode.LEGACY);
        assertThat(bind("outbox").mode()).isEqualTo(ReminderSettings.Mode.OUTBOX);
    }

    private ReminderSettings bind(String mode) {
        var source = new MapConfigurationPropertySource(Map.of(
                "app.reminders.mode", mode, "app.reminders.worker-enabled", "false"));
        return new Binder(source).bind("app.reminders", ReminderSettings.class).get();
    }
}

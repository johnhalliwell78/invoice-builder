package com.invoicebuilder.it;

import org.springframework.context.annotation.Primary;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;

/** A clock per Spring test context. Scheduler threads may read while a lease test advances time. */
@Primary
class ReminderTestClock extends Clock {
    static final Instant START = Instant.parse("2026-12-18T03:15:00Z");
    private final AtomicReference<Instant> time;
    private final ZoneId zone;

    ReminderTestClock() {
        this(new AtomicReference<>(START), ZoneOffset.UTC);
    }

    private ReminderTestClock(AtomicReference<Instant> time, ZoneId zone) {
        this.time = time;
        this.zone = zone;
    }

    void set(Instant instant) {
        time.set(instant);
    }

    @Override public Instant instant() {
        return time.get();
    }

    @Override public ZoneId getZone() {
        return zone;
    }

    @Override public Clock withZone(ZoneId zone) {
        return new ReminderTestClock(time, zone);
    }
}

package com.invoicebuilder.it;

import com.invoicebuilder.customer.Customer;
import com.invoicebuilder.customer.CustomerRepository;
import com.invoicebuilder.email.EmailService;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.invoice.reminder.OverdueTransition;
import com.invoicebuilder.invoice.reminder.ReminderDispatch;
import com.invoicebuilder.invoice.reminder.ReminderJob;
import com.invoicebuilder.invoice.reminder.ReminderJobs;
import com.invoicebuilder.invoice.reminder.ReminderWorker;
import com.invoicebuilder.payment.PaymentMethod;
import com.invoicebuilder.payment.PaymentService;
import com.invoicebuilder.payment.dto.PaymentRequest;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.dao.TransientDataAccessResourceException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailSendException;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

@Import(ReminderTestClock.class)
@TestPropertySource(properties = {"app.reminders.mode=outbox", "app.reminders.worker-enabled=true",
        "app.reminders.sweep-cron=-", "app.reminders.poll-delay=PT24H",
        "app.reminders.transport-timeout=PT3S", "app.public-base-url=https://invoices.example.test/"})
class ReminderWorkerIT extends IntegrationTestBase {
    private static final Instant START = ReminderTestClock.START;
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 18);

    @Autowired private ReminderTestClock clock;
    @MockitoBean private EmailService mail;
    @MockitoSpyBean private CustomerRepository customers;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private OverdueTransition transition;
    @Autowired private ReminderJobs jobs;
    @Autowired private ReminderWorker worker;
    @Autowired private ReminderDispatch dispatch;
    @Autowired private PaymentService payments;
    private Tenant tenant;
    private Customer customer;
    private UUID tenantId;

    @BeforeEach
    void fixture() {
        at(0);
        tenant = createTenant();
        tenantId = tenant.getId();
        customer = createCustomer(tenant, "Ada");
    }

    @AfterEach
    void removePendingWork() {
        jdbc.update("delete from reminder_job where tenant_id = ?", tenantId);
    }

    private Instant at(long seconds) {
        var time = START.plusSeconds(seconds);
        clock.set(time);
        return time;
    }

    private Invoice enqueue() {
        return enqueue(tenant, customer);
    }

    private Invoice enqueue(Tenant owner, Customer recipient) {
        var invoice = createDocument(owner, recipient, DocType.INVOICE, "25", InvoiceStatus.SENT);
        invoice.setIssueDate(TODAY.minusDays(10));
        invoice.setDueDate(TODAY.minusDays(1));
        invoice.setPublicToken(UUID.randomUUID().toString());
        invoice = invoiceRepository.save(invoice);
        assertThat(transition.mark(owner.getId(), invoice.getId(), TODAY)).isTrue();
        return invoice;
    }

    private String state(Invoice invoice) {
        return jdbc.queryForObject("select state from reminder_job where tenant_id = ? and invoice_id = ?",
                String.class, tenantId, invoice.getId());
    }

    private void pay(Invoice invoice) {
        TenantContext.set(tenantId);
        try {
            payments.record(invoice.getId(), new PaymentRequest(
                    new BigDecimal("25.00"), PaymentMethod.CASH, null, null));
        } finally {
            TenantContext.clear();
        }
    }

    private int history(Invoice invoice) {
        return jdbc.queryForObject("""
                select count(*) from invoice_reminder where tenant_id = ? and invoice_id = ?
                    and type = 'AUTO_OVERDUE'
                """, Integer.class, tenantId, invoice.getId());
    }

    @Test
    void parallelClaimsSkipLockedRowsAndNeverShareALease() throws Exception {
        var a = enqueue();
        var b = enqueue();
        assertThat(jobs.claim(createTenant().getId(), START)).isEmpty();
        var claimed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> tx.execute(status -> {
                var job = jobs.claim(tenantId, START).orElseThrow();
                claimed.countDown();
                try {
                    assertThat(release.await(15, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException e) {
                    throw new AssertionError(e);
                }
                return job;
            }));
            try {
                assertThat(claimed.await(10, TimeUnit.SECONDS)).isTrue();
                var second = pool.submit(() -> jobs.claim(tenantId, START)).get(5, TimeUnit.SECONDS).orElseThrow();
                assertThat(jobs.claim(tenantId, START)).isEmpty();
                release.countDown();
                var other = first.get(5, TimeUnit.SECONDS);
                assertThat(second.leaseToken()).isNotEqualTo(other.leaseToken());
                assertThat(java.util.List.of(second.invoiceId(), other.invoiceId()))
                        .containsExactlyInAnyOrder(a.getId(), b.getId());
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    void simultaneousWorkersCanOnlyHandOffASingleJobOnce() throws Exception {
        var invoice = enqueue();
        var together = new CyclicBarrier(2);
        try (var pool = Executors.newSingleThreadExecutor()) {
            var other = pool.submit(() -> {
                together.await(10, TimeUnit.SECONDS);
                worker.runOnce();
                return null;
            });
            together.await(10, TimeUnit.SECONDS);
            worker.runOnce();
            other.get(10, TimeUnit.SECONDS);
        }
        verify(mail).send(any());
        assertThat(state(invoice)).isEqualTo("ACCEPTED");
        assertThat(history(invoice)).isOne();
    }

    @Test
    void expiredClaimsLoseAuthorityAndThirdAbandonedClaimStopsRecovery() {
        var invoice = enqueue();
        var old = jobs.claim(tenantId, START).orElseThrow();
        assertThat(jobs.claim(tenantId, at(59))).isEmpty();
        var current = jobs.claim(tenantId, at(60)).orElseThrow();
        assertThat(current.leaseToken()).isNotEqualTo(old.leaseToken());
        assertThat(dispatch.prepare(old).message()).isNull();
        var crossed = new ReminderJob(current.id(), createTenant().getId(), invoice.getId(),
                current.dueDate(), current.leaseToken(), current.attemptCount());
        assertThat(dispatch.prepare(crossed).message()).isNull();
        assertThat(state(invoice)).isEqualTo("CLAIMED");
        assertThat(jobs.claim(tenantId, at(120)).orElseThrow().attemptCount()).isEqualTo(3);
        at(180);
        worker.runOnce();
        assertThat(state(invoice)).isEqualTo("FAILED");
        assertThat(jobs.claim(tenantId, at(86400))).isEmpty();
        verifyNoInteractions(mail);
    }

    @Test
    void staleSendingOwnerCannotAppendHistoryAndExpiredSendIsUnknown() {
        var invoice = enqueue();
        var job = jobs.claim(tenantId, START).orElseThrow();
        assertThat(dispatch.prepare(job).message()).isNotNull();
        assertThat(dispatch.prepare(job).message()).isNull();
        assertThat(state(invoice)).isEqualTo("SENDING");
        var stale = new ReminderJob(job.id(), tenantId, invoice.getId(), job.dueDate(), UUID.randomUUID(), 1);
        assertThat(dispatch.accept(stale, customer.getEmail())).isFalse();
        at(120);
        assertThat(dispatch.accept(job, customer.getEmail())).isFalse();
        worker.runOnce();
        assertThat(state(invoice)).isEqualTo("UNKNOWN");
        assertThat(jobs.claim(tenantId, at(86400))).isEmpty();
        assertThat(history(invoice)).isZero();
        verifyNoInteractions(mail);
    }

    @Test
    void concurrentCustomerDeletionCannotLeaveAnOldAddressInTheHandoff() throws Exception {
        var invoice = enqueue();
        var job = jobs.claim(tenantId, START).orElseThrow();
        try (var pool = Executors.newSingleThreadExecutor()) {
            var prepared = tx.execute(status -> {
                jdbc.update("update customer set deleted_at = now() where id = ? and tenant_id = ?",
                        customer.getId(), tenantId);
                var request = pool.submit(() -> dispatch.prepare(job));
                await().atMost(Duration.ofSeconds(8)).until(() -> request.isDone() || jdbc.queryForObject("""
                        select count(*) from pg_stat_activity where datname = current_database()
                          and wait_event_type = 'Lock' and query like '%customer%'
                        """, Integer.class) > 0);
                return request;
            });
            assertThat(prepared.get(5, TimeUnit.SECONDS).state()).isEqualTo("SUPPRESSED");
        }
        assertThat(state(invoice)).isEqualTo("SUPPRESSED");
        verifyNoInteractions(mail);
    }

    @Test
    void sendDeadlineIsCheckedAfterWaitingForTheJobLock() throws Exception {
        var invoice = enqueue();
        var job = jobs.claim(tenantId, START).orElseThrow();
        dispatch.prepare(job);
        try (var pool = Executors.newSingleThreadExecutor()) {
            var acceptance = tx.execute(status -> {
                jdbc.queryForObject("select id from reminder_job where id = ? and tenant_id = ? for update",
                        UUID.class, job.id(), tenantId);
                var request = pool.submit(() -> dispatch.accept(job, customer.getEmail()));
                await().atMost(Duration.ofSeconds(8)).until(() -> request.isDone() || jdbc.queryForObject("""
                        select count(*) from pg_stat_activity where datname = current_database()
                          and wait_event_type = 'Lock' and query like '%reminder_job%'
                        """, Integer.class) > 0);
                at(120);
                return request;
            });
            assertThat(acceptance.get(5, TimeUnit.SECONDS)).isFalse();
        }
        assertThat(history(invoice)).isZero();
        worker.runOnce();
        assertThat(state(invoice)).isEqualTo("UNKNOWN");
    }

    @Test
    void acceptanceAndHistoryRollbackTogetherIfHistoryCannotBeWritten() {
        var invoice = enqueue();
        var job = jobs.claim(tenantId, START).orElseThrow();
        dispatch.prepare(job);
        jdbc.execute("alter table invoice_reminder add constraint test_history_failure check (invoice_id <> '"
                + invoice.getId() + "')");
        try {
            assertThatThrownBy(() -> dispatch.accept(job, customer.getEmail())).isInstanceOf(RuntimeException.class);
            assertThat(state(invoice)).isEqualTo("SENDING");
            at(121);
            worker.runOnce();
            assertThat(state(invoice)).isEqualTo("UNKNOWN");
            assertThat(history(invoice)).isZero();
        } finally {
            jdbc.execute("alter table invoice_reminder drop constraint test_history_failure");
        }
    }

    @Test
    void paymentCommitsWhileTransportIsPausedOutsideATransaction() throws Exception {
        var invoice = enqueue();
        var sending = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            sending.countDown();
            assertThat(release.await(15, TimeUnit.SECONDS)).isTrue();
            return null;
        }).when(mail).send(any());
        try (var pool = Executors.newFixedThreadPool(2)) {
            var task = pool.submit(worker::runOnce);
            try {
                assertThat(sending.await(10, TimeUnit.SECONDS)).isTrue();
                assertThat(state(invoice)).isEqualTo("SENDING");
                pool.submit(() -> pay(invoice)).get(5, TimeUnit.SECONDS);
                assertThat(invoiceRepository.findByIdAndTenantId(invoice.getId(), tenantId)
                        .orElseThrow().getStatus()).isEqualTo(InvoiceStatus.PAID);
            } finally {
                release.countDown();
            }
            task.get(10, TimeUnit.SECONDS);
        }
        assertThat(state(invoice)).isEqualTo("ACCEPTED");
        assertThat(history(invoice)).isOne();
    }

    @ParameterizedTest
    @ValueSource(strings = {"paid", "cancelled", "deleted", "foreign", "email", "date", "token", "covered", "type"})
    void eligibilityIsRecheckedAfterTheClaim(String reason) {
        var invoice = enqueue();
        var job = jobs.claim(tenantId, START).orElseThrow();
        switch (reason) {
            case "paid" -> pay(invoice);
            case "deleted" -> softDelete(customer);
            case "email" -> {
                customer.setEmail(" ");
                customers.save(customer);
            }
            default -> {
                var current = invoiceRepository.findByIdAndTenantId(invoice.getId(), tenantId).orElseThrow();
                switch (reason) {
                    case "cancelled" -> current.setStatus(InvoiceStatus.CANCELLED);
                    case "covered" -> current.setCreditedAmount(current.getTotal());
                    case "date" -> current.setDueDate(TODAY.minusDays(2));
                    case "type" -> current.setDocType(DocType.ESTIMATE);
                    case "token" -> current.setPublicToken(null);
                    case "foreign" -> current.setCustomerId(createCustomer(createTenant(), "Other").getId());
                    default -> throw new AssertionError(reason);
                }
                invoiceRepository.save(current);
            }
        }
        assertThat(dispatch.prepare(job).message()).isNull();
        worker.runOnce();
        verifyNoInteractions(mail);
        assertThat(state(invoice)).isEqualTo("SUPPRESSED");
        assertThat(history(invoice)).isZero();
    }

    @Test
    void successfulDeliveryUsesTheLatestAddressAndRecordsItExactlyOnce() {
        var invoice = enqueue();
        customer.setEmail("now@example.test");
        customers.save(customer);
        worker.runOnce();
        worker.runOnce();
        var message = ArgumentCaptor.forClass(EmailService.EmailMessage.class);
        verify(mail).send(message.capture());
        assertThat(message.getValue().toEmail()).isEqualTo("now@example.test");
        assertThat(message.getValue().attachmentBytes()).isNull();
        assertThat(message.getValue().plainTextBody())
                .contains("https://invoices.example.test/i/" + invoice.getPublicToken())
                .doesNotContain("25.00");
        assertThat(jdbc.queryForList(
                "select recipient from invoice_reminder where tenant_id = ? and invoice_id = ?",
                String.class, tenantId, invoice.getId())).containsExactly("now@example.test");
    }

    @Test
    void rejectedTransportIsNeverRetriedAndOnlyStoresASafeReason() {
        var invoice = enqueue();
        doThrow(new MailSendException("provider details and recipient")).when(mail).send(any());
        worker.runOnce();
        at(86400);
        worker.runOnce();
        verify(mail).send(any());
        assertThat(state(invoice)).isEqualTo("UNKNOWN");
        assertThat(jdbc.queryForObject("select reason_code from reminder_job where tenant_id = ?",
                String.class, tenantId)).isEqualTo("TRANSPORT_ERROR");
        assertThat(history(invoice)).isZero();
    }

    @Test
    void preparationRetriesAfterOneThenFiveMinutesAndStopsAfterThreeAttempts() {
        var invoice = enqueue();
        doThrow(new TransientDataAccessResourceException("temporary failure"))
                .when(customers).findActiveForReminder(customer.getId(), tenantId);
        worker.runOnce();
        assertThat(state(invoice)).isEqualTo("PENDING");
        assertThat(jobs.dueTenants(at(59))).doesNotContain(tenantId);
        at(60);
        worker.runOnce();
        assertThat(state(invoice)).isEqualTo("PENDING");
        assertThat(jobs.dueTenants(at(359))).doesNotContain(tenantId);
        at(360);
        worker.runOnce();
        assertThat(state(invoice)).isEqualTo("FAILED");
        assertThat(jobs.dueTenants(at(86400))).doesNotContain(tenantId);
        verifyNoInteractions(mail);
    }

    @Test
    void stuckTransportCannotHoldTheNextTenantOrRecordLateAcceptance() throws Exception {
        enqueue();
        var other = createTenant();
        var release = new CountDownLatch(1);
        var stopped = new CountDownLatch(1);
        var interrupted = new CountDownLatch(1);
        var first = new AtomicBoolean(true);
        try (var pool = Executors.newSingleThreadExecutor()) {
            enqueue(other, createCustomer(other, "Neighbor"));
            var order = jobs.dueTenants(START);
            doAnswer(call -> {
                if (first.getAndSet(false)) {
                    // A provider may ignore cancellation and later report acceptance.
                    while (release.getCount() > 0) {
                        try {
                            release.await();
                        } catch (InterruptedException ex) {
                            interrupted.countDown();
                        }
                    }
                    stopped.countDown();
                }
                return null;
            }).when(mail).send(any());
            try {
                pool.submit(worker::runOnce).get(8, TimeUnit.SECONDS);
                assertThat(interrupted.await(1, TimeUnit.SECONDS)).isTrue();
                assertThat(jdbc.queryForObject("select state from reminder_job where tenant_id = ?",
                        String.class, order.getFirst())).isEqualTo("UNKNOWN");
                assertThat(jdbc.queryForObject("select state from reminder_job where tenant_id = ?",
                        String.class, order.getLast())).isEqualTo("ACCEPTED");
            } finally {
                release.countDown();
            }
            assertThat(stopped.await(5, TimeUnit.SECONDS)).isTrue();
            worker.runOnce();
            assertThat(jdbc.queryForObject("select count(*) from invoice_reminder where tenant_id = ?",
                    Integer.class, order.getFirst())).isZero();
            verify(mail, org.mockito.Mockito.times(2)).send(any());
        } finally {
            jdbc.update("delete from reminder_job where tenant_id = ?", other.getId());
        }
    }

    @Test
    void oneBrokenTenantDoesNotStopAnotherAndEachTickClaimsAtMostOnePerTenant() {
        var broken = enqueue();
        var other = createTenant();
        var recipient = createCustomer(other, "Neighbor");
        try {
            enqueue(other, recipient);
            enqueue(other, recipient);
            doThrow(new IllegalStateException("permanent configuration failure"))
                    .when(customers).findActiveForReminder(customer.getId(), tenantId);
            worker.runOnce();

            assertThat(state(broken)).isEqualTo("FAILED");
            assertThat(jdbc.queryForList("select state from reminder_job where tenant_id = ?",
                    String.class, other.getId())).containsExactlyInAnyOrder("PENDING", "ACCEPTED");
            var message = ArgumentCaptor.forClass(EmailService.EmailMessage.class);
            verify(mail).send(message.capture());
            assertThat(message.getValue().toEmail()).isEqualTo(recipient.getEmail());
        } finally {
            jdbc.update("delete from reminder_job where tenant_id = ?", other.getId());
        }
    }
}

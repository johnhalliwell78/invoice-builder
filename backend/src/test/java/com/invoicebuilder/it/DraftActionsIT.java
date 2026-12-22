package com.invoicebuilder.it;

import com.invoicebuilder.email.EmailService;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.payment.PaymentMethod;
import com.invoicebuilder.payment.PaymentService;
import com.invoicebuilder.payment.dto.PaymentRequest;
import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class DraftActionsIT extends DraftHttpBase {
    @Autowired TransactionTemplate transaction;
    @Autowired PaymentService payments;
    @MockitoBean EmailService mail;

    private UUID target(String action) {
        if (!action.equals("issue-credit-note")) return null;
        var source = createDocument(tenant, customerRepository.findByIdAndTenantId(customerId, tenant.getId())
                .orElseThrow(), DocType.INVOICE, "100", InvoiceStatus.SENT);
        TenantContext.set(tenant.getId());
        try {
            id = invoiceService.createCreditNote(source.getId()).getId();
            path = BASE + "/" + id;
        } finally {
            TenantContext.clear();
        }
        return source.getId();
    }

    private MockHttpServletRequestBuilder action(String name, String token) {
        return (name.equals("delete") ? delete(path) : post(path + "/" + name)).header("Authorization", token);
    }

    private int auditCount() {
        return jdbc.queryForObject("select count(*) from audit_log where tenant_id=? and entity_id=?",
                Integer.class, tenant.getId(), id);
    }

    private int actions(UUID document, String action) {
        return jdbc.queryForObject("""
                select count(*) from audit_log where tenant_id=? and entity_id=? and action=?
                """, Integer.class, tenant.getId(), document, action);
    }

    @ParameterizedTest
    @ValueSource(strings = {"send", "delete", "issue-credit-note"})
    void requiresARevisionWithoutRevealingAnotherTenantsDraft(String name) throws Exception {
        target(name);
        mvc.perform(action(name, bearer)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_DRAFT_REVISION"));
        mvc.perform(action(name, bearer).header(REVISION, "01")).andExpect(status().isBadRequest());
        mvc.perform(action(name, ownerToken(createTenant())).header(REVISION, "1"))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("INVOICE_NOT_FOUND"));
        assertThat(read().path("status").asText()).isEqualTo("DRAFT");
        verifyNoInteractions(mail);
    }

    @Test
    void emailPreviewHasTheVersionItComposedAndSkippingMailStillRequiresThatVersion() throws Exception {
        mvc.perform(get(path + "/email-preview").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.draftRevision").value("0"));
        mvc.perform(replace("Edited", "20", "0")).andExpect(status().isOk());
        mvc.perform(action("send", bearer).header(REVISION, "0")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"skipEmail\":true}"))
                .andExpect(status().isConflict());
        mvc.perform(action("send", bearer).header(REVISION, "1")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"skipEmail\":true}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.draftRevision").value("1"));
        verifyNoInteractions(mail);
    }

    private boolean anotherTransactionWaitsHere() {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists (
                  select from pg_stat_activity a where a.datname=current_database()
                    and pg_backend_pid() = any(pg_blocking_pids(a.pid)))
                """, Boolean.class));
    }

    @Test
    void issueOwnsTheNoteBeforeWaitingForTheSource() throws Exception {
        var sourceId = target("issue-credit-note");
        String lock = "select id from invoice where id=? and tenant_id=? for update";
        try (var pool = Executors.newFixedThreadPool(2)) {
            var issuing = transaction.execute(tx -> {
                assertThat(jdbc.queryForObject(lock, UUID.class, sourceId, tenant.getId())).isEqualTo(sourceId);
                // A third connection can lock the note freely before Issue starts.
                var probe = (Callable<Boolean>) () -> jdbc.queryForList(
                        lock + " skip locked", UUID.class, id, tenant.getId()).contains(id);
                try {
                    assertThat(pool.submit(probe).get(5, TimeUnit.SECONDS)).isTrue();
                    var pending = pool.submit(() -> mvc.perform(action("issue-credit-note", bearer)
                            .header(REVISION, "0")).andReturn().getResponse().getStatus());
                    await().pollInSameThread().atMost(Duration.ofSeconds(10))
                            .until(() -> pending.isDone() || anotherTransactionWaitsHere());
                    assertThat(pending.isDone()).isFalse();
                    // The HTTP transaction is now waiting on our source row.
                    // The note must already be unavailable on the third connection.
                    assertThat(pool.submit(probe).get(5, TimeUnit.SECONDS)).isFalse();
                    return pending;
                } catch (Exception error) {
                    throw new AssertionError(error);
                }
            });
            assertThat(issuing.get(15, TimeUnit.SECONDS)).isEqualTo(200);
        }
        assertThat(read().path("status").asText()).isEqualTo("SENT");
        assertThat(invoiceRepository.findByIdAndTenantId(sourceId, tenant.getId()).orElseThrow().getAmountDue())
                .isEqualByComparingTo("0.00");
    }

    // Keep the first transaction open until a separate HTTP transaction really waits on its row.
    private int race(Callable<Integer> first, Callable<Integer> second, int expectedFirst) throws Exception {
        try (var worker = Executors.newSingleThreadExecutor()) {
            var result = transaction.execute(status -> {
                try {
                    assertThat(first.call()).isEqualTo(expectedFirst);
                } catch (Exception ex) {
                    throw new AssertionError(ex);
                }
                var pending = worker.submit(second);
                await().pollInSameThread().atMost(Duration.ofSeconds(10))
                        .until(() -> pending.isDone() || anotherTransactionWaitsHere());
                assertThat(pending.isDone()).as("second request must wait for the first commit").isFalse();
                return pending;
            });
            return result.get(15, TimeUnit.SECONDS);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"send", "delete", "issue-credit-note"})
    void actionsWaitingOnAnEditMustRejectItsOldVersion(String name) throws Exception {
        UUID sourceId = target(name);
        int before = auditCount();
        int outcome = race(
                () -> mvc.perform(replace("Correction", "20", "0")).andReturn().getResponse().getStatus(),
                () -> mvc.perform(action(name, bearer).header(REVISION, "0"))
                        .andExpect(jsonPath("$.code").value("DRAFT_REVISION_CONFLICT")).andReturn().getResponse().getStatus(),
                200);
        assertThat(outcome).isEqualTo(409);
        assertThat(auditCount()).isEqualTo(before + 1);
        var kept = read();
        assertThat(kept.path("status").asText()).isEqualTo("DRAFT");
        assertThat(kept.path("publicToken").isNull() || kept.path("publicToken").isMissingNode()).isTrue();
        assertThat(kept.path("draftRevision").asText()).isEqualTo("1");
        assertThat(kept.path("subtotal").decimalValue()).isEqualByComparingTo("40");
        assertThat(kept.path("taxTotal").decimalValue()).isEqualByComparingTo("7.60");
        assertThat(kept.path("total").decimalValue()).isEqualByComparingTo("47.60");
        assertThat(kept.at("/lineItems/0/description").asText()).isEqualTo("Correction");
        assertThat(kept.at("/lineItems/1/description").asText()).isEqualTo("Correction extra");
        if (sourceId != null) {
            var source = invoiceRepository.findByIdAndTenantId(sourceId, tenant.getId()).orElseThrow();
            assertThat(source.getAmountDue()).isEqualByComparingTo("100.00");
            assertThat(source.getCreditedAmount()).isEqualByComparingTo("0");
            assertThat(actions(sourceId, "UPDATE")).isZero();
        }
        verifyNoInteractions(mail);
    }

    @ParameterizedTest
    @ValueSource(strings = {"send", "delete", "issue-credit-note"})
    void aQueuedEditNeverReopensAClosedOrRemovedDocument(String name) throws Exception {
        UUID sourceId = target(name);
        boolean deleting = name.equals("delete");
        int outcome = race(
                () -> mvc.perform(action(name, bearer).header(REVISION, "0")).andReturn().getResponse().getStatus(),
                () -> mvc.perform(replace("Too late", "20", "0")).andReturn().getResponse().getStatus(),
                deleting ? 204 : 200);
        assertThat(outcome).isEqualTo(deleting ? 404 : 409);
        assertThat(updates()).isZero();
        if (deleting) {
            assertThat(invoiceRepository.findByIdAndTenantId(id, tenant.getId())).isEmpty();
            assertThat(actions(id, "DELETE")).isOne();
        } else {
            var doc = read();
            assertThat(doc.path("status").asText()).isEqualTo("SENT");
            assertThat(doc.path("draftRevision").asText()).isEqualTo("0");
            assertThat(doc.path("total").decimalValue()).isEqualByComparingTo(sourceId == null ? "50" : "100");
            assertThat(doc.at("/lineItems/0/description").asText()).isEqualTo("IT line");
            assertThat(doc.path("lineItems").size()).isOne();
            if (sourceId == null) {
                assertThat(doc.path("publicToken").asText("")).isNotBlank();
                assertThat(actions(id, "SEND")).isOne();
                verify(mail).send(any(EmailService.EmailMessage.class));
            } else {
                assertThat(doc.path("publicToken").asText("")).isEmpty();
                assertThat(actions(id, "STATUS_CHANGE")).isOne();
                var source = invoiceRepository.findByIdAndTenantId(sourceId, tenant.getId()).orElseThrow();
                assertThat(source.getAmountDue()).isEqualByComparingTo("0");
                assertThat(source.getCreditedAmount()).isEqualByComparingTo("100");
                assertThat(actions(sourceId, "UPDATE")).isOne();
            }
        }
        verifyNoMoreInteractions(mail);
    }

    @Test
    void aReceiptWaitingForIssueRechecksTheSettledSource() throws Exception {
        UUID source = target("issue-credit-note");
        int outcome = race(
                () -> mvc.perform(action("issue-credit-note", bearer).header(REVISION, "0"))
                        .andReturn().getResponse().getStatus(),
                () -> mvc.perform(post(BASE + "/" + source + "/payments").header("Authorization", bearer)
                                .contentType(MediaType.APPLICATION_JSON).content("""
                                        {"method":"CASH","amount":"1.00"}
                                        """))
                        .andExpect(jsonPath("$.code").value("INVALID_STATE_TRANSITION"))
                        .andReturn().getResponse().getStatus(), 200);

        assertThat(outcome).isEqualTo(409);
        var note = read();
        assertThat(note.path("status").asText()).isEqualTo("SENT");
        assertThat(note.path("publicToken").asText("")).isEmpty();
        assertThat(actions(id, "STATUS_CHANGE")).isOne();
        assertThat(actions(source, "UPDATE")).isOne();
        var settled = invoiceRepository.findByIdAndTenantId(source, tenant.getId()).orElseThrow();
        assertThat(settled.getStatus()).isEqualTo(InvoiceStatus.PAID);
        assertThat(settled.getAmountDue()).isEqualByComparingTo("0");
        assertThat(settled.getAmountPaid()).isEqualByComparingTo("0");
        assertThat(settled.getCreditedAmount()).isEqualByComparingTo("100");
        assertThat(settled.getPaidAt()).isNull();
        mvc.perform(get(BASE + "/" + source + "/payments").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        verifyNoInteractions(mail);
    }

    @Test
    void aMatchingCreditRevisionDoesNotExcuseAConcurrentPayment() throws Exception {
        var source = target("issue-credit-note");
        int outcome = race(() -> {
            TenantContext.set(tenant.getId());
            try {
                payments.record(source, new PaymentRequest(new BigDecimal("1"), PaymentMethod.CASH, null, null));
                return 200;
            } finally {
                TenantContext.clear();
            }
        }, () -> mvc.perform(action("issue-credit-note", bearer).header(REVISION, "0"))
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED")).andReturn().getResponse().getStatus(), 200);
        assertThat(outcome).isEqualTo(400);
        assertThat(read().path("status").asText()).isEqualTo("DRAFT");
        assertThat(invoiceRepository.findByIdAndTenantId(source, tenant.getId()).orElseThrow().getAmountDue())
                .isEqualByComparingTo("99.00");
    }
}

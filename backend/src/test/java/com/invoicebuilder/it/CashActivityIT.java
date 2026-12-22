package com.invoicebuilder.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.invoicebuilder.auth.jwt.JwtService;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.user.AppUser;
import com.invoicebuilder.user.AppUserRepository;
import com.invoicebuilder.user.Role;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
class CashActivityIT extends IntegrationTestBase {
    private static final String PATH = "/api/v1/reports/cash-activity";
    private static final String FEB = "?from=2026-02-01&to=2026-02-28";

    @Autowired private MockMvc mvc;
    @Autowired private ObjectMapper json;
    @Autowired private AppUserRepository users;
    @Autowired private JwtService jwt;
    @Autowired private JdbcTemplate jdbc;
    private Tenant tenant;
    private String bearer;

    @BeforeEach
    void issuer() {
        tenant = createTenant();
        bearer = token(Role.OWNER);
    }

    private String token(Role role) {
        AppUser user = new AppUser();
        user.setTenantId(tenant.getId());
        user.setEmail(UUID.randomUUID() + "@example.test");
        user.setFullName("Test issuer");
        user.setRole(role);
        return "Bearer " + jwt.generateAccessToken(users.save(user));
    }

    private UUID invoice(Tenant owner, String number, String currency, String status) {
        return jdbc.queryForObject("""
                insert into invoice (tenant_id, customer_id, invoice_number, currency, status,
                                     issue_date, due_date, total, amount_paid)
                values (?, ?, ?, ?, ?, '2026-01-01', '2026-02-28', 100, case when ? = 'PAID' then 100 else 0 end)
                returning id
                """, UUID.class, owner.getId(), createCustomer(owner, "Private").getId(),
                number, currency, status, status);
    }

    private UUID bill(String suffix) {
        return invoice(tenant, "INV-2026-" + suffix, "EUR", "SENT");
    }

    private UUID receipt(UUID invoice, String day, String amount) {
        return payment(tenant, invoice, day, amount, "BANK_TRANSFER");
    }

    private UUID payment(Tenant owner, UUID invoice, String day, String amount, String method) {
        return jdbc.queryForObject("""
                insert into payment (tenant_id, invoice_id, paid_on, amount, method, note, external_id)
                values (?, ?, ?, ?, ?, 'Private note', ?) returning id
                """, UUID.class, owner.getId(), invoice, LocalDate.parse(day), new BigDecimal(amount),
                method, "Private-" + UUID.randomUUID());
    }

    private UUID reverse(Tenant owner, UUID invoice, UUID payment, String time, String amount) {
        return jdbc.queryForObject("""
                insert into payment_reversal (tenant_id, invoice_id, payment_id, created_at, amount, reason)
                values (?, ?, ?, ?, ?, 'REFUND') returning id
                """, UUID.class, owner.getId(), invoice, payment, OffsetDateTime.parse(time), new BigDecimal(amount));
    }

    private JsonNode read(String query) throws Exception {
        byte[] body = mvc.perform(get(PATH + query).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andReturn().getResponse().getContentAsByteArray();
        JsonNode data = json.readTree(body).required("data");
        assertThat(data.toString()).doesNotContain("Private");
        assertThat(data.size()).isEqualTo(5);
        return data;
    }

    private void rejected(String query, String code) throws Exception {
        byte[] body = mvc.perform(get(PATH + query).header("Authorization", bearer))
                .andExpect(status().isUnprocessableEntity()).andReturn().getResponse().getContentAsByteArray();
        JsonNode problem = json.readTree(body);
        assertThat(problem.required("code").textValue()).isEqualTo(code);
        assertThat(problem.has("data")).isFalse();
        assertThat(problem.has("events")).isFalse();
        assertThat(problem.has("totals")).isFalse();
        assertThat(problem.toString()).doesNotContain("Private", "invoiceId", "paymentId");
    }

    private List<Long> counts() {
        return List.of("invoice", "payment", "payment_reversal").stream().map(table ->
                jdbc.queryForObject("select count(*) from " + table + " where tenant_id = ?", Long.class, tenant.getId())
        ).toList();
    }

    @Test
    void adjacentPeriodsSeparateReceiptsFromReversalsWithoutChangingTheBooks() throws Exception {
        UUID old = bill("0098");
        UUID parent = receipt(old, "2026-01-31", "100");
        UUID febReversal = reverse(tenant, old, parent, "2026-02-01T00:00:00Z", "30");
        UUID paid = invoice(tenant, "INV-2026-0001", "EUR", "PAID");
        UUID first = receipt(paid, "2026-02-02", "100");
        UUID partials = bill("0002");
        UUID a = receipt(partials, "2026-02-03", "50");
        UUID b = receipt(partials, "2026-02-03", "50");
        receipt(bill("0003"), "2026-02-04", "25");
        UUID later = bill("0004");
        UUID toReverse = receipt(later, "2026-02-05", "75");
        reverse(tenant, later, toReverse, "2026-03-01T00:00:00Z", "10");
        receipt(invoice(tenant, "INV-2026-0005", "USD", "SENT"), "2026-02-06", "40");
        receipt(bill("0006"), "2026-02-07", "60");
        UUID noCash = bill("0099");
        jdbc.update("""
                insert into invoice (tenant_id, customer_id, invoice_number, currency, status, doc_type,
                                     credited_invoice_id, issue_date, due_date, total)
                select tenant_id, customer_id, 'CN-1', currency, 'SENT', 'CREDIT_NOTE',
                       id, '2026-02-03', '2026-02-28', 40 from invoice where id = ?
                """, noCash);
        Tenant other = createTenant();
        UUID collision = invoice(other, "INV-2026-0001", "EUR", "PAID");
        payment(other, collision, "2026-02-02", "100", "BANK_TRANSFER");
        // A malformed foreign row cannot mark the current tenant's payment reversed.
        reverse(other, paid, first, "2026-02-02T12:00:00Z", "10");
        var before = counts();

        JsonNode jan = read("?from=2026-01-01&to=2026-01-31");
        assertThat(jan.path("events").size()).isOne();
        assertThat(jan.at("/events/0/hasReversal").booleanValue()).isTrue();
        assertThat(jan.at("/totals/0/net").textValue()).isEqualTo("100.00");

        Instant start = Instant.now();
        JsonNode feb = read(FEB + "&tenantId=" + other.getId());
        assertThat(feb.path("from").textValue()).isEqualTo("2026-02-01");
        assertThat(feb.path("to").textValue()).isEqualTo("2026-02-28");
        assertThat(Instant.parse(feb.required("readAt").textValue())).isBetween(start, Instant.now());
        assertThat(feb.path("totals")).isEqualTo(json.readTree("""
                [{"currency":"EUR","received":"360.00","reversed":"30.00","net":"330.00"},
                 {"currency":"USD","received":"40.00","reversed":"0.00","net":"40.00"}]
                """));
        JsonNode events = feb.required("events");
        assertThat(events.size()).isEqualTo(8);
        assertThat(events.get(0)).isEqualTo(json.readTree("""
                {"eventId":"%s","paymentId":"%s","invoiceId":"%s","invoiceNumber":"INV-2026-0098",
                 "kind":"REVERSAL","method":"BANK_TRANSFER","occurredOn":"2026-02-01","amount":"30.00",
                 "hasReversal":true,"currency":"EUR"}
                """.formatted(febReversal, parent, old)));
        assertThat(events.get(1)).isEqualTo(json.readTree("""
                {"eventId":"%s","paymentId":"%s","invoiceId":"%s","invoiceNumber":"INV-2026-0001",
                 "kind":"RECEIPT","method":"BANK_TRANSFER","occurredOn":"2026-02-02","amount":"100.00",
                 "hasReversal":false,"currency":"EUR"}
                """.formatted(first, first, paid)));
        assertThat(List.of(events.at("/2/eventId").textValue(), events.at("/3/eventId").textValue()))
                .isSorted().containsExactlyInAnyOrder(a.toString(), b.toString());
        assertThat(events.at("/5/hasReversal").booleanValue()).isTrue();
        JsonNode march = read("?from=2026-03-01&to=2026-03-01");
        assertThat(march.at("/events/0/paymentId").textValue()).isEqualTo(toReverse.toString());
        assertThat(march.at("/totals/0/net").textValue()).isEqualTo("-10.00");
        assertThat(counts()).isEqualTo(before);
    }

    @Test
    void existingCsvStillGroupsLaterReversalsWithTheOriginalReceipt() throws Exception {
        UUID invoice = bill("0098");
        reverse(tenant, invoice, receipt(invoice, "2026-01-31", "100"), "2026-02-01T12:00:00Z", "30");
        assertThat(paymentsCsv("?from=2026-01-01&to=2026-01-31"))
                .contains("INV-2026-0098,PAYMENT,BANK_TRANSFER,100.00,EUR")
                .contains("INV-2026-0098,REVERSAL,REFUND,-30.00,EUR");
        assertThat(paymentsCsv(FEB).lines()).containsExactly("Date,Invoice,Type,Method or reason,Amount,Currency,Note");
    }

    private String paymentsCsv(String query) throws Exception {
        var result = mvc.perform(get("/api/v1/exports/payments.csv" + query).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(request().asyncStarted()).andReturn();
        result.getAsyncResult();
        return result.getResponse().getContentAsString();
    }

    @Test
    void cancelledCardReceiptWithTwoReversalsSpansTheUtcBoundaryExactlyOnce() throws Exception {
        UUID cancelled = invoice(tenant, "CUSTOM/001", "EUR", "CANCELLED");
        UUID payment = payment(tenant, cancelled, "2026-02-28", "1.01", "CARD");
        reverse(tenant, cancelled, payment, "2026-02-28T23:59:59.999Z", "1.00");
        reverse(tenant, cancelled, payment, "2026-03-01T07:00:00+07:00", "0.01");
        JsonNode feb = read(FEB);
        assertThat(feb.path("events").size()).isEqualTo(2);
        assertThat(feb.at("/events/0/kind").textValue()).isEqualTo("RECEIPT");
        assertThat(feb.at("/events/0/hasReversal").booleanValue()).isTrue();
        assertThat(feb.at("/events/1/method").textValue()).isEqualTo("CARD");
        assertThat(feb.at("/events/1/occurredOn").textValue()).isEqualTo("2026-02-28");
        assertThat(feb.at("/totals/0/net").textValue()).isEqualTo("0.01");
        JsonNode march = read("?from=2026-03-01&to=2026-03-31");
        assertThat(march.at("/events/0/occurredOn").textValue()).isEqualTo("2026-03-01");
        assertThat(march.at("/totals/0/net").textValue()).isEqualTo("-0.01");
    }

    @Test
    void exactTotalsCanOutgrowAnInvoiceAndZeroHasNoSign() throws Exception {
        receipt(bill("1"), "2026-02-10", "9999999999999.99");
        receipt(bill("2"), "2026-02-10", "9999999999999.99");
        UUID usd = invoice(tenant, "3", "USD", "SENT");
        reverse(tenant, usd, receipt(usd, "2026-02-10", "0.01"), "2026-02-11T12:00:00Z", "0.01");
        JsonNode data = read(FEB);
        assertThat(data.at("/totals/0/net").textValue()).isEqualTo("19999999999999.98");
        assertThat(data.at("/totals/1/net").textValue()).isEqualTo("0.00");
    }

    @Test
    void onlyOneRealIsoDatePerBoundAndOneToThirtyOneDays() throws Exception {
        for (String query : List.of("", "?from=2026-02-01", "?to=2026-02-28", "?from=&to=2026-02-28",
                FEB + "&from=2026-02-01", FEB + "&to=", "?from=2026-01-01&to=2026-02-01",
                "?from=2026-02-02&to=2026-02-01", "?from=2026-02-01&to=2026-02-29",
                "?from=2026-2-01&to=2026-02-28", "?from=2026-02-01&to=2026-02-28T00:00:00Z",
                "?from=2026-02-01&to=2026-02-28,2026-02-28", "?from=0000-01-01&to=0000-01-01")) {
            mvc.perform(get(PATH + query).header("Authorization", bearer)).andExpect(status().isBadRequest());
        }
        JsonNode empty = read("?from=2028-02-29&to=2028-03-30");
        assertThat(empty.required("totals")).isEqualTo(json.createArrayNode());
        assertThat(empty.required("events")).isEqualTo(json.createArrayNode());
    }

    @Test
    void reportAccessForEachRoleAndAnApiKeyButNeverAnAnonymousReader() throws Exception {
        mvc.perform(get(PATH + FEB)).andExpect(status().isUnauthorized());
        receipt(bill("1"), "2026-02-02", "10");
        for (Role role : Role.values()) {
            mvc.perform(get(PATH + FEB).header("Authorization", token(role))).andExpect(status().isOk());
        }
        byte[] key = mvc.perform(post("/api/v1/api-keys").header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Synthetic\",\"role\":\"MEMBER\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsByteArray();
        byte[] body = mvc.perform(get(PATH + FEB).header("X-API-Key", json.readTree(key).at("/data/secret").textValue()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        assertThat(json.readTree(body).at("/data/totals/0/net").textValue()).isEqualTo("10.00");
    }

    @Test
    void foreignInvoiceInvalidatesTheEntireReceiptResult() throws Exception {
        receipt(bill("1"), "2026-02-01", "10");
        receipt(invoice(createTenant(), "Private", "EUR", "SENT"), "2026-02-02", "1");
        rejected(FEB, "ACTIVITY_DATA_INCONSISTENT");
    }

    @Test
    void reversalMustReferenceItsOwnTenantsPaymentAndTheSameInvoiceEvenOutsideTheReceiptPeriod() throws Exception {
        UUID old = bill("1");
        UUID payment = receipt(old, "2026-01-31", "10");
        reverse(tenant, bill("2"), payment, "2026-02-02T00:00:00Z", "5");
        rejected(FEB, "ACTIVITY_DATA_INCONSISTENT");
        rejected("?from=2026-01-31&to=2026-01-31", "ACTIVITY_DATA_INCONSISTENT");
        Tenant other = createTenant();
        UUID foreign = payment(other, invoice(other, "Private", "EUR", "SENT"), "2026-01-31", "10", "CARD");
        reverse(tenant, old, foreign, "2026-03-01T00:00:00Z", "5");
        rejected("?from=2026-03-01&to=2026-03-01", "ACTIVITY_DATA_INCONSISTENT");
    }

    @Test
    void unusableCurrencyAndMalformedMovementsCannotBecomeCandidates() throws Exception {
        receipt(invoice(tenant, "Private", "1?!", "SENT"), "2026-02-01", "1");
        payment(tenant, bill("1"), "2026-02-02", "10", "UNKNOWN");
        receipt(bill("2"), "2026-02-03", "0");
        for (String day : List.of("2026-02-01", "2026-02-02", "2026-02-03")) {
            rejected("?from=" + day + "&to=" + day, "ACTIVITY_DATA_INCONSISTENT");
        }
        assertThat(read("?from=2026-02-04&to=2026-02-04").path("events").size()).isZero();
    }

    @Test
    void oversizedSingleDayReturnsNoPrefixOrTotals() throws Exception {
        jdbc.update("""
                insert into payment (tenant_id, invoice_id, amount, method, paid_on)
                select ?, ?, 0.01, 'BANK_TRANSFER', '2026-02-01' from generate_series(1, 10001)
                """, tenant.getId(), bill("1"));
        rejected("?from=2026-02-01&to=2026-02-01", "ACTIVITY_RANGE_TOO_LARGE");
    }
}

package com.invoicebuilder.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.invoicebuilder.auth.jwt.JwtService;
import com.invoicebuilder.config.AppProperties;
import com.invoicebuilder.customer.Customer;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.user.AppUser;
import com.invoicebuilder.user.AppUserRepository;
import com.invoicebuilder.user.Role;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
class ReceivablesIT extends IntegrationTestBase {
    private static final String PATH = "/api/v1/receivables";
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 18);

    @TestConfiguration
    static class FixedTime {
        @Bean @Primary
        Clock businessClock() {
            return Clock.fixed(TODAY.atTime(0, 1).toInstant(ZoneOffset.UTC), ZoneOffset.UTC);
        }
    }

    @Autowired private MockMvc mvc;
    @Autowired private ObjectMapper json;
    @Autowired private AppUserRepository users;
    @Autowired private AppProperties properties;
    private Tenant tenant;
    private Customer customer;
    private String bearer;

    @BeforeEach
    void setupIssuer() {
        tenant = createTenant();
        customer = createCustomer(tenant, "Studio");
        bearer = token(Role.OWNER);
    }

    private String token(Role role) {
        AppUser user = new AppUser();
        user.setTenantId(tenant.getId());
        user.setEmail(UUID.randomUUID() + "@example.test");
        user.setFullName("Test issuer");
        user.setRole(role);
        // JWT expiration is verified against wall-clock time, independently of the business day.
        return "Bearer " + new JwtService(properties, Clock.systemUTC()).generateAccessToken(users.save(user));
    }

    private Invoice bill(String currency, int age, String total, InvoiceStatus status) {
        Invoice invoice = new Invoice();
        invoice.setTenantId(tenant.getId());
        invoice.setCustomerId(customer.getId());
        invoice.setInvoiceNumber("B-" + UUID.randomUUID());
        invoice.setCurrency(currency);
        invoice.setIssueDate(TODAY.minusDays(365));
        invoice.setDueDate(TODAY.minusDays(age));
        invoice.setTotal(new BigDecimal(total));
        invoice.setStatus(status);
        return invoice;
    }

    private JsonNode read(String query) throws Exception {
        return json.readTree(mvc.perform(get(PATH + query).header("Authorization", bearer))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).required("data");
    }

    @Test
    void summarizesAllPagesAndCurrenciesUsingCalendarAgeBeforeTheSweep() throws Exception {
        Invoice a = bill("EUR", 31, "100", InvoiceStatus.VIEWED);
        a.setAmountPaid(new BigDecimal("30"));
        a.setCreditedAmount(new BigDecimal("20"));
        Invoice b = bill("EUR", 0, "40", InvoiceStatus.SENT);
        Invoice c = bill("USD", 1, "70", InvoiceStatus.SENT);
        Invoice d = bill("EUR", 17, "25", InvoiceStatus.CANCELLED);
        d.setAmountPaid(new BigDecimal("25"));
        Invoice e = bill("EUR", 17, "900", InvoiceStatus.SENT);
        Tenant other = createTenant();
        e.setTenantId(other.getId());
        e.setCustomerId(createCustomer(other, "Other tenant").getId());
        invoiceRepository.saveAllAndFlush(List.of(a, b, c, d, e));

        JsonNode response = read("?currency=EUR&bucket=D31_60");
        assertThat(response.path("businessDate").asText()).isEqualTo("2026-12-18");
        assertThat(response.path("rows").size()).isOne();
        assertThat(response.at("/rows/0/amountDue").textValue()).isEqualTo("50.00");
        assertThat(response.at("/rows/0/amountPaid").textValue()).isEqualTo("30.00");
        assertThat(response.at("/rows/0/daysPastDue").intValue()).isEqualTo(31);
        assertThat(response.at("/summaries/0/open").textValue()).isEqualTo("90.00");
        assertThat(response.at("/summaries/0/pastDue").textValue()).isEqualTo("50.00");
        assertThat(response.at("/summaries/1/pastDue").textValue()).isEqualTo("70.00");
        assertThat(response.path("buckets").size()).isEqualTo(5);
        assertThat(response.at("/buckets/2/amount").textValue()).isEqualTo("50.00");
        assertThat(read("").path("currency").textValue()).isEqualTo("USD");
        assertThat(read("?currency=CAD").path("totalElements").longValue()).isZero();
        assertThat(read("?customerId=" + e.getCustomerId()).path("summaries").size()).isZero();
        assertThat(invoiceRepository.findById(c.getId()).orElseThrow().getStatus()).isEqualTo(InvoiceStatus.SENT);
    }

    @Test
    void legacyCurrencyIsDisclosedButDoesNotBecomeTheDefaultFilter() throws Exception {
        invoiceRepository.save(bill("1?!", 5, "123.45", InvoiceStatus.SENT));
        invoiceRepository.save(bill("EUR", 5, "50.00", InvoiceStatus.VIEWED));
        JsonNode response = read("");
        assertThat(response.path("currency").textValue()).isEqualTo("EUR");
        assertThat(response.at("/rows/0/amountDue").textValue()).isEqualTo("50.00");
        assertThat(response.at("/summaries/0/currency").textValue()).isEqualTo("1?!");
        assertThat(response.at("/summaries/0/open").textValue()).isEqualTo("123.45");
        assertThat(response.at("/summaries/1/open").textValue()).isEqualTo("50.00");
    }

    @Test
    void exactBoundariesAndOnlyCollectibleDocuments() throws Exception {
        var expected = new LinkedHashMap<String, String>();
        int[] ages = {91, 90, 61, 60, 31, 30, 1, 0, -1};
        String[] keys = {"D91_PLUS", "D61_90", "D61_90", "D31_60", "D31_60", "D1_30", "D1_30", "CURRENT", "CURRENT"};
        for (int i = 0; i < ages.length; i++) {
            var item = invoiceRepository.save(bill("EUR", ages[i], "1.01", InvoiceStatus.SENT));
            expected.put(item.getId().toString(), keys[i]);
        }
        for (var type : List.of(DocType.CREDIT_NOTE, DocType.ESTIMATE)) {
            var item = bill("EUR", 100, "1000", InvoiceStatus.SENT);
            item.setDocType(type);
            invoiceRepository.save(item);
        }
        for (var status : List.of(InvoiceStatus.DRAFT, InvoiceStatus.PAID, InvoiceStatus.CANCELLED)) {
            invoiceRepository.save(bill("EUR", 100, "1000", status));
        }
        invoiceRepository.save(bill("EUR", 100, "0", InvoiceStatus.OVERDUE));
        var covered = bill("EUR", 100, "100", InvoiceStatus.VIEWED);
        covered.setCreditedAmount(new BigDecimal("100"));
        invoiceRepository.save(covered);
        JsonNode response = read("");
        assertThat(response.path("currency").textValue()).isEqualTo("EUR");
        assertThat(response.path("totalElements").intValue()).isEqualTo(expected.size());
        assertThat(response.at("/summaries/0/open").textValue()).isEqualTo("9.09");
        assertThat(response.at("/summaries/0/pastDue").textValue()).isEqualTo("7.07");
        assertThat(response.at("/rows/0/daysPastDue").intValue()).isEqualTo(91);
        for (JsonNode item : response.path("rows")) {
            String id = item.path("id").textValue();
            assertThat(item.path("bucket").textValue()).isEqualTo(expected.remove(id));
            assertThat(item.path("amountDue").textValue()).isEqualTo(invoiceRepository
                    .findById(UUID.fromString(id)).orElseThrow().getAmountDue().toPlainString());
        }
        assertThat(expected).isEmpty();
        assertThat(read("?bucket=PAST_DUE").path("totalElements").intValue()).isEqualTo(7);
        assertThat(read("?sort=NEWEST").at("/rows/0/dueDate").textValue()).isEqualTo("2026-12-19");
    }

    @Test
    void pagesStableTiesWithoutTruncatingTheAggregate() throws Exception {
        for (int i = 0; i < 26; i++) {
            invoiceRepository.save(bill("USD", 2, "9999999999999.99", InvoiceStatus.OVERDUE));
        }
        JsonNode first = read("?page=0&size=25");
        JsonNode last = read("?page=1&size=25");
        assertThat(first.path("rows").size()).isEqualTo(25);
        assertThat(last.path("rows").size()).isOne();
        assertThat(first.at("/rows/24/id").textValue()).isLessThan(last.at("/rows/0/id").textValue());
        assertThat(last.at("/summaries/0/open").textValue()).isEqualTo("259999999999999.74");
        assertThat(read("?page=2").path("totalElements").intValue()).isEqualTo(26);
    }

    @Test
    void missingOrMismatchedCustomersCannotLeakNamesOrBeSelected() throws Exception {
        Customer foreign = createCustomer(createTenant(), "Secret");
        Invoice bad = bill("USD", 1, "10", InvoiceStatus.SENT);
        bad.setCustomerId(foreign.getId());
        invoiceRepository.save(bad);
        assertThat(read("").at("/rows/0/customerName").textValue()).isEqualTo("—");
        assertThat(read("?customerId=" + foreign.getId()).path("summaries").size()).isZero();
    }

    @Test
    void dashboardShowsTheSameExactDebtBeforeTheSweepAndAboveOneInvoicePrecision() throws Exception {
        for (int i = 0; i < 10; i++) {
            invoiceRepository.save(bill("USD", 1, "9999999999999.99", InvoiceStatus.SENT));
        }
        invoiceRepository.save(bill("USD", 1, "0.09", InvoiceStatus.VIEWED));
        invoiceRepository.save(bill("USD", 0, "0.01", InvoiceStatus.SENT));
        JsonNode summary = read("").at("/summaries/0");
        JsonNode tile = json.readTree(mvc.perform(get("/api/v1/dashboard").header("Authorization", bearer))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).at("/data/tiles/0");
        assertThat(tile.path("overdueExact").textValue()).isEqualTo("99999999999999.99");
        assertThat(tile.path("overdueExact")).isEqualTo(summary.path("pastDue"));
        assertThat(tile.path("outstandingExact")).isEqualTo(summary.path("open"));
        assertThat(tile.path("outstanding").isNumber()).isTrue();
        assertThat(tile.path("overdue").isNumber()).isTrue();
    }

    @Test
    void anonymousMalformedAndAuthorizedRequests() throws Exception {
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        for (String param : List.of("bucket=LATE", "currency=1?!!", "customerId=abc", "customerId=",
                "customerId=1-1-1-1-1", "customerId=" + customer.getId() + "&customerId=" + customer.getId(),
                "page=-1", "sort=", "bucket=", "page=", "size=25&size=50", "page=10001", "size=26", "sort=TOTAL", "page=huge")) {
            mvc.perform(get(PATH + "?" + param).header("Authorization", bearer)).andExpect(status().isBadRequest());
        }
        for (Role role : Role.values()) {
            mvc.perform(get(PATH).header("Authorization", token(role))).andExpect(status().isOk());
        }
        byte[] key = mvc.perform(post("/api/v1/api-keys").header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Synthetic\",\"role\":\"MEMBER\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsByteArray();
        mvc.perform(get(PATH).header("X-API-Key", json.readTree(key).at("/data/secret").textValue()))
                .andExpect(status().isOk());
    }
}

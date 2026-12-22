package com.invoicebuilder.it;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.invoicebuilder.auth.jwt.JwtService;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.Invoice;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.user.AppUser;
import com.invoicebuilder.user.AppUserRepository;
import com.invoicebuilder.user.Role;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Each request has its own transaction. A test-level persistence context would mask detached lines. */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
class InvoiceHttpIT extends IntegrationTestBase {

    private static final String BASE = "/api/v1/invoices";

    @Autowired private MockMvc mvc;
    @Autowired private ObjectMapper mapper;
    @Autowired private AppUserRepository users;
    @Autowired private JwtService jwt;

    @Test
    void publicLinkCannotFollowACustomerReferenceIntoAnotherTenant() throws Exception {
        Tenant tenant = createTenant();
        Invoice invoice = createDocument(tenant, createCustomer(tenant, "Original"), DocType.INVOICE,
                "25.00", InvoiceStatus.SENT);
        // Simulate an inconsistent historical FK. The invoice token must never expose that customer.
        invoice.setPublicToken(UUID.randomUUID().toString());
        invoice.setCustomerId(createCustomer(createTenant(), "Private").getId());
        invoiceRepository.saveAndFlush(invoice);

        mvc.perform(get("/api/v1/public/invoices/{token}", invoice.getPublicToken()))
                .andExpect(status().isNotFound());
    }

    private String ownerToken(Tenant tenant) {
        AppUser user = new AppUser();
        user.setEmail(UUID.randomUUID() + "@example.test");
        user.setFullName("Invoice Owner");
        user.setTenantId(tenant.getId());
        user.setRole(Role.OWNER);
        return "Bearer " + jwt.generateAccessToken(users.save(user));
    }

    @Test
    void previewIsAuthenticatedSideEffectFreeAndMatchesSavedTaxRounding() throws Exception {
        Tenant tenant = createTenant();
        String bearer = ownerToken(tenant);
        String lines = """
                [{"description":"A","quantity":"1","unitPrice":"0.05","taxRate":"10"},
                 {"description":"B","quantity":"1","unitPrice":"0.05","taxRate":"10"}]
                """;
        String preview = "{\"lineItems\":" + lines + "}";
        mvc.perform(post(BASE + "/preview-totals").contentType(MediaType.APPLICATION_JSON).content(preview))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(BASE + "/preview-totals").header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content(preview))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.taxTotal").value("0.02"))
                .andExpect(jsonPath("$.data.total").value("0.12"));
        assertThat(invoiceRepository.countByStatus(tenant.getId())).isEmpty();
        String request = """
                {"customerId":"%s","currency":"EUR","issueDate":"2026-02-01","dueDate":"2026-02-20",
                 "lineItems":%s}
                """.formatted(createCustomer(tenant, "Studio").getId(), lines);
        mvc.perform(post(BASE).header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.amountDue").value("0.12"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "null",
            "{\"description\":\"Line overflow\",\"quantity\":2,\"unitPrice\":\"9999999999999.99\"}",
            "{\"description\":\"Total overflow\",\"quantity\":1,\"unitPrice\":\"9999999999999.99\",\"taxRate\":10}"
    })
    void invalidOrUnstorableLineIsRejectedDuringPreviewAndSave(String line) throws Exception {
        Tenant tenant = createTenant();
        String bearer = ownerToken(tenant);
        String request = """
                {"customerId":"%s","currency":"EUR","issueDate":"2026-02-01","dueDate":"2026-02-20",
                 "lineItems":[%s]}
                """.formatted(createCustomer(tenant, "Studio").getId(), line);
        for (String path : new String[]{BASE + "/preview-totals", BASE}) {
            mvc.perform(post(path).header("Authorization", bearer)
                            .contentType(MediaType.APPLICATION_JSON).content(request))
                    .andExpect(status().isBadRequest());
        }
        assertThat(invoiceRepository.countByStatus(tenant.getId())).isEmpty();
    }

    @Test
    void refusesMalformedCurrencyBeforePersisting() throws Exception {
        Tenant tenant = createTenant();
        String request = """
                {"customerId":"%s","currency":"1?!","issueDate":"2026-02-01","dueDate":"2026-02-20",
                 "lineItems":[{"description":"Design","quantity":1,"unitPrice":"100.00"}]}
                """.formatted(createCustomer(tenant, "Currency").getId());
        mvc.perform(post(BASE).header("Authorization", ownerToken(tenant))
                        .contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isBadRequest());
        assertThat(invoiceRepository.countByStatus(tenant.getId())).isEmpty();
    }

    @Test
    void createThenFreshGetAndSendReturnLinesAndStringBalances() throws Exception {
        Tenant tenant = createTenant();
        String bearer = ownerToken(tenant);
        String request = """
                {"customerId":"%s","currency":"EUR","issueDate":"2026-02-01","dueDate":"2026-02-20",
                 "lineItems":[{"description":"Design","quantity":1,"unitPrice":"100.00"}]}
                """.formatted(createCustomer(tenant, "Design Studio").getId());
        String created = mvc.perform(post(BASE).header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String url = BASE + "/" + mapper.readTree(created).at("/data/id").asText();

        mvc.perform(get(url).header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.lineItems[0].description").value("Design"))
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.amountDue").value("100.00"))
                .andExpect(jsonPath("$.data.overpayment").isString())
                .andExpect(jsonPath("$.data.creditedAmount").isString());
        String sent = mvc.perform(post(url + "/send").header("Authorization", bearer)
                        .header("X-Draft-Revision", mapper.readTree(created).at("/data/draftRevision").asText())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"skipEmail\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.lineItems[0].description").value("Design"))
                .andReturn().getResponse().getContentAsString();
        mvc.perform(get(url).header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("SENT"))
                .andExpect(jsonPath("$.data.lineItems[0].description").value("Design"));
        String token = mapper.readTree(sent).at("/data/publicToken").asText();
        mvc.perform(get(BASE).header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].amountDue").value("100.00"))
                .andExpect(jsonPath("$.data.content[0].overpayment").isString())
                .andExpect(jsonPath("$.data.content[0].creditedAmount").isString());
        mvc.perform(get("/api/v1/public/invoices/{token}", token))
                .andExpect(jsonPath("$.data.draftRevision").doesNotExist())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("VIEWED"))
                .andExpect(jsonPath("$.data.amountDue").value("100.00"))
                .andExpect(jsonPath("$.data.overpayment").isString())
                .andExpect(jsonPath("$.data.creditedAmount").isString());
    }
}

package com.invoicebuilder.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.invoicebuilder.auth.jwt.JwtService;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.user.AppUser;
import com.invoicebuilder.user.AppUserRepository;
import com.invoicebuilder.user.Role;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
abstract class DraftHttpBase extends IntegrationTestBase {
    static final String BASE = "/api/v1/invoices";
    static final String REVISION = "X-Draft-Revision";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired AppUserRepository users;
    @Autowired JwtService jwt;
    @Autowired JdbcTemplate jdbc;

    Tenant tenant;
    String bearer;
    UUID customerId;
    UUID id;
    String path;

    @BeforeEach
    void newDraft() {
        tenant = createTenant();
        bearer = ownerToken(tenant);
        var customer = createCustomer(tenant, "Draft customer");
        customerId = customer.getId();
        id = createDocument(tenant, customer, DocType.INVOICE, "50", InvoiceStatus.DRAFT).getId();
        path = BASE + "/" + id;
    }

    String ownerToken(Tenant account) {
        AppUser user = new AppUser();
        user.setEmail(UUID.randomUUID() + "@example.test");
        user.setFullName("Draft owner");
        user.setTenantId(account.getId());
        user.setRole(Role.OWNER);
        return "Bearer " + jwt.generateAccessToken(users.save(user));
    }

    String body(String description, String price) {
        return """
                {"customerId":"%s","currency":"EUR","issueDate":"2026-02-01","dueDate":"2026-02-20",
                 "lineItems":[{"description":"%s","quantity":"2","unitPrice":"%s","taxRate":"19"},
                              {"description":"%s extra","quantity":"1","unitPrice":"0"}]}
                """.formatted(customerId, description, price, description);
    }

    MockHttpServletRequestBuilder replace(String description, String price, String revision) {
        return put(path).header("Authorization", bearer).header(REVISION, revision)
                .contentType(MediaType.APPLICATION_JSON).content(body(description, price));
    }

    JsonNode data(MvcResult result) throws Exception {
        return mapper.readTree(result.getResponse().getContentAsByteArray()).path("data");
    }

    JsonNode read() throws Exception {
        return data(mvc.perform(get(path).header("Authorization", bearer)).andExpect(status().isOk()).andReturn());
    }

    int updates() {
        return jdbc.queryForObject("""
                select count(*) from audit_log where tenant_id=? and entity_id=? and action='UPDATE'
                """, Integer.class, tenant.getId(), id);
    }
}

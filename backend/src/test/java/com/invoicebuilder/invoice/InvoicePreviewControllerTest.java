package com.invoicebuilder.invoice;

import com.invoicebuilder.tenant.TenantContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class InvoicePreviewControllerTest {
    private static final String PATH = "/api/v1/invoices/preview-totals";
    private static final String ITEM = """
            {"description":"micro","quantity":"1","unitPrice":"0.05","taxRate":"10"}
            """;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        TenantContext.set(UUID.randomUUID());
        mvc = MockMvcBuilders.standaloneSetup(new InvoicePreviewController(new InvoiceCalculator())).build();
    }

    @AfterEach
    void clear() {
        TenantContext.clear();
    }

    @Test
    void roundsTaxPerLineAndIgnoresSubmittedTotal() throws Exception {
        mvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"lineItems":[%s,%s],"total":"9999"}
                                """.formatted(ITEM, ITEM)))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"data":{"subtotal":"0.10","taxTotal":"0.02","discountAmount":"0.00","total":"0.12"}}
                        """));
    }

    @Test
    void zeroFloorPreservesSignedSubtotalsAndTheInvoiceDiscount() throws Exception {
        mvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"lineItems":[%s,{"description":"adjustment","quantity":"1.000",
                                  "unitPrice":"-0.15","taxRate":"10.00"}],"discountAmount":"1.00"}
                                """.formatted(ITEM)))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"data":{"subtotal":"-0.10","taxTotal":"-0.01","discountAmount":"1.00","total":"0.00"}}
                        """));
    }

    @Test
    void largestStorableTotalIncludesTheLastCent() throws Exception {
        mvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"lineItems":[{"description":"maximum","quantity":"1.000",
                                  "unitPrice":"9999999999999.99","taxRate":"0.00"}]}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value("9999999999999.99"));
    }

    @Test
    void rejectsInvalidItemsAndDiscountPrecision() throws Exception {
        for (String json : new String[]{"{}", "{\"lineItems\":[null]}", "{\"lineItems\":[{}]}",
                "{\"lineItems\":[" + ITEM + "],\"discountAmount\":\"1.001\"}"}) {
            mvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON).content(json))
                    .andExpect(status().isBadRequest());
        }
    }
}

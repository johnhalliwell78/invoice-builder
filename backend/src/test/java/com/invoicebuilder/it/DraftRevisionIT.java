package com.invoicebuilder.it;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;

import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class DraftRevisionIT extends DraftHttpBase {
    @Test
    void productSuggestionsUseOnlyTheCurrentTenantsActiveCatalog() throws Exception {
        String products = "/api/v1/products";
        String suggestions = products + "/suggestions";
        String other = ownerToken(createTenant());
        for (String name : java.util.List.of("Design", "Design archived", "Design foreign")) {
            mvc.perform(post(products).header("Authorization", name.endsWith("foreign") ? other : bearer)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                    {"name":"%s","unitPrice":1,"active":%s}
                                    """.formatted(name, !name.endsWith("archived"))))
                    .andExpect(status().isCreated());
        }
        mvc.perform(post(suggestions).header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"query\":\"Design\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].name").value("Design"))
                .andExpect(jsonPath("$.data.size").value(8));
        mvc.perform(post(suggestions).header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"query\":\" \"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void aRemovedCustomerDoesNotDeleteTheDraftOrConsumeItsRevision() throws Exception {
        mvc.perform(delete("/api/v1/customers/" + customerId).header("Authorization", bearer))
                .andExpect(status().isNoContent());
        mvc.perform(replace("Mine", "20", "0")).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("CUSTOMER_NOT_FOUND"));
        assertThat(read().path("draftRevision").asText()).isEqualTo("0");
        customerId = createCustomer(tenant, "Replacement").getId();
        mvc.perform(replace("Mine", "20", "0")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.draftRevision").value("1"));
    }

    @Test
    void staleWriterLosesAndCannotEraseANewerPrice() throws Exception {
        mvc.perform(replace("Corrected", "60", "0")).andExpect(status().isOk());
        mvc.perform(replace("Old price", "50", "0")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DRAFT_REVISION_CONFLICT"))
                .andExpect(jsonPath("$.data").doesNotExist());
        assertThat(read().path("total").decimalValue()).isEqualByComparingTo("142.80");
        assertThat(updates()).isOne();
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void competingReplacementsWithOneBaseHaveExactlyOneWinner(boolean sameTotal) throws Exception {
        var start = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var calls = java.util.stream.Stream.of("61", "62").map(price -> pool.submit(() -> {
                String revision = read().path("draftRevision").asText();
                start.await(10, TimeUnit.SECONDS);
                return mvc.perform(replace(price, sameTotal ? "61" : price, revision)).andReturn().getResponse().getStatus();
            })).toList();
            assertThat(java.util.List.of(calls.getFirst().get(15, TimeUnit.SECONDS),
                    calls.getLast().get(15, TimeUnit.SECONDS))).containsExactlyInAnyOrder(200, 409);
        }
        assertThat(updates()).isOne();
        var detail = read();
        assertThat(detail.path("draftRevision").asText()).isEqualTo("1");
        var price = detail.at("/lineItems/0/description").asText();
        assertThat(price).isIn("61", "62");
        assertThat(detail.at("/lineItems/0/unitPrice").decimalValue()).isEqualByComparingTo(sameTotal ? "61" : price);
    }

    @ParameterizedTest
    @CsvSource({
            "en, Copy your unsaved changes, reload",
            "de, Sichere deine ungespeicherten Änderungen, neu lädst",
            "fr, Copiez vos modifications, recharger"
    })
    void warnsOlderTabsBeforeReloading(String language, String copy, String reload) throws Exception {
        var response = mvc.perform(put(path).header("Authorization", bearer)
                        .header("Accept-Language", language)
                        .contentType(MediaType.APPLICATION_JSON).content(body("Unsaved", "20")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_DRAFT_REVISION")).andReturn();
        String detail = mapper.readTree(response.getResponse().getContentAsByteArray()).path("detail").asText();
        assertThat(detail).containsSubsequence(copy, reload, REVISION);
        assertThat(read().path("draftRevision").asText()).isEqualTo("0");
        assertThat(updates()).isZero();
    }

    @Test
    void requireOneCanonicalRevisionIncludingWhenIssuedByAnApiKey() throws Exception {
        var request = put(path).header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON).content(body("Test", "20"));
        mvc.perform(request).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_DRAFT_REVISION"));
        for (String value : new String[]{"", "+1", "-1", "01", "0,0", "0.0", " 0 ", "9".repeat(19), "１２"}) {
            mvc.perform(replace("Test", "20", value)).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_DRAFT_REVISION"));
        }
        mvc.perform(replace("Test", "20", "0").header(REVISION, "0")).andExpect(status().isBadRequest());
        assertThat(updates()).isZero();
        String key = data(mvc.perform(post("/api/v1/api-keys").header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Fixture\",\"role\":\"MEMBER\"}"))
                .andExpect(status().isCreated()).andReturn()).path("secret").asText();
        mvc.perform(put(path).header("X-API-Key", key).header(REVISION, "0")
                        .contentType(MediaType.APPLICATION_JSON).content(body("Key", "20")))
                .andExpect(status().isOk());
        mvc.perform(put(path).header("X-API-Key", key).header(REVISION, "0")
                        .contentType(MediaType.APPLICATION_JSON).content(body("Key", "20")))
                .andExpect(status().isConflict());
    }

    @Test
    void hidesForeignIdsAndRejectsExhaustionWithoutWrapping() throws Exception {
        mvc.perform(put(path).header("Authorization", ownerToken(createTenant())).header(REVISION, "9")
                        .contentType(MediaType.APPLICATION_JSON).content(body("Other", "20")))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("INVOICE_NOT_FOUND"));
        jdbc.update("update invoice set draft_revision=? where tenant_id=? and id=?", Long.MAX_VALUE - 1, tenant.getId(), id);
        mvc.perform(replace("Last", "20", Long.toString(Long.MAX_VALUE - 1)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.draftRevision").value(Long.toString(Long.MAX_VALUE)));
        mvc.perform(replace("Never", "30", Long.toString(Long.MAX_VALUE))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DRAFT_REVISION_EXHAUSTED"));
        assertThat(updates()).isOne();
        assertThat(read().at("/lineItems/0/description").asText()).isEqualTo("Last");
    }

    @Test
    void acceptsRevisionOnBrowserPreflight() throws Exception {
        mvc.perform(options(path).header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "PUT")
                        .header("Access-Control-Request-Headers", REVISION))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Headers", REVISION));
    }

    @Test
    void everyReplacementAdvancesEvenWithoutAChangeToTotals() throws Exception {
        assertThat(read().get("draftRevision")).isEqualTo(mapper.getNodeFactory().textNode("0"));
        for (int i = 0; i < 3; i++) {
            String description = i == 0 ? "Design" : "New description";
            mvc.perform(replace(description, "60", Integer.toString(i)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.draftRevision").value(Integer.toString(i + 1)));
            var current = read();
            assertThat(current.path("draftRevision").asText()).isEqualTo(Integer.toString(i + 1));
            assertThat(current.path("total").decimalValue()).isEqualByComparingTo("142.80");
            assertThat(current.at("/lineItems/0/description").asText()).isEqualTo(description);
        }
        assertThat(updates()).isEqualTo(3);
        mvc.perform(post(path + "/duplicate").header("Authorization", bearer))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.draftRevision").value("0"))
                .andExpect(jsonPath("$.data.lineItems[0].description").value("New description"));
    }

    @Test
    void detailDoesNotCombineOldRevisionsWithNewlyReplacedLines() throws Exception {
        var barrier = new CyclicBarrier(2);
        try (var pool = Executors.newSingleThreadExecutor()) {
            var writer = pool.submit(() -> {
                for (int change = 1; change <= 12; change++) {
                    barrier.await(10, TimeUnit.SECONDS);
                    mvc.perform(replace("Line " + change, "60", Integer.toString(change - 1)))
                            .andExpect(status().isOk());
                }
                return true;
            });
            for (int change = 1; change <= 12; change++) {
                barrier.await(10, TimeUnit.SECONDS);
                var detail = read();
                int revision = detail.path("draftRevision").asInt(-1);
                assertThat(revision).isIn(change - 1, change);
                assertThat(detail.at("/lineItems/0/description").asText())
                        .isEqualTo(revision == 0 ? "IT line" : "Line " + revision);
                assertThat(detail.path("lineItems").size()).isEqualTo(revision == 0 ? 1 : 2);
                if (revision > 0) {
                    assertThat(detail.at("/lineItems/0/sortOrder").asInt()).isZero();
                    assertThat(detail.at("/lineItems/1/sortOrder").asInt()).isOne();
                    assertThat(detail.at("/lineItems/1/description").asText()).isEqualTo("Line " + revision + " extra");
                }
                assertThat(detail.path("total").decimalValue()).isEqualByComparingTo(revision == 0 ? "50" : "142.80");
            }
            assertThat(writer.get(10, TimeUnit.SECONDS)).isTrue();
            var snapshot = invoiceRepository.findDetail(id, tenant.getId()).orElseThrow();
            assertThat(org.hibernate.Hibernate.isInitialized(snapshot.getLineItems())).isTrue();
        }
    }

    @Test
    void failedReplacementDoesNotConsumeARevision() throws Exception {
        mvc.perform(replace("Invalid", "9999999999999.99", "0")).andExpect(status().isBadRequest());
        assertThat(read().path("draftRevision").asText()).isEqualTo("0");
        assertThat(read().at("/lineItems/0/description").asText()).isEqualTo("IT line");
        assertThat(updates()).isZero();
    }
}

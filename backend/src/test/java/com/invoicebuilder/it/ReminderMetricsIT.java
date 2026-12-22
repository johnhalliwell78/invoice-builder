package com.invoicebuilder.it;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.invoicebuilder.auth.jwt.JwtService;
import com.invoicebuilder.invoice.DocType;
import com.invoicebuilder.invoice.InvoiceStatus;
import com.invoicebuilder.invoice.reminder.ReminderMetrics;
import com.invoicebuilder.user.AppUser;
import com.invoicebuilder.user.AppUserRepository;
import com.invoicebuilder.user.Role;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalManagementPort;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "management.server.port=0")
@ActiveProfiles("observability")
@AutoConfigureObservability
class ReminderMetricsIT extends IntegrationTestBase {
    private static final String SECRET = UUID.randomUUID().toString();
    private static final String SCRAPE = "/actuator/prometheus";

    @DynamicPropertySource
    static void credentials(DynamicPropertyRegistry registry) {
        registry.add("reminder.scrape.secret", () -> SECRET);
    }

    @LocalServerPort int appPort;
    @LocalManagementPort int managementPort;
    @Autowired TestRestTemplate http;
    @Autowired AppUserRepository users;
    @Autowired JwtService jwt;
    @Autowired ObjectMapper mapper;
    @Autowired JdbcTemplate jdbc;

    @Test
    @Transactional
    void newRegistryReadsPendingAgeAndTerminalCountsFromPostgres() {
        var tenant = createTenant();
        var invoice = createDocument(tenant, createCustomer(tenant, "Metric Fixture"),
                DocType.INVOICE, "10.00", InvoiceStatus.OVERDUE);
        invoiceRepository.flush();
        var before = readGauges();
        var id = UUID.randomUUID();
        jdbc.update("""
                insert into reminder_job (id, tenant_id, invoice_id, due_date, kind, next_attempt_at)
                values (?, ?, ?, ?, 'AUTO_OVERDUE', current_timestamp + interval '1 hour')
                """, id, tenant.getId(), invoice.getId(), invoice.getDueDate());
        assertThat(readGauges()).isEqualTo(new Gauges(before.pending() + 1, before.unknown(), before.age()));
        jdbc.update("""
                update reminder_job set next_attempt_at = current_timestamp - interval '90 seconds'
                where tenant_id = ? and id = ?
                """, tenant.getId(), id);
        assertThat(readGauges().age()).isEqualTo(Math.max(before.age(), 90));
        jdbc.update("update reminder_job set state = 'UNKNOWN' where tenant_id = ? and id = ?",
                tenant.getId(), id);
        assertThat(readGauges()).isEqualTo(new Gauges(before.pending(), before.unknown() + 1, before.age()));
    }

    private record Gauges(double pending, double unknown, double age) {}

    private Gauges readGauges() {
        var registry = new SimpleMeterRegistry();
        new ReminderMetrics(jdbc, registry);
        return new Gauges(registry.get("reminder.jobs").tag("state", "PENDING").gauge().value(),
                registry.get("reminder.jobs").tag("state", "UNKNOWN").gauge().value(),
                registry.get("reminder.oldest.due.seconds").gauge().value());
    }

    @Test
    void onlyPrivateScraperCanReadMetricsAndApplicationProbeSurvives() throws Exception {
        assertThat(managementPort).isNotEqualTo(appPort);
        for (String probe : new String[]{"readiness", "liveness"}) {
            var response = http.getForEntity("/actuator/health/" + probe, String.class);
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(mapper.readTree(response.getBody()).get("status").textValue()).isEqualTo("UP");
        }

        var owner = new AppUser();
        owner.setEmail(UUID.randomUUID() + "@example.test");
        owner.setFullName("Test Owner");
        owner.setTenantId(createTenant().getId());
        owner.setRole(Role.OWNER);
        var bearer = new HttpHeaders();
        bearer.setBearerAuth(jwt.generateAccessToken(users.save(owner)));
        var created = http.postForEntity("/api/v1/api-keys",
                new HttpEntity<>(Map.of("name", "Test API", "role", "ADMIN"), bearer), String.class);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        var key = new HttpHeaders();
        key.set("X-API-Key", mapper.readTree(created.getBody()).at("/data/secret").textValue());
        assertThat(http.exchange("/api/v1/api-keys", HttpMethod.GET, new HttpEntity<>(key),
                String.class).getStatusCode()).isEqualTo(HttpStatus.OK);

        String internal = "http://127.0.0.1:" + managementPort + SCRAPE;
        for (var headers : new HttpHeaders[]{new HttpHeaders(), bearer, key}) {
            for (String path : new String[]{SCRAPE, "/actuator/metrics", internal}) {
                var response = http.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), String.class);
                assertThat(response.getStatusCode()).as(path)
                        .isIn(HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN);
            }
        }
        var scraper = http.withBasicAuth("prometheus", SECRET);
        assertThat(scraper.getForEntity(SCRAPE, String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(scraper.getForEntity("/api/v1/api-keys", String.class).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(http.withBasicAuth("prometheus", "wrong").getForEntity(internal, String.class)
                .getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        var result = scraper.getForEntity(internal, String.class);
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(result.getBody()).contains("reminder_jobs{state=\"UNKNOWN\"}")
                .doesNotContain(owner.getEmail(), owner.getTenantId().toString(), SECRET, "http_server_requests");
        assertThat(result.getBody().lines().filter(line -> !line.startsWith("#") && !line.isBlank()))
                .allMatch(line -> line.startsWith("reminder_"));
    }
}

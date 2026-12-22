package com.invoicebuilder.it;

import com.invoicebuilder.auth.AuthService;
import com.invoicebuilder.auth.RefreshTokenService;
import com.invoicebuilder.auth.jwt.JwtService;
import com.invoicebuilder.common.exception.AppException;
import com.invoicebuilder.common.exception.ErrorCode;
import com.invoicebuilder.user.AppUser;
import com.invoicebuilder.user.AppUserRepository;
import com.invoicebuilder.user.Role;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
class RefreshRotationIT extends IntegrationTestBase {

    @Autowired private AppUserRepository users;
    @Autowired private AuthService auth;
    @Autowired private RefreshTokenService tokens;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate transaction;
    @Autowired private MockMvc mvc;
    @Autowired private JwtService jwt;

    @ParameterizedTest
    @ValueSource(strings = {"logout", "refresh"})
    void staleTabCannotChangeAnotherAccountsCookie(String action) throws Exception {
        AppUser earlier = createOwner();
        AppUser current = createOwner();
        String cookie = tokens.issue(current.getId()).rawToken();

        mvc.perform(post("/api/v1/auth/" + action)
                        .header("Authorization", "Bearer " + jwt.generateAccessToken(earlier))
                        .header("X-Session-User", earlier.getId().toString())
                        .cookie(new Cookie("ib_refresh", cookie)))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist("Set-Cookie"));
        assertThat(refresh(cookie)).isOne();
    }

    private AppUser createOwner() {
        AppUser owner = new AppUser();
        owner.setTenantId(createTenant().getId());
        owner.setRole(Role.OWNER);
        owner.setEmail(UUID.randomUUID() + "@example.test");
        owner.setFullName("Cookie owner");
        return users.save(owner);
    }

    @Test
    void simultaneousRefreshRequestsConsumeTheCookieOnce() throws Exception {
        UUID userId = createOwner().getId();
        String cookie = tokens.issue(userId).rawToken();

        try (var workers = Executors.newFixedThreadPool(2)) {
            var requests = transaction.execute(status -> {
                jdbc.queryForObject("select id from refresh_token where user_id = ? for update", UUID.class, userId);
                var first = workers.submit(() -> refresh(cookie));
                var second = workers.submit(() -> refresh(cookie));
                // Hold both transactions at their first lock, before either can commit.
                await().atMost(Duration.ofSeconds(10)).until(() -> jdbc.queryForObject("""
                        select count(*) from pg_stat_activity where datname = current_database()
                        and wait_event_type = 'Lock' and query like '%refresh_token%'
                        """, Integer.class) >= 2);
                return List.of(first, second);
            });
            assertThat(requests.get(0).get(10, TimeUnit.SECONDS) + requests.get(1).get(10, TimeUnit.SECONDS))
                    .isEqualTo(1);
            assertThat(jdbc.queryForObject("select count(*) from refresh_token where user_id = ? and revoked_at is null",
                    Integer.class, userId)).isOne();
        }
    }

    private int refresh(String cookie) {
        try {
            auth.refresh(cookie, null);
            return 1;
        } catch (AppException error) {
            assertThat(error.errorCode()).isEqualTo(ErrorCode.REFRESH_TOKEN_INVALID);
            return 0;
        }
    }
}

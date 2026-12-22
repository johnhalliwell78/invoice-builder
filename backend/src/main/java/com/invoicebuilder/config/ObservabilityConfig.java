package com.invoicebuilder.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
@Profile("observability")
public class ObservabilityConfig implements WebMvcConfigurer {
    @Bean
    @Order(1)
    SecurityFilterChain scrape(HttpSecurity http, Environment environment, PasswordEncoder encoder,
                               @Value("${reminder.scrape.secret}") String secret) throws Exception {
        if (secret.strip().length() < 32) {
            throw new IllegalArgumentException("A dedicated scrape secret of at least 32 characters is required");
        }
        var user = User.withUsername("prometheus").password(encoder.encode(secret.strip())).roles("SCRAPE").build();
        var provider = new DaoAuthenticationProvider();
        provider.setUserDetailsService(new InMemoryUserDetailsManager(user));
        provider.setPasswordEncoder(encoder);

        // Match the real connector, independently of Host and forwarded headers.
        return http.securityMatcher(request ->
                        request.getLocalPort() == environment.getProperty("local.management.port", Integer.class, -1)
                        && request.getLocalPort() != environment.getProperty("local.server.port", Integer.class, -1))
                .authenticationManager(new ProviderManager(provider))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .httpBasic(Customizer.withDefaults())
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(new AntPathRequestMatcher("/actuator/prometheus", "GET")).hasRole("SCRAPE")
                        .anyRequest().denyAll())
                .build();
    }

    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        // Boot moves Actuator off the app connector. Keep the Dockerfile probe on its original URL.
        registry.addViewController("/actuator/health/readiness").setViewName("forward:/readyz");
        registry.addViewController("/actuator/health/liveness").setViewName("forward:/livez");
    }
}

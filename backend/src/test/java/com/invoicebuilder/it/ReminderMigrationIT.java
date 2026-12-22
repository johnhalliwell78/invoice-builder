package com.invoicebuilder.it;

import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.jdbc.DataSourceProperties;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.DriverManager;

import static org.assertj.core.api.Assertions.assertThat;

class ReminderMigrationIT extends IntegrationTestBase {
    @Autowired private DataSourceProperties dataSource;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void upgradingAPopulatedPhaseFourDatabaseDoesNotBackfillOverdueDocuments() throws Exception {
        jdbc.execute("create schema reminder_upgrade");
        // Never return a connection with an altered search_path to the application's pool.
        try (var connection = DriverManager.getConnection(
                dataSource.getUrl(), dataSource.getUsername(), dataSource.getPassword())) {
            connection.setSchema("reminder_upgrade");
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml",
                    new ClassLoaderResourceAccessor(), new JdbcConnection(connection))) {
                // Phase 4 applied the 24 changes from 0000 through 0023.
                migrations.update(24, new Contexts(), new LabelExpression());
                assertThat(jdbc.queryForObject("""
                        select count(*) from reminder_upgrade.databasechangelog
                        where id = '0023-create-webhook'
                        """, Integer.class)).isOne();
                jdbc.update("insert into reminder_upgrade.tenant (name, slug) values ('Test', 'test')");
                jdbc.update("""
                        insert into reminder_upgrade.customer (name, tenant_id)
                        select 'Customer', id from reminder_upgrade.tenant
                        """);
                jdbc.update("""
                        insert into reminder_upgrade.invoice
                            (tenant_id, customer_id, invoice_number, status, currency, total, issue_date, due_date)
                        select tenant_id, id, 'INV-001', 'OVERDUE', 'EUR', 20, '2026-11-01', '2026-11-30'
                        from reminder_upgrade.customer
                        """);
                migrations.update(new Contexts(), new LabelExpression());
                assertThat(jdbc.queryForObject("select status from reminder_upgrade.invoice", String.class))
                        .isEqualTo("OVERDUE");
                assertThat(jdbc.queryForObject("select count(*) from reminder_upgrade.reminder_job", Integer.class))
                        .isZero();
            }
        } finally {
            jdbc.execute("drop schema reminder_upgrade cascade");
        }
    }
}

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

class DraftMigrationIT extends IntegrationTestBase {
    @Autowired private DataSourceProperties dataSource;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void populatedPreRevisionDatabaseRetainsDraftsAtZero() throws Exception {
        jdbc.execute("create schema draft_upgrade");
        // Never return a connection with an altered search_path to the application's pool.
        try (var connection = DriverManager.getConnection(
                dataSource.getUrl(), dataSource.getUsername(), dataSource.getPassword())) {
            connection.setSchema("draft_upgrade");
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml",
                    new ClassLoaderResourceAccessor(), new JdbcConnection(connection))) {
                // Start at the end of Phase 6.
                migrations.update(25, new Contexts(), new LabelExpression());
                assertThat(jdbc.queryForObject("""
                        select count(*) from draft_upgrade.databasechangelog
                        where id = '0024-reminder-outbox'
                        """, Integer.class)).isOne();
                jdbc.update("insert into draft_upgrade.tenant (name, slug) values ('Test', 'test')");
                jdbc.update("""
                        insert into draft_upgrade.customer (name, tenant_id)
                        select 'Customer', id from draft_upgrade.tenant
                        """);
                jdbc.update("""
                        insert into draft_upgrade.invoice
                            (tenant_id, customer_id, invoice_number, status, currency, total, issue_date, due_date)
                        select tenant_id, id, 'INV-001', 'DRAFT', 'EUR', 20, '2026-11-01', '2026-11-30'
                        from draft_upgrade.customer
                        """);
                jdbc.update("""
                        insert into draft_upgrade.invoice
                            (tenant_id, customer_id, invoice_number, status, currency, total, issue_date, due_date)
                        select tenant_id, id, 'INV-002', 'SENT', 'EUR', 30, '2026-11-01', '2026-11-30'
                        from draft_upgrade.customer
                        """);
                migrations.update(new Contexts(), new LabelExpression());
                assertThat(jdbc.queryForList("""
                        select status from draft_upgrade.invoice where draft_revision=0 order by invoice_number
                        """, String.class)).containsExactly("DRAFT", "SENT");
            }
        } finally {
            jdbc.execute("drop schema draft_upgrade cascade");
        }
    }
}

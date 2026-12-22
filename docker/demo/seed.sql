-- This script only runs against the disposable database in compose.demo.yml.
-- The token is a fixed public route, never a secret or an account credential.
DO $seed$
DECLARE
    fixture_tenant CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
    recipient CONSTANT uuid := '00000000-0000-4000-8000-000000000002';
    bill CONSTANT uuid := '00000000-0000-4000-8000-000000000003';
    credit CONSTANT uuid := '00000000-0000-4000-8000-000000000004';
BEGIN
    IF current_database() <> 'invoice_demo' OR current_user <> 'demo_owner' THEN
        RAISE EXCEPTION 'Refusing to seed outside the demo database';
    END IF;
    PERFORM pg_advisory_xact_lock(231262);
    IF EXISTS (SELECT FROM tenant WHERE id <> fixture_tenant OR slug <> 'synthetic-example')
        OR EXISTS (SELECT FROM app_user)
        OR EXISTS (SELECT FROM api_key)
        OR EXISTS (SELECT FROM webhook_endpoint)
        OR EXISTS (SELECT FROM payment)
        OR EXISTS (SELECT FROM customer WHERE id <> recipient OR tenant_id <> fixture_tenant)
        OR EXISTS (SELECT FROM invoice WHERE id NOT IN (bill, credit) OR tenant_id <> fixture_tenant)
    THEN
        RAISE EXCEPTION 'Unexpected data in demo database, reset cancelled';
    END IF;

    -- Replace only these fixed fixture rows in one transaction. Foreign keys
    -- to unexpected data fail closed instead of cascading to unrelated rows.
    DELETE FROM invoice_line_item WHERE invoice_id IN (bill, credit);
    DELETE FROM invoice WHERE tenant_id = fixture_tenant AND id IN (bill, credit);
    DELETE FROM customer WHERE tenant_id = fixture_tenant AND id = recipient;
    DELETE FROM tenant WHERE id = fixture_tenant AND slug = 'synthetic-example';

    INSERT INTO tenant (id, name, slug, default_currency, next_invoice_number, next_credit_note_number)
        VALUES (fixture_tenant, 'Northwind Studio · Demo', 'synthetic-example', 'EUR', 2, 2);
    INSERT INTO customer (id, tenant_id, name)
        VALUES (recipient, fixture_tenant, 'Example Customer');
    -- VIEWED skips the first-view transition and its notification side effects.
    INSERT INTO invoice (id, tenant_id, customer_id, invoice_number, doc_type, status, currency,
                         subtotal, total, credited_amount, issue_date, due_date, sent_at, viewed_at,
                         public_token, notes)
        VALUES (bill, fixture_tenant, recipient, 'DEMO-001', 'INVOICE', 'VIEWED', 'EUR',
                100, 100, 20, CURRENT_DATE, CURRENT_DATE + 30, now(), now(),
                'example-eur-100', 'Read-only example with fictional data. No payment will be collected.');
    INSERT INTO invoice (id, tenant_id, customer_id, invoice_number, doc_type, status, currency,
                         subtotal, total, issue_date, due_date, sent_at, credited_invoice_id)
        VALUES (credit, fixture_tenant, recipient, 'CN-DEMO-001', 'CREDIT_NOTE', 'SENT', 'EUR',
                20, 20, CURRENT_DATE, CURRENT_DATE + 30, now(), bill);
    INSERT INTO invoice_line_item (invoice_id, description, quantity, unit_price, amount)
        VALUES (bill, 'Design review', 2, 50, 100),
               (credit, 'Courtesy credit', 1, 20, 20);
END
$seed$;

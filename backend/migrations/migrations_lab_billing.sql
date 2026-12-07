-- Lab & Diagnostics billing (billing only): the tests written on a LAB invoice.
-- The invoice itself (module 'LAB') and its payments live in invoices / invoice_payments,
-- so they show in Bills & Payments, Patient Journey and the revenue reports.
CREATE TABLE IF NOT EXISTS lab_bill_items (
    id SERIAL PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    test_name TEXT NOT NULL,
    amount NUMERIC NOT NULL CHECK (amount >= 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_lab_bill_items_invoice ON lab_bill_items(invoice_id);

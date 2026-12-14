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

-- History of edited lab / service bills so the Revenue Dashboard can display
-- which service replaced which, the old/new amounts, and the patient.
CREATE TABLE IF NOT EXISTS bill_revisions (
    id SERIAL PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    invoice_no TEXT NOT NULL,
    hospital_id INTEGER NOT NULL DEFAULT 1,
    patient_id TEXT,
    patient_name TEXT,
    module TEXT NOT NULL DEFAULT 'LAB',
    old_services TEXT NOT NULL DEFAULT '',
    new_services TEXT NOT NULL DEFAULT '',
    old_items_json TEXT NOT NULL DEFAULT '[]',
    new_items_json TEXT NOT NULL DEFAULT '[]',
    old_total NUMERIC NOT NULL DEFAULT 0,
    new_total NUMERIC NOT NULL DEFAULT 0,
    old_paid NUMERIC NOT NULL DEFAULT 0,
    new_paid NUMERIC NOT NULL DEFAULT 0,
    amount_diff NUMERIC NOT NULL DEFAULT 0,
    reason TEXT,
    edited_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_bill_revisions_invoice ON bill_revisions(invoice_id);
CREATE INDEX IF NOT EXISTS idx_bill_revisions_created ON bill_revisions(created_at DESC);

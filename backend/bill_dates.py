"""Move a bill to another calendar date everywhere it is recorded (keeps each row's time of day)."""
from datetime import date, datetime


def parse_bill_date(raw):
    """'YYYY-MM-DD' -> date, or None when empty. Raises ValueError for bad / future dates."""
    raw = str(raw or "").strip()[:10]
    if not raw:
        return None
    try:
        d = datetime.strptime(raw, "%Y-%m-%d").date()
    except ValueError:
        raise ValueError("Bill date is invalid.")
    if d > datetime.now().date():
        raise ValueError("Bill date cannot be in the future.")
    return d


def move_invoice_date(cur, invoice_id, invoice_no, new_date):
    """Re-date the invoice and every child record (payments, receipts, ledger, sales, dispense, lab rows)."""
    d = new_date.isoformat() if isinstance(new_date, date) else str(new_date)[:10]
    inv = int(invoice_id)
    shift = "CAST(? AS date) + CAST({col} AS time)"

    def upd(table, col, where, params):
        cur.execute(f"UPDATE {table} SET {col} = {shift.format(col=col)} WHERE {where}", (d, *params))

    # Receipts that cover only this bill move with it; shared multi-bill receipts stay put.
    cur.execute(
        """
        SELECT DISTINCT ip.canonical_receipt_id AS rid FROM invoice_payments ip
        WHERE ip.invoice_id = ? AND ip.canonical_receipt_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM receipt_invoice_allocations a WHERE a.receipt_id = ip.canonical_receipt_id AND a.invoice_id <> ?)
        """,
        (inv, inv),
    )
    rids = [r["rid"] for r in cur.fetchall()]
    if rids:
        upd("financial_receipts", "created_at", "id = ANY(?)", (rids,))
        upd("receipt_payment_lines", "created_at", "receipt_id = ANY(?)", (rids,))
        upd("receipt_invoice_allocations", "created_at", "receipt_id = ANY(?)", (rids,))

    cur.execute("SELECT id FROM pharmacy_sales WHERE invoice_id = ?", (inv,))
    sale_ids = [r["id"] for r in cur.fetchall()]
    if sale_ids:
        upd("stock_movements", "created_at", "ref_table = 'pharmacy_sales' AND ref_id = ANY(?)", (sale_ids,))

    upd("invoices", "created_at", "id = ?", (inv,))
    upd("invoice_payments", "created_at", "invoice_id = ?", (inv,))
    upd("pharmacy_sales", "sold_at", "invoice_id = ?", (inv,))
    upd("pharmacy_dispense", "created_at", "invoice_id = ?", (inv,))
    upd("financial_ledger", "created_at", "invoice_id = ?", (inv,))
    upd("lab_bill_items", "created_at", "invoice_id = ?", (inv,))
    upd("diagnostics", "created_at", "invoice_no = ?", (invoice_no,))

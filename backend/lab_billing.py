"""Lab & Diagnostics billing (billing only).

Staff write the tests and amounts for a patient, apply an optional discount and collect
the amount in one or more payment modes (cash + UPI, ...). A bill is an ordinary
invoice with module 'LAB' (lq.create_invoice) and its payments are ordinary
invoice_payments rows (lq.record_invoice_payment), so it shows in Bills & Payments,
Patient Journey, the day-close and revenue reports without any special casing.
The test lines are kept in lab_bill_items (migrations/migrations_lab_billing.sql).
"""
from datetime import datetime
import json

import legacy_queries as lq
from legacy_sql import get_connection

PAYMENT_MODES = ("cash", "upi", "card", "bank")
MAX_TESTS = 100
_PAISE = 0.005


def _money(value, label):
    try:
        amount = round(float(value), 2)
    except (TypeError, ValueError):
        raise ValueError(f"{label} must be a number.")
    if amount != amount or amount < 0:
        raise ValueError(f"{label} cannot be negative.")
    return amount


def _clean_items(raw_items):
    items = []
    for i, raw in enumerate(raw_items or []):
        name = " ".join(str((raw or {}).get("test_name") or "").split())
        amount_raw = (raw or {}).get("amount")
        if not name and amount_raw in (None, ""):
            continue  # an empty row left on the form
        if not name:
            raise ValueError(f"Test {i + 1}: enter the test name.")
        if len(name) > 200:
            raise ValueError(f"Test {i + 1}: the test name is too long.")
        amount = _money(amount_raw, f"Amount for {name}")
        if amount <= 0:
            raise ValueError(f"Enter an amount for {name}.")
        items.append({"test_name": name, "amount": amount})
    if not items:
        raise ValueError("Add at least one test with its amount.")
    if len(items) > MAX_TESTS:
        raise ValueError(f"A bill can have at most {MAX_TESTS} tests.")
    return items


def clean_payments(raw_payments, due):
    """Payment lines [{mode, amount, reference}] that together do not exceed what is due."""
    payments = []
    for raw in raw_payments or []:
        amount_raw = (raw or {}).get("amount")
        if amount_raw in (None, "") or float(amount_raw or 0) == 0:
            continue
        mode = str((raw or {}).get("mode") or (raw or {}).get("payment_mode") or "").strip().lower()
        if mode not in PAYMENT_MODES:
            raise ValueError("Choose a payment mode (Cash, UPI, Card or Bank transfer) for every amount.")
        amount = _money(amount_raw, "Payment amount")
        reference = str((raw or {}).get("reference") or "").strip()[:120] or None
        payments.append({"mode": mode, "amount": amount, "reference": reference})
    paid = round(sum(p["amount"] for p in payments), 2)
    if paid > due + _PAISE:
        raise ValueError(f"Payments (₹{paid:,.2f}) are more than the amount due (₹{due:,.2f}).")
    return payments


def _record_payments(db, invoice_id, payments):
    for p in payments:
        lq.record_invoice_payment(db, invoice_id, {
            "amount": p["amount"], "payment_mode": p["mode"], "gateway_ref": p["reference"],
        })


def create_lab_bill(db, payload, username, hospital_id):
    patient_id = str(payload.get("patient_id") or "").strip()
    if not patient_id:
        raise ValueError("Select the patient.")
    patient = lq.get_patient(db, patient_id, hospital_id=hospital_id)
    if not patient:
        raise ValueError(f"UHID {patient_id} is not a registered patient.")
    patient_id = patient["patient_id"]

    bill_type = str(payload.get("bill_type") or "LAB").strip().upper()
    is_services = bill_type == "SERVICES"

    items = _clean_items(payload.get("items"))
    gross = round(sum(it["amount"] for it in items), 2)
    discount, net = lq.apply_percent_discount(gross, payload.get("discount_percent") or 0)
    payments = clean_payments(payload.get("payments"), net)
    doctor = " ".join(str(payload.get("doctor_name") or "").split()) or None

    prefix = "INV-SRV" if is_services else "INV-LAB"
    invoice_no = f"{prefix}-{datetime.now().strftime('%Y%m%d%H%M%S%f')}"
    invoice_id = lq.create_invoice(db, {
        "invoice_no": invoice_no, "patient_id": patient_id,
        "module": "OTHER" if is_services else "LAB",
        "doctor_name": doctor,
        "referral_source": "Service billing" if is_services else "Lab & Diagnostics billing",
        "subtotal": gross, "discount": discount, "tax": 0, "total_amount": net,
        "paid_amount": 0, "payment_status": "due" if net > 0 else "paid",
        "created_by": username, "hospital_id": hospital_id,
    })
    with get_connection(db) as conn:
        cursor = conn.cursor()
        for i, it in enumerate(items):
            cursor.execute(
                "INSERT INTO lab_bill_items (invoice_id, test_name, amount, sort_order) VALUES (?, ?, ?, ?)",
                (invoice_id, it["test_name"], it["amount"], i),
            )
        if not is_services:
            # create_invoice also writes the legacy diagnostics summary row that the revenue
            # reports read; give it the real test names and referring doctor.
            cursor.execute(
                "UPDATE diagnostics SET test_name = ?, doctor_name = COALESCE(?, doctor_name), quantity = ? WHERE invoice_no = ?",
                (", ".join(it["test_name"] for it in items)[:1000], doctor, len(items), invoice_no),
            )
        conn.commit()
    _record_payments(db, invoice_id, payments)
    return invoice_id


def collect_payment(db, invoice_id, payload):
    bill = get_lab_bill(db, invoice_id)
    if not bill:
        raise LookupError("Bill not found.")
    if bill["is_cancelled"]:
        raise ValueError("This bill is cancelled.")
    due = round(float(bill["due_amount"] or 0), 2)
    if due <= 0:
        raise ValueError("This bill is already fully paid.")
    payments = clean_payments(payload.get("payments"), due)
    if not payments:
        raise ValueError("Enter the amount received.")
    _record_payments(db, invoice_id, payments)
    return bill["patient_id"]


def update_lab_bill(db, invoice_id, payload, username, hospital_id):
    """Edit services/tests, amounts, discount, referring doctor, and payments on an existing lab/service bill.

    Removes the older payment rows and inserts the updated ones (preserving the original bill/payment
    date so revenue is adjusted on the same day without double-counting). Records a row in
    bill_revisions so the Revenue Dashboard can display which service replaced which and for which patient.
    """
    existing = get_lab_bill(db, invoice_id)
    if not existing:
        raise LookupError("Bill not found.")
    if existing["is_cancelled"]:
        raise ValueError("Cancelled bills cannot be edited.")

    is_services = str(existing.get("invoice_no") or "").startswith("INV-SRV-")
    items = _clean_items(payload.get("items"))
    gross = round(sum(it["amount"] for it in items), 2)
    discount_pct = float(payload.get("discount_percent") or 0)
    discount, net = lq.apply_percent_discount(gross, discount_pct)
    payments = clean_payments(payload.get("payments"), net)
    paid = round(sum(p["amount"] for p in payments), 2)
    due = round(max(0.0, net - paid), 2)
    doctor = " ".join(str(payload.get("doctor_name") or "").split()) or None
    reason = " ".join(str(payload.get("reason") or "").split())[:500] or None
    new_date = None
    raw_date = str(payload.get("bill_date") or "").strip()[:10]
    if raw_date:
        try:
            new_date = datetime.strptime(raw_date, "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("Bill date is invalid.")
        if new_date > datetime.now().date():
            raise ValueError("Bill date cannot be in the future.")

    if net <= 0:
        status = "paid"
    elif due <= _PAISE:
        status = "paid"
        due = 0.0
    elif paid > 0:
        status = "partial"
    else:
        status = "due"

    primary_mode = payments[0]["mode"] if len(payments) == 1 else ("mixed" if len(payments) > 1 else None)
    old_items = existing.get("items") or []
    old_services = ", ".join(it["test_name"] for it in old_items)
    new_services = ", ".join(it["test_name"] for it in items)
    old_total = round(float(existing.get("total_amount") or 0), 2)
    old_paid = round(float(existing.get("paid_amount") or 0), 2)
    amount_diff = round(net - old_total, 2)
    invoice_no = existing["invoice_no"]
    module = "OTHER" if is_services else "LAB"

    with get_connection(db) as conn:
        cursor = conn.cursor()

        # Preserve original timestamp for replacement payment rows so revenue adjusts on the same day.
        cursor.execute(
            "SELECT id, created_at, receipt_no FROM invoice_payments WHERE invoice_id = ? ORDER BY created_at, id",
            (int(invoice_id),),
        )
        old_pay_rows = [dict(r) for r in cursor.fetchall()]
        old_pay_ids = [r["id"] for r in old_pay_rows]
        if old_pay_ids:
            cursor.execute(
                "SELECT 1 FROM refund_requests WHERE original_payment_id = ANY(?) LIMIT 1",
                (old_pay_ids,),
            )
            if cursor.fetchone():
                raise ValueError("Cannot edit payments on a bill that has a linked refund request.")
        payment_ts = old_pay_rows[0]["created_at"] if old_pay_rows else existing.get("created_at")
        date_changed = False
        if new_date is not None:
            base = existing.get("created_at")
            if isinstance(base, str):
                try:
                    base = datetime.fromisoformat(base)
                except ValueError:
                    base = None
            if base is None or base.date() != new_date:
                date_changed = True
                t = base.time() if base is not None else datetime.now().time()
                payment_ts = datetime.combine(new_date, t)

        # 1. Replace lab_bill_items
        cursor.execute("DELETE FROM lab_bill_items WHERE invoice_id = ?", (int(invoice_id),))
        for i, it in enumerate(items):
            cursor.execute(
                "INSERT INTO lab_bill_items (invoice_id, test_name, amount, sort_order) VALUES (?, ?, ?, ?)",
                (int(invoice_id), it["test_name"], it["amount"], i),
            )

        # 2. Replace invoice_payments so revenue reflects ONLY the new paid amount
        cursor.execute("DELETE FROM invoice_payments WHERE invoice_id = ?", (int(invoice_id),))
        for idx, p in enumerate(payments):
            receipt_no = (old_pay_rows[idx]["receipt_no"] if idx < len(old_pay_rows) else None)
            cursor.execute(
                """
                INSERT INTO invoice_payments
                    (invoice_id, amount, payment_mode, gateway_ref, receipt_no, hospital_id, created_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
                """,
                (
                    int(invoice_id), p["amount"], p["mode"], p["reference"],
                    receipt_no, hospital_id, username, payment_ts,
                ),
            )

        # 3. Update invoice header
        cursor.execute(
            """
            UPDATE invoices
            SET doctor_name = ?,
                subtotal = ?,
                discount = ?,
                total_amount = ?,
                paid_amount = ?,
                due_amount = ?,
                payment_status = ?,
                payment_mode = ?,
                updated_by = ?,
                updated_at = CURRENT_TIMESTAMP,
                version = COALESCE(version, 1) + 1
            WHERE id = ?
            """,
            (doctor, gross, discount, net, paid, due, status, primary_mode, username, int(invoice_id)),
        )

        if date_changed:
            cursor.execute("UPDATE invoices SET created_at = ? WHERE id = ?", (payment_ts, int(invoice_id)))
            if not is_services:
                cursor.execute("UPDATE diagnostics SET created_at = ? WHERE invoice_no = ?", (payment_ts, invoice_no))

        # 4. Keep legacy diagnostics summary row in sync for LAB bills
        if not is_services:
            cursor.execute(
                """
                UPDATE diagnostics
                SET test_name = ?,
                    doctor_name = COALESCE(?, doctor_name),
                    quantity = ?,
                    amount = ?,
                    discount_percentage = ?,
                    discount_amount = ?,
                    paid_amount = ?,
                    due_amount = ?,
                    payment_mode = COALESCE(?, payment_mode),
                    status = ?
                WHERE invoice_no = ?
                """,
                (
                    new_services[:1000], doctor, len(items), net,
                    discount_pct, discount, paid, due, primary_mode,
                    status,
                    invoice_no,
                ),
            )

        # 5. Record revision history for Revenue Dashboard display
        cursor.execute(
            """
            INSERT INTO bill_revisions (
                invoice_id, invoice_no, hospital_id, patient_id, patient_name, module,
                old_services, new_services, old_items_json, new_items_json,
                old_total, new_total, old_paid, new_paid, amount_diff,
                reason, edited_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
            """,
            (
                int(invoice_id), invoice_no, hospital_id,
                existing.get("patient_id"), existing.get("patient_name"), module,
                old_services, new_services,
                json.dumps(old_items), json.dumps(items),
                old_total, net, old_paid, paid, amount_diff,
                reason, username, payment_ts if date_changed else None,
            ),
        )
        conn.commit()
    return {
        "invoice_id": int(invoice_id),
        "invoice_no": invoice_no,
        "patient_id": existing.get("patient_id"),
        "patient_name": existing.get("patient_name"),
        "old_services": old_services,
        "new_services": new_services,
        "old_total": old_total,
        "new_total": net,
        "old_paid": old_paid,
        "new_paid": paid,
        "amount_diff": amount_diff,
        "reason": reason,
    }


def _bill_rows(cursor, where, params, limit=200, bill_type="LAB"):
    bt = str(bill_type or "LAB").strip().upper()
    if bt == "SERVICES":
        mod_filter = "UPPER(COALESCE(i.module, '')) = 'OTHER' AND i.invoice_no LIKE 'INV-SRV-%'"
    elif bt == "ALL":
        mod_filter = "(UPPER(COALESCE(i.module, '')) = 'LAB' OR (UPPER(COALESCE(i.module, '')) = 'OTHER' AND i.invoice_no LIKE 'INV-SRV-%'))"
    else:
        mod_filter = "UPPER(COALESCE(i.module, '')) = 'LAB'"
    cursor.execute(
        f"""
        SELECT i.id, i.invoice_no, i.patient_id, i.doctor_name, i.subtotal, i.discount, i.total_amount,
               i.paid_amount, i.due_amount, i.payment_status, i.created_at, i.created_by,
               COALESCE(i.is_cancelled, FALSE) AS is_cancelled,
               TRIM(CONCAT_WS(' ', p.name, p.middle_name, p.last_name)) AS patient_name,
               p.age, p.gender, p.phone
        FROM invoices i
        LEFT JOIN patients p ON p.patient_id = i.patient_id
        WHERE {mod_filter} AND {where}
        ORDER BY i.created_at DESC
        LIMIT {int(limit)}
        """,
        params,
    )
    bills = [dict(r) for r in cursor.fetchall()]
    if not bills:
        return []
    ids = [b["id"] for b in bills]
    cursor.execute(
        "SELECT invoice_id, test_name, amount FROM lab_bill_items WHERE invoice_id = ANY(?) ORDER BY invoice_id, sort_order, id",
        (ids,),
    )
    items = {}
    for r in cursor.fetchall():
        items.setdefault(r["invoice_id"], []).append({"test_name": r["test_name"], "amount": float(r["amount"] or 0)})
    cursor.execute(
        "SELECT id, invoice_id, amount, payment_mode, gateway_ref, receipt_no, created_at FROM invoice_payments "
        "WHERE invoice_id = ANY(?) ORDER BY created_at, id",
        (ids,),
    )
    pays = {}
    for r in cursor.fetchall():
        pays.setdefault(r["invoice_id"], []).append({
            "id": r["id"], "amount": float(r["amount"] or 0), "mode": (r["payment_mode"] or "").lower(),
            "reference": r["gateway_ref"], "receipt_no": r["receipt_no"] or f"PMT-{r['id']}",
            "created_at": str(r["created_at"]) if r["created_at"] else None,
        })
    revs = {}
    try:
        cursor.execute(
            """
            SELECT invoice_id, old_services, new_services, old_total, new_total,
                   old_paid, new_paid, amount_diff, reason, edited_by, created_at
            FROM bill_revisions
            WHERE invoice_id = ANY(?)
            ORDER BY created_at DESC, id DESC
            """,
            (ids,),
        )
        for r in cursor.fetchall():
            revs.setdefault(r["invoice_id"], []).append({
                "old_services": r["old_services"],
                "new_services": r["new_services"],
                "old_total": float(r["old_total"] or 0),
                "new_total": float(r["new_total"] or 0),
                "old_paid": float(r["old_paid"] or 0),
                "new_paid": float(r["new_paid"] or 0),
                "amount_diff": float(r["amount_diff"] or 0),
                "reason": r["reason"],
                "edited_by": r["edited_by"],
                "created_at": str(r["created_at"]) if r["created_at"] else None,
            })
    except Exception:
        revs = {}
    out = []
    for b in bills:
        rev_list = revs.get(b["id"], [])
        out.append({
            **b,
            "subtotal": float(b["subtotal"] or 0), "discount": float(b["discount"] or 0),
            "total_amount": float(b["total_amount"] or 0), "paid_amount": float(b["paid_amount"] or 0),
            "due_amount": float(b["due_amount"] or 0),
            "created_at": str(b["created_at"]) if b["created_at"] else None,
            # Bills made before lab_bill_items existed have no test lines; show the total as one line.
            "items": items.get(b["id"]) or [{"test_name": "Lab / diagnostic services", "amount": float(b["subtotal"] or b["total_amount"] or 0)}],
            "payments": pays.get(b["id"], []),
            "revision_count": len(rev_list),
            "latest_revision": rev_list[0] if rev_list else None,
        })
    return out


def get_lab_bill(db, invoice_id):
    with get_connection(db) as conn:
        rows = _bill_rows(conn.cursor(), "i.id = ?", (int(invoice_id),), limit=1, bill_type="ALL")
    return rows[0] if rows else None


def list_lab_bills(db, hospital_id, patient_id=None, bill_date=None, bill_type="LAB"):
    clauses, params = ["COALESCE(i.hospital_id, 1) = ?"], [hospital_id]
    if patient_id:
        clauses.append("i.patient_id = ?")
        params.append(patient_id)
    if bill_date:
        clauses.append("DATE(i.created_at) = DATE(?)")
        params.append(bill_date)
    with get_connection(db) as conn:
        return _bill_rows(conn.cursor(), " AND ".join(clauses), tuple(params), bill_type=bill_type)

"""Lab & Diagnostics billing API (billing only). Logic: lab_billing.py."""
from fastapi import APIRouter, Body, Depends, HTTPException, Request
from sqlalchemy.orm import Session

import lab_billing as lb
import security
from access_scope import filter_rows, patient_scope
from common import client_ip, log_audit_event
# Every write below commits together with its audit_logs row (see database.get_audited_db).
from database import get_audited_db, get_db
from deps import current_hospital_id, get_current_user, require_permissions
from legacy_sql import get_connection

router = APIRouter(prefix="/api/lab-billing", tags=["lab-billing"])


def _require_any(user: dict, *perms: str):
    user_perms = security.resolve_user_permissions(user)
    if not any(p in user_perms for p in perms):
        raise HTTPException(
            status_code=403,
            detail={"error": "Forbidden", "required_permissions": list(perms)},
        )


@router.get("/catalogue")
def lab_catalogue_list(service_type: str | None = None, db: Session = Depends(get_db),
                       user: dict = Depends(require_permissions("patients.read"))):
    with get_connection(db) as conn:
        cur = conn.cursor()
        if service_type:
            st = service_type.strip().upper()
            if st == "SERVICES":
                cur.execute("SELECT * FROM diag_services WHERE service_type <> 'LAB' ORDER BY name ASC")
            else:
                cur.execute("SELECT * FROM diag_services WHERE service_type = ? ORDER BY name ASC", (st,))
        else:
            cur.execute("SELECT * FROM diag_services ORDER BY name ASC")
        return {"items": [dict(r) for r in cur.fetchall()]}


@router.post("/catalogue")
def lab_catalogue_create(request: Request, payload: dict = Body(...), db: Session = Depends(get_db),
                         user: dict = Depends(require_permissions("patients.write"))):
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required.")
    st = str(payload.get("service_type") or "LAB").strip().upper()
    if st not in ("LAB", "IMAGING", "OTHER"):
        st = "OTHER"
    try:
        rate = round(float(payload.get("rate") or 0), 2)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Rate must be a valid number.")
    if rate < 0:
        raise HTTPException(status_code=400, detail="Rate cannot be negative.")
    dept = str(payload.get("department") or "").strip() or None
    specimen = str(payload.get("specimen_type") or "").strip() or None
    tat = str(payload.get("turnaround_time") or "").strip() or None
    active = bool(payload.get("active", True))
    code = str(payload.get("code") or "").strip().upper()

    with get_connection(db) as conn:
        cur = conn.cursor()
        cur.execute("SELECT id FROM diag_services WHERE LOWER(name) = LOWER(?) AND service_type = ?", (name, st))
        existing = cur.fetchone()
        if existing:
            cur.execute(
                """
                UPDATE diag_services
                SET rate = ?, department = COALESCE(?, department), specimen_type = COALESCE(?, specimen_type),
                    turnaround_time = COALESCE(?, turnaround_time), active = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                RETURNING *
                """,
                (rate, dept, specimen, tat, active, existing["id"]),
            )
            row = dict(cur.fetchone())
            conn.commit()
            log_audit_event(db, user, client_ip(request), "update", "diag_services", str(row["id"]), {"name": name, "service_type": st, "rate": rate})
            return {"item": row}
        if not code:
            prefix = "LAB" if st == "LAB" else "SRV"
            cur.execute("SELECT COALESCE(MAX(id), 0) + 1 AS nxt FROM diag_services")
            nxt = int((cur.fetchone() or {}).get("nxt") or 1)
            code = f"{prefix}-{nxt:04d}"
            while True:
                cur.execute("SELECT 1 FROM diag_services WHERE code = ?", (code,))
                if not cur.fetchone():
                    break
                nxt += 1
                code = f"{prefix}-{nxt:04d}"
        cur.execute(
            """
            INSERT INTO diag_services (code, name, service_type, rate, department, active, specimen_type, turnaround_time, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING *
            """,
            (code, name, st, rate, dept, active, specimen, tat, user.get("username")),
        )
        row = dict(cur.fetchone())
        conn.commit()
    log_audit_event(db, user, client_ip(request), "create", "diag_services", str(row["id"]), {"name": name, "service_type": st, "rate": rate})
    return {"item": row}


@router.put("/catalogue/{item_id}")
def lab_catalogue_update(item_id: int, request: Request, payload: dict = Body(...), db: Session = Depends(get_db),
                         user: dict = Depends(require_permissions("patients.write"))):
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required.")
    st = str(payload.get("service_type") or "LAB").strip().upper()
    if st not in ("LAB", "IMAGING", "OTHER"):
        st = "OTHER"
    try:
        rate = round(float(payload.get("rate") or 0), 2)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Rate must be a valid number.")
    if rate < 0:
        raise HTTPException(status_code=400, detail="Rate cannot be negative.")
    dept = str(payload.get("department") or "").strip() or None
    specimen = str(payload.get("specimen_type") or "").strip() or None
    tat = str(payload.get("turnaround_time") or "").strip() or None
    active = bool(payload.get("active", True))

    with get_connection(db) as conn:
        cur = conn.cursor()
        cur.execute("SELECT id FROM diag_services WHERE id = ?", (item_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Item not found.")
        cur.execute(
            """
            UPDATE diag_services
            SET name = ?, service_type = ?, rate = ?, department = ?, active = ?, specimen_type = ?, turnaround_time = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            RETURNING *
            """,
            (name, st, rate, dept, active, specimen, tat, item_id),
        )
        row = dict(cur.fetchone())
        conn.commit()
    log_audit_event(db, user, client_ip(request), "update", "diag_services", str(item_id), {"name": name, "rate": rate})
    return {"item": row}


@router.delete("/catalogue/{item_id}")
def lab_catalogue_delete(item_id: int, request: Request, db: Session = Depends(get_db),
                         user: dict = Depends(require_permissions("patients.write"))):
    with get_connection(db) as conn:
        cur = conn.cursor()
        cur.execute("SELECT id FROM diag_services WHERE id = ?", (item_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Item not found.")
        try:
            cur.execute("DELETE FROM diag_services WHERE id = ?", (item_id,))
            conn.commit()
        except Exception:
            conn.rollback()
            cur.execute("UPDATE diag_services SET active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (item_id,))
            conn.commit()
    log_audit_event(db, user, client_ip(request), "delete", "diag_services", str(item_id))
    return {"status": "ok"}


@router.get("/bills")
def lab_bills_list(patient_id: str | None = None, date: str | None = None, bill_type: str = "LAB",
                   db: Session = Depends(get_db), user: dict = Depends(get_current_user),
                   hospital_id: int = Depends(current_hospital_id), scope: set | None = Depends(patient_scope)):
    bt = str(bill_type or "LAB").strip().upper()
    if bt == "SERVICES":
        _require_any(user, "patients.read", "lab.read")
    else:
        _require_any(user, "lab.read")
    return {"bills": filter_rows(lb.list_lab_bills(db, hospital_id, patient_id=patient_id, bill_date=date, bill_type=bt), scope)}


@router.get("/bills/{invoice_id}")
def lab_bill_get(invoice_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    bill = lb.get_lab_bill(db, invoice_id)
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found.")
    if str(bill.get("invoice_no") or "").startswith("INV-SRV-"):
        _require_any(user, "patients.read", "lab.read")
    else:
        _require_any(user, "lab.read")
    return {"bill": bill}


@router.post("/bills")
def lab_bill_create(request: Request, payload: dict = Body(...), db: Session = Depends(get_audited_db),
                    user: dict = Depends(get_current_user), hospital_id: int = Depends(current_hospital_id)):
    bt = str(payload.get("bill_type") or "LAB").strip().upper()
    if bt == "SERVICES":
        _require_any(user, "patients.write", "lab.write")
    else:
        _require_any(user, "lab.write")
    try:
        invoice_id = lb.create_lab_bill(db, payload, user.get("username"), hospital_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    bill = lb.get_lab_bill(db, invoice_id)
    log_audit_event(db, user, client_ip(request), "create", "service_billing" if bt == "SERVICES" else "lab_billing", bill["invoice_no"], {
        "patient_id": bill["patient_id"], "total": bill["total_amount"], "paid": bill["paid_amount"],
        "tests": len(bill["items"]), "modes": sorted({p["mode"] for p in bill["payments"]}),
    })
    return {"bill": bill}


@router.put("/bills/{invoice_id}")
def lab_bill_update(invoice_id: int, request: Request, payload: dict = Body(...), db: Session = Depends(get_audited_db),
                    user: dict = Depends(get_current_user), hospital_id: int = Depends(current_hospital_id)):
    if (user.get("user_type") or "").strip().lower() != "super_admin":
        raise HTTPException(status_code=403, detail="Only Super Admin can edit bills.")
    existing = lb.get_lab_bill(db, invoice_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Bill not found.")
    is_srv = str(existing.get("invoice_no") or "").startswith("INV-SRV-")
    if is_srv:
        _require_any(user, "patients.write", "lab.write")
    else:
        _require_any(user, "lab.write")
    try:
        change = lb.update_lab_bill(db, invoice_id, payload, user.get("username"), hospital_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    bill = lb.get_lab_bill(db, invoice_id)
    log_audit_event(db, user, client_ip(request), "update", "service_billing" if is_srv else "lab_billing", bill["invoice_no"], {
        "patient_id": change["patient_id"],
        "old_services": change["old_services"],
        "new_services": change["new_services"],
        "old_total": change["old_total"],
        "new_total": change["new_total"],
        "old_paid": change["old_paid"],
        "new_paid": change["new_paid"],
        "amount_diff": change["amount_diff"],
        "reason": change["reason"],
    })
    return {"bill": bill, "change": change}


@router.post("/bills/{invoice_id}/payments")
def lab_bill_collect(invoice_id: int, request: Request, payload: dict = Body(...), db: Session = Depends(get_audited_db),
                     user: dict = Depends(get_current_user)):
    existing = lb.get_lab_bill(db, invoice_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Bill not found.")
    is_srv = str(existing.get("invoice_no") or "").startswith("INV-SRV-")
    if is_srv:
        _require_any(user, "patients.write", "lab.write")
    else:
        _require_any(user, "lab.write")
    try:
        lb.collect_payment(db, invoice_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    bill = lb.get_lab_bill(db, invoice_id)
    log_audit_event(db, user, client_ip(request), "collect_payment", "service_billing" if is_srv else "lab_billing", bill["invoice_no"], {
        "paid": bill["paid_amount"], "due": bill["due_amount"],
    })
    return {"bill": bill}

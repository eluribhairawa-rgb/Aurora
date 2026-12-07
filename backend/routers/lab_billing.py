"""Lab & Diagnostics billing API (billing only). Logic: lab_billing.py."""
from fastapi import APIRouter, Body, Depends, HTTPException, Request
from sqlalchemy.orm import Session

import lab_billing as lb
from access_scope import filter_rows, patient_scope
from common import client_ip, log_audit_event
# Every write below commits together with its audit_logs row (see database.get_audited_db).
from database import get_audited_db, get_db
from deps import current_hospital_id, require_permissions

router = APIRouter(prefix="/api/lab-billing", tags=["lab-billing"])


@router.get("/bills")
def lab_bills_list(patient_id: str | None = None, date: str | None = None, db: Session = Depends(get_db),
                   user: dict = Depends(require_permissions("lab.read")), hospital_id: int = Depends(current_hospital_id),
                   scope: set | None = Depends(patient_scope)):
    return {"bills": filter_rows(lb.list_lab_bills(db, hospital_id, patient_id=patient_id, bill_date=date), scope)}


@router.get("/bills/{invoice_id}")
def lab_bill_get(invoice_id: int, db: Session = Depends(get_db), user: dict = Depends(require_permissions("lab.read"))):
    bill = lb.get_lab_bill(db, invoice_id)
    if not bill:
        raise HTTPException(status_code=404, detail="Lab bill not found.")
    return {"bill": bill}


@router.post("/bills")
def lab_bill_create(request: Request, payload: dict = Body(...), db: Session = Depends(get_audited_db),
                    user: dict = Depends(require_permissions("lab.write")), hospital_id: int = Depends(current_hospital_id)):
    try:
        invoice_id = lb.create_lab_bill(db, payload, user.get("username"), hospital_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    bill = lb.get_lab_bill(db, invoice_id)
    log_audit_event(db, user, client_ip(request), "create", "lab_billing", bill["invoice_no"], {
        "patient_id": bill["patient_id"], "total": bill["total_amount"], "paid": bill["paid_amount"],
        "tests": len(bill["items"]), "modes": sorted({p["mode"] for p in bill["payments"]}),
    })
    return {"bill": bill}


@router.post("/bills/{invoice_id}/payments")
def lab_bill_collect(invoice_id: int, request: Request, payload: dict = Body(...), db: Session = Depends(get_audited_db),
                     user: dict = Depends(require_permissions("lab.write"))):
    try:
        lb.collect_payment(db, invoice_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    bill = lb.get_lab_bill(db, invoice_id)
    log_audit_event(db, user, client_ip(request), "collect_payment", "lab_billing", bill["invoice_no"], {
        "paid": bill["paid_amount"], "due": bill["due_amount"],
    })
    return {"bill": bill}

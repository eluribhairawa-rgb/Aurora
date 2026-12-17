"""Patient name titles managed from Patient Registration and Pre-booking."""
import json
import re

from fastapi import APIRouter, Body, Depends, HTTPException, Request
from sqlalchemy import text
from sqlalchemy.orm import Session

from common import client_ip, log_audit_event
from database import get_db
from deps import current_hospital_id, get_current_user, require_permissions

router = APIRouter(prefix="/api/registration/titles", tags=["registration"])

DEFAULT_TITLES = [
    {"title": "Mr.", "gender": "Male"},
    {"title": "Mrs.", "gender": "Female"},
    {"title": "Ms.", "gender": "Female"},
]
TITLE_PATTERN = re.compile(r"[A-Za-z][A-Za-z ./'-]{0,14}")


def _key(title: str) -> str:
    # "Dr" and "dr." are the same title.
    return title.lower().rstrip(".")


def _read(db: Session, hospital_id: int, lock: bool = False) -> list:
    row = db.execute(
        text("SELECT titles FROM hospital_name_titles WHERE hospital_id = :h" + (" FOR UPDATE" if lock else "")),
        {"h": hospital_id},
    ).fetchone()
    return row[0] if row else list(DEFAULT_TITLES)


def _lock(db: Session, hospital_id: int) -> list:
    db.execute(
        text("INSERT INTO hospital_name_titles (hospital_id, titles) VALUES (:h, CAST(:t AS jsonb)) "
             "ON CONFLICT (hospital_id) DO NOTHING"),
        {"h": hospital_id, "t": json.dumps(DEFAULT_TITLES)},
    )
    return _read(db, hospital_id, lock=True)


def _write(db: Session, hospital_id: int, titles: list) -> None:
    db.execute(
        text("UPDATE hospital_name_titles SET titles = CAST(:t AS jsonb), updated_at = CURRENT_TIMESTAMP "
             "WHERE hospital_id = :h"),
        {"h": hospital_id, "t": json.dumps(titles)},
    )
    db.commit()


@router.get("")
def titles_list(db: Session = Depends(get_db), user: dict = Depends(get_current_user),
                hospital_id: int = Depends(current_hospital_id)):
    return {"titles": _read(db, hospital_id)}


@router.post("")
def titles_add(request: Request, payload: dict = Body(...), db: Session = Depends(get_db),
               user: dict = Depends(require_permissions("patients.write")),
               hospital_id: int = Depends(current_hospital_id)):
    title = " ".join(str(payload.get("title") or "").split())
    gender = str(payload.get("gender") or "")
    if not TITLE_PATTERN.fullmatch(title):
        raise HTTPException(status_code=400, detail="A title is up to 15 letters and may include spaces . / ' -")
    if gender not in ("", "Male", "Female"):
        raise HTTPException(status_code=400, detail="Gender must be Male, Female or blank.")
    titles = _lock(db, hospital_id)
    if any(_key(t["title"]) == _key(title) for t in titles):
        db.rollback()
        raise HTTPException(status_code=409, detail=f"{title} is already in the list.")
    titles = titles + [{"title": title, "gender": gender}]
    _write(db, hospital_id, titles)
    log_audit_event(db, user, client_ip(request), "create", "name_titles", title, {"gender": gender})
    return {"titles": titles}


@router.delete("")
def titles_remove(title: str, request: Request, db: Session = Depends(get_db),
                  user: dict = Depends(require_permissions("patients.write")),
                  hospital_id: int = Depends(current_hospital_id)):
    titles = _lock(db, hospital_id)
    remaining = [t for t in titles if t["title"] != title]
    if len(remaining) == len(titles):
        db.rollback()
        raise HTTPException(status_code=404, detail="Title not found.")
    _write(db, hospital_id, remaining)
    log_audit_event(db, user, client_ip(request), "delete", "name_titles", title, {})
    return {"titles": remaining}

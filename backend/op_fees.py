"""Consultation fees come from the Doctor Scheduling master, never from the booking screen.

resolve_consultation_fee() decides the fee for an appointment from:
  - the doctor's schedule row (consultation_fee / review_fee), the same row the
    /api/op/doctors list shows,
  - fee_kind sent by the screen: "consultation" (default), "review" (review / follow-up
    rate) or "free_followup" (no charge, only when the patient had a completed visit in
    the last FREE_FOLLOWUP_DAYS days, the rule Registration Desk already shows),
  - emergency visits with a duty doctor who is not in the master are booked at 0 and
    billed through the emergency workflow.
Whatever amount the screen sends is ignored, so a fee cannot be typed over.

Consultation validity (doctor_schedules.consultation_validity_days):
when the doctor has a validity of N days, the server decides the rate itself and the
fee_kind sent by the screen is ignored:
  - first visit to this doctor                         -> consultation fee
  - the first re-visit within N days of the last
    consultation-fee visit to this doctor              -> review fee
  - any further visit after that review, even inside
    the N days                                         -> consultation fee again,
                                                          which starts a new N-day window
  - visit after those N days                           -> consultation fee again,
                                                          which starts a new N-day window
One consultation therefore covers exactly one review visit.
A doctor with no validity (blank / 0) keeps the screen-chosen behaviour above.
"""

from datetime import date, datetime, timedelta
import legacy_queries as lq
from legacy_sql import get_connection

FREE_FOLLOWUP_DAYS = 7
FEE_KINDS = ('consultation', 'review', 'free_followup')


def normalize_fee_kind(value) -> str:
    kind = str(value or '').strip().lower().replace('-', '_').replace(' ', '_')
    if kind in ('review', 'follow_up', 'followup', 'revisit', 're_visit'):
        return 'review'
    if kind in ('free_followup', 'free_follow_up', 'free'):
        return 'free_followup'
    return 'consultation'


def _doctor_row(db, doctor_name):
    name = str(doctor_name or '').strip()
    if not name:
        return None
    rows = lq.list_doctor_schedules(db, doctor_name=name)
    return dict(rows[0]) if rows else None


def doctor_fees(db, doctor_name):
    """(consultation_fee, review_fee) from the doctor's schedule, or None if not in the master."""
    row = _doctor_row(db, doctor_name)
    if not row:
        return None
    return (row.get('consultation_fee'), row.get('review_fee'))


def _validity_days(row) -> int:
    try:
        return max(int(row.get('consultation_validity_days') or 0), 0)
    except (TypeError, ValueError):
        return 0


def _to_date(value, default=None):
    if value in (None, ''):
        return default
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return datetime.strptime(str(value).split('T')[0].split(' ')[0], '%Y-%m-%d').date()
    except (TypeError, ValueError):
        return default


# Visits that never took place do not use up the review.
_NOT_HELD = "('cancelled', 'no_show', 'skipped')"
# fee_kind, or for visits booked before it was recorded, appointment_kind.
_KIND_SQL = """COALESCE(fee_kind,
                           CASE WHEN LOWER(COALESCE(appointment_kind, 'new')) IN ('follow_up', 'followup', 'review', 'revisit')
                                THEN 'review' ELSE 'consultation' END)"""


def last_consultation_visit(db, patient_id, doctor_name, on_date):
    """Date of the patient's latest consultation-fee visit to this doctor (see _last_consultation_at)."""
    return _to_date(_last_consultation_at(db, patient_id, doctor_name, on_date))


def _last_consultation_at(db, patient_id, doctor_name, on_date):
    """Date-time of the patient's latest visit to this doctor (on or before on_date) that was
    billed at the consultation rate: the start of the current validity window.

    Visits booked before fee_kind was recorded count by appointment_kind (a follow-up /
    review visit never starts a window). Cancelled visits are ignored."""
    if not patient_id or not doctor_name:
        return None
    with get_connection(db) as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT appointment_date FROM appointments
            WHERE patient_id = ?
              AND LOWER(TRIM(doctor_name)) = LOWER(TRIM(?))
              AND COALESCE(status, '') <> 'cancelled'
              AND DATE(appointment_date) <= DATE(?)
              AND """ + _KIND_SQL + """ = 'consultation'
            ORDER BY appointment_date DESC LIMIT 1
            """,
            (patient_id, doctor_name, on_date.isoformat()),
        )
        row = cursor.fetchone()
    if not row:
        return None
    return row['appointment_date'] if isinstance(row, dict) else row[0]


def review_visit_used(db, patient_id, doctor_name, since_at) -> bool:
    """True when the patient already had a review / follow-up visit with this doctor after
    the consultation at since_at (that consultation's one review is used up)."""
    if not patient_id or not doctor_name or since_at is None:
        return False
    with get_connection(db) as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT 1 FROM appointments
            WHERE patient_id = ?
              AND LOWER(TRIM(doctor_name)) = LOWER(TRIM(?))
              AND COALESCE(status, '') NOT IN """ + _NOT_HELD + """
              AND appointment_date > ?
              AND """ + _KIND_SQL + """ IN ('review', 'free_followup')
            LIMIT 1
            """,
            (patient_id, doctor_name, since_at),
        )
        return cursor.fetchone() is not None


def validity_status(db, patient_id, doctor_name, on_date, validity_days):
    """(fee_kind, last_consultation_date, valid_until, review_used) under the validity rule."""
    last_at = _last_consultation_at(db, patient_id, doctor_name, on_date)
    last = _to_date(last_at)
    if not last:
        return ('consultation', None, None, False)
    valid_until = last + timedelta(days=validity_days)
    if not (last <= on_date <= valid_until):
        return ('consultation', last, valid_until, False)
    if review_visit_used(db, patient_id, doctor_name, last_at):
        return ('consultation', last, valid_until, True)
    return ('review', last, valid_until, False)


def eligible_for_free_followup(db, patient_id, on_date=None) -> bool:
    """A completed visit within FREE_FOLLOWUP_DAYS days before the appointment date."""
    if not patient_id:
        return False
    with get_connection(db) as conn:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT appointment_date FROM appointments WHERE patient_id = ? AND status = 'completed' ORDER BY appointment_date DESC LIMIT 1",
            (patient_id,),
        )
        row = cursor.fetchone()
        if not row:
            return False
        last = _to_date(row['appointment_date'] if isinstance(row, dict) else row[0])
        if not last:
            return False
        today = _to_date(on_date, date.today())
        return 0 <= (today - last).days <= FREE_FOLLOWUP_DAYS


def fee_quote(db, payload) -> dict:
    """The fee for a booking and why. Raises ValueError with a user-facing message.

    Returns {fee, fee_kind, validity_days, last_consultation_date, valid_until, review_used};
    all but fee / fee_kind are only set when the doctor has a consultation validity
    (review_used: the consultation's one review visit has already been taken)."""
    visit_type = str(payload.get('visit_type') or '').strip().lower()
    kind = normalize_fee_kind(payload.get('fee_kind') or payload.get('appointment_kind'))
    doctor = str(payload.get('doctor_name') or '').strip()
    row = _doctor_row(db, doctor) if doctor else None
    fees = (row.get('consultation_fee'), row.get('review_fee')) if row else None
    quote = {'validity_days': None, 'last_consultation_date': None, 'valid_until': None, 'review_used': False}

    if visit_type == 'emergency':
        if not fees:
            return {**quote, 'fee': 0.0, 'fee_kind': 'emergency'}

    if not fees:
        if doctor:
            raise ValueError(f"Doctor '{doctor}' has no consultation fee in Doctor Scheduling. Add the doctor's schedule and fee first.")
        raise ValueError('Select the consulting doctor.')

    appt_date = _to_date(payload.get('appointment_date'), date.today())
    validity = _validity_days(row)
    if validity:
        # The doctor's validity window decides the rate; the screen's choice is ignored.
        kind, last, valid_until, review_used = validity_status(db, payload.get('patient_id'), doctor, appt_date, validity)
        quote.update({
            'review_used': review_used,
            'validity_days': validity,
            'last_consultation_date': last.isoformat() if last else None,
            'valid_until': valid_until.isoformat() if valid_until else None,
        })
    elif kind == 'free_followup':
        if eligible_for_free_followup(db, payload.get('patient_id'), appt_date):
            return {**quote, 'fee': 0.0, 'fee_kind': kind}
        raise ValueError(f'A free follow-up needs a completed visit within the last {FREE_FOLLOWUP_DAYS} days.')

    consultation_fee, review_fee = fees
    if kind == 'review':
        fee = review_fee if review_fee is not None else consultation_fee
    else:
        fee = consultation_fee if consultation_fee is not None else review_fee

    return {**quote, 'fee': float(fee or 0), 'fee_kind': kind}


def resolve_consultation_fee(db, payload) -> tuple[float, str]:
    """(fee, fee_kind) for the booking. Raises ValueError with a user-facing message."""
    quote = fee_quote(db, payload)
    return (quote['fee'], quote['fee_kind'])


"""Unit tests for consultation validity in op_fees (no database needed).

Rule: with a doctor validity of N days, the first visit pays the consultation fee, the
first re-visit within N days of that consultation pays the review fee, and any later
visit (a second re-visit inside the N days, or any visit after them) pays the
consultation fee again, starting a new window.

Run from backend/:  .venv/bin/python -m unittest discover -s tests -v
"""
import os
import sys
import unittest
from datetime import date
from unittest import mock

os.environ.setdefault("DATABASE_URL", "postgresql://unit:unit@127.0.0.1:1/unit_tests")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import op_fees  # noqa: E402

DOCTOR = {"doctor_name": "Dr. Bhavana", "consultation_fee": 1000, "review_fee": 700}


def book(on, last_consultation=None, validity=10, fee_kind=None, review_used=False):
    row = {**DOCTOR, "consultation_validity_days": validity}
    payload = {"doctor_name": "Dr. Bhavana", "patient_id": "P1", "appointment_date": on, "visit_type": "OP"}
    if fee_kind:
        payload["fee_kind"] = fee_kind
    with mock.patch.object(op_fees.lq, "list_doctor_schedules", return_value=[row]), \
         mock.patch.object(op_fees, "_last_consultation_at", return_value=last_consultation), \
         mock.patch.object(op_fees, "review_visit_used", return_value=review_used):
        return op_fees.fee_quote(None, payload)


class ConsultationValidityTests(unittest.TestCase):
    def test_first_visit_pays_consultation(self):
        q = book("2026-12-07")
        self.assertEqual((q["fee"], q["fee_kind"]), (1000.0, "consultation"))
        self.assertEqual(q["validity_days"], 10)
        self.assertIsNone(q["valid_until"])

    def test_visit_within_validity_pays_review(self):
        q = book("2026-12-10", last_consultation=date(2026, 12, 1))
        self.assertEqual((q["fee"], q["fee_kind"]), (700.0, "review"))
        self.assertEqual(q["valid_until"], "2026-12-11")

    def test_last_day_of_validity_still_review(self):
        q = book("2026-12-11", last_consultation=date(2026, 12, 1))
        self.assertEqual(q["fee_kind"], "review")

    def test_after_validity_pays_consultation_again(self):
        q = book("2026-12-12", last_consultation=date(2026, 12, 1))
        self.assertEqual((q["fee"], q["fee_kind"]), (1000.0, "consultation"))

    def test_second_revisit_within_validity_pays_consultation(self):
        q = book("2026-12-05", last_consultation=date(2026, 12, 1), review_used=True)
        self.assertEqual((q["fee"], q["fee_kind"]), (1000.0, "consultation"))
        self.assertTrue(q["review_used"])

    def test_review_used_flag_only_matters_inside_window(self):
        q = book("2026-12-20", last_consultation=date(2026, 12, 1), review_used=True)
        self.assertEqual(q["fee_kind"], "consultation")
        self.assertFalse(q["review_used"])

    def test_screen_choice_is_ignored_when_validity_set(self):
        self.assertEqual(book("2026-12-20", last_consultation=date(2026, 12, 1), fee_kind="review")["fee_kind"], "consultation")
        self.assertEqual(book("2026-12-03", last_consultation=date(2026, 12, 1), fee_kind="consultation")["fee_kind"], "review")

    def test_no_validity_keeps_screen_choice(self):
        self.assertEqual(book("2026-12-03", validity=None, fee_kind="review")["fee"], 700.0)
        self.assertEqual(book("2026-12-03", validity=0)["fee"], 1000.0)

    def test_resolve_returns_fee_and_kind(self):
        row = {**DOCTOR, "consultation_validity_days": 5}
        with mock.patch.object(op_fees.lq, "list_doctor_schedules", return_value=[row]), \
             mock.patch.object(op_fees, "_last_consultation_at", return_value=date(2026, 12, 5)), \
             mock.patch.object(op_fees, "review_visit_used", return_value=False):
            self.assertEqual(op_fees.resolve_consultation_fee(None, {"doctor_name": "Dr. Bhavana", "patient_id": "P1",
                                                                    "appointment_date": "2026-12-07T10:30:00"}),
                             (700.0, "review"))

    def test_validity_days_validation(self):
        import legacy_queries as lq
        self.assertIsNone(lq._coerce_validity_days(""))
        self.assertIsNone(lq._coerce_validity_days("0"))
        self.assertEqual(lq._coerce_validity_days("15"), 15)
        with self.assertRaises(ValueError):
            lq._coerce_validity_days("-1")
        with self.assertRaises(ValueError):
            lq._coerce_validity_days("abc")


if __name__ == "__main__":
    unittest.main()

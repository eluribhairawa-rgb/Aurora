"""Batch dates on GRN / stock: impossible month-ends from supplier invoices (2027-09-31)
must not reach the database. Run from backend/: .venv/bin/python -m unittest discover -s tests -v
"""
import os
import sys
import unittest

os.environ.setdefault("DATABASE_URL", "postgresql://unit:unit@127.0.0.1:1/unit_tests")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import legacy_queries as lq  # noqa: E402
import qwen_ocr  # noqa: E402


class PharmacyDateTests(unittest.TestCase):
    def test_month_end_overflow_is_clamped(self):
        self.assertEqual(lq._pharmacy_date("2027-09-31", "Expiry"), "2027-09-30")
        self.assertEqual(lq._pharmacy_date("2028-06-31", "Expiry"), "2028-06-30")
        self.assertEqual(lq._pharmacy_date("2027-02-30", "Expiry"), "2027-02-28")
        self.assertEqual(lq._pharmacy_date("2028-02-31", "Expiry"), "2028-02-29")

    def test_valid_and_blank(self):
        self.assertEqual(lq._pharmacy_date("2027-12-31", "Expiry"), "2027-12-31")
        self.assertEqual(lq._pharmacy_date("31/09/2027", "Expiry"), "2027-09-30")
        self.assertEqual(lq._pharmacy_date("2027-09-30T00:00:00", "Expiry"), "2027-09-30")
        self.assertIsNone(lq._pharmacy_date("", "Expiry"))
        self.assertIsNone(lq._pharmacy_date(None, "Expiry"))

    def test_nonsense_is_refused_with_message(self):
        for bad in ("2027-13-01", "2027-09-32", "Sep-27", "abc"):
            with self.assertRaises(ValueError) as ctx:
                lq._pharmacy_date(bad, "Expiry date for Azithromycin")
            self.assertIn("Expiry date for Azithromycin", str(ctx.exception))

    def test_ocr_dates_are_real_calendar_dates(self):
        self.assertEqual(qwen_ocr._iso_date("2027-09-31"), "2027-09-30")
        self.assertEqual(qwen_ocr._iso_date("31/11/2027"), "2027-11-30")
        self.assertEqual(qwen_ocr._iso_date("2027-08-31"), "2027-08-31")
        self.assertEqual(qwen_ocr._iso_date("2027-14-01"), "")
        self.assertEqual(qwen_ocr._iso_date("not a date"), "")


if __name__ == "__main__":
    unittest.main()

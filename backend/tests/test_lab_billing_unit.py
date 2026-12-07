"""Lab & Diagnostics billing validation (no database).
Run from backend/: .venv/bin/python -m unittest discover -s tests -v
"""
import os
import sys
import unittest

os.environ.setdefault("DATABASE_URL", "postgresql://unit:unit@127.0.0.1:1/unit_tests")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import lab_billing as lb  # noqa: E402


class LabBillItemsTests(unittest.TestCase):
    def test_items_are_cleaned_and_blank_rows_skipped(self):
        items = lb._clean_items([{"test_name": "  CBC  ", "amount": "350"}, {"test_name": "", "amount": ""},
                                 {"test_name": "Lipid   profile", "amount": 800.456}])
        self.assertEqual(items, [{"test_name": "CBC", "amount": 350.0}, {"test_name": "Lipid profile", "amount": 800.46}])

    def test_item_errors(self):
        with self.assertRaises(ValueError):
            lb._clean_items([])
        with self.assertRaisesRegex(ValueError, "test name"):
            lb._clean_items([{"test_name": "", "amount": 100}])
        with self.assertRaisesRegex(ValueError, "amount for CBC"):
            lb._clean_items([{"test_name": "CBC", "amount": 0}])
        with self.assertRaises(ValueError):
            lb._clean_items([{"test_name": "CBC", "amount": "-5"}])


class LabBillPaymentTests(unittest.TestCase):
    def test_split_payment_up_to_due(self):
        pays = lb.clean_payments([{"mode": "Cash", "amount": 500}, {"mode": "upi", "amount": "650", "reference": "UTR1"},
                                  {"mode": "", "amount": ""}], 1150)
        self.assertEqual([(p["mode"], p["amount"]) for p in pays], [("cash", 500.0), ("upi", 650.0)])
        self.assertEqual(pays[1]["reference"], "UTR1")

    def test_partial_and_no_payment_allowed(self):
        self.assertEqual(len(lb.clean_payments([{"mode": "card", "amount": 100}], 1150)), 1)
        self.assertEqual(lb.clean_payments([], 1150), [])

    def test_overpayment_and_bad_mode_refused(self):
        with self.assertRaisesRegex(ValueError, "more than the amount due"):
            lb.clean_payments([{"mode": "cash", "amount": 1000}, {"mode": "upi", "amount": 200}], 1150)
        with self.assertRaisesRegex(ValueError, "payment mode"):
            lb.clean_payments([{"mode": "crypto", "amount": 100}], 1150)


if __name__ == "__main__":
    unittest.main()

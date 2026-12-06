"""Offline fixtures; no real store, invoice, secret, transactions or credentials."""
import hashlib
import json
import subprocess
import sys
import unittest
from unittest.mock import patch
from pathlib import Path
import robokassa_reconcile as r

INV = "100000000000000"
RID = "11111111-2222-4333-8444-555555555555"
OTHER = "11111111-2222-4333-8444-555555555556"


def xml(result=0, state=100, amount="799.000000", currency="RUB", marker=r.MARKER):
    details = f"<State><Code>{state}</Code></State><Info><OutSum>{amount}</OutSum><OutCurrLabel>{currency}</OutCurrLabel><IncAccount>private-fixture</IncAccount><OpKey>private-key-fixture</OpKey></Info><UserFields><Field><Name>Shp_mode</Name><Value>{marker}</Value></Field></UserFields>" if result == 0 else ""
    return f'<OperationStateResponse xmlns="{r.NS[1:-1]}"><Result><Code>{result}</Code></Result>{details}</OperationStateResponse>'.encode()


def refund(id=RID, amount=799, label="finished"):
    return json.dumps({"requestId": id, "amount": amount, "label": label}).encode()


class ReconciliationTests(unittest.TestCase):
    def test_hash_and_invoice_validation(self):
        secret = "synthetic-fake-password"
        fields = r.payment_fields(INV, "slimsprint.ru", secret, "sha256")
        self.assertEqual(fields["Signature"], hashlib.sha256(f"slimsprint.ru:{INV}:{secret}".encode()).hexdigest())
        self.assertNotIn(secret, str(fields))
        for invoice in ["0", "01", "-1", "9223372036854775808", "1:2"]:
            with self.subTest(invoice=invoice), self.assertRaises(r.ReconciliationError):
                r.payment_fields(invoice, "slimsprint.ru", secret, "sha256")
        with self.assertRaises(r.ReconciliationError):
            r.payment_fields(INV, "tridi-print.ru", secret, "sha256")

    def test_paid_missing_callback(self):
        report = r.reconcile_payment(xml(), INV, "pending")
        self.assertEqual(report["finding"], "provider_paid_local_pending")
        self.assertEqual(report["action"], "investigate_missing_callback")
        self.assertFalse(report["changes_made"])
        self.assertNotIn("private", str(report))

    def test_closed_late_payment(self):
        report = r.reconcile_payment(xml(), INV, "closed")
        self.assertEqual(report["finding"], "provider_paid_local_closed")
        self.assertFalse(report["changes_made"])

    def test_paid_match(self):
        self.assertEqual(r.reconcile_payment(xml(), INV, "paid")["action"], "no_payment_status_discrepancy")

    def test_known_other_states_never_grant_or_cancel(self):
        for state in [5, 10, 20, 50, 60, 80, 999]:
            for local in ["pending", "paid"]:
                with self.subTest(state=state, local=local):
                    report = r.reconcile_payment(xml(state=state), INV, local)
                    self.assertEqual(report["action"], "manual_review")
                    self.assertFalse(report["changes_made"])

    def test_result_error_codes(self):
        for code in [1, 2, 3, 4, 1000, 999]:
            with self.subTest(code=code):
                report = r.reconcile_payment(xml(result=code), INV, "pending")
                self.assertEqual(report["action"], "manual_review")
                self.assertFalse(report["changes_made"])
        self.assertEqual(r.reconcile_payment(xml(result=3), INV, "pending")["finding"], "not_found_not_final")

    def test_amount_currency_and_marker_mismatch(self):
        for payload in [xml(amount="798.99"), xml(currency="USD"), xml(marker="stage"), xml(marker=""), xml(amount="800")]:
            with self.subTest(payload=payload):
                self.assertEqual(r.reconcile_payment(payload, INV, "pending")["finding"], "payment_details_mismatch")

    def test_bad_xml(self):
        for payload in [b"bad", b" "*(r.MAX_BYTES+1), b"<!DOCTYPE x><x/>",
                        xml().replace(b"<Code>0</Code>",b"<Code>0</Code><Code>1</Code>"),
                        xml().replace(b"799.000000",b"799.000001"), xml().replace(b"Info",b"Other"),
                        xml().decode().encode("utf-16")]:
            with self.subTest(payload=payload[:80]), self.assertRaises(r.ReconciliationError):
                r.reconcile_payment(payload, INV, "pending")

    def test_refund_full_and_partial(self):
        for amount in [799, 199.25]:
            report = r.reconcile_refund(refund(amount=amount), RID, round(amount*100))
            self.assertEqual(report["finding"], "provider_refund_finished")
            self.assertEqual(report["action"], "verify_original_invoice_receipt_and_entitlement")
            self.assertFalse(report["changes_made"])

    def test_refund_not_final(self):
        for label in ["processing", "canceled", "unknown", None]:
            report = r.reconcile_refund(refund(label=label), RID, 79900)
            self.assertEqual(report["action"], "manual_review")
            self.assertFalse(report["changes_made"])

    def test_refund_mismatch(self):
        for payload in [refund(id=OTHER), refund(amount=798), refund(amount="799"), b'{"message":"not found"}']:
            self.assertEqual(r.reconcile_refund(payload, RID, 79900)["action"], "manual_review")

    def test_refund_invalid(self):
        for payload in [b'{"amount":NaN}', b'{"label":"finished","label":"processing"}', b'bad', refund(amount=799.000001)]:
            with self.subTest(payload=payload), self.assertRaises(r.ReconciliationError):
                r.reconcile_refund(payload, RID, 79900)
        for expected in [0, -1, 79901, True]:
            with self.assertRaises(r.ReconciliationError):
                r.reconcile_refund(refund(), RID, expected)

    @patch("robokassa_reconcile.urllib.request.build_opener")
    def test_provider_fixed_endpoints(self, build):
        opener = build.return_value
        response = opener.open.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = b"fixture"
        self.assertEqual(r.read_provider(r.PAYMENT_URL, {"Signature":"fingerprint"}), b"fixture")
        req = opener.open.call_args.args[0]
        self.assertEqual(req.full_url, r.PAYMENT_URL)
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.data, b"Signature=fingerprint")
        r.read_provider(r.REFUND_URL, {"id": RID})
        req = opener.open.call_args.args[0]
        self.assertEqual(req.full_url, r.REFUND_URL+"?id="+RID)
        self.assertEqual(req.get_method(), "GET")
        with self.assertRaises(r.ReconciliationError):
            r.read_provider("https://services.robokassa.ru/RefundService/Refund/Create", {})

    @patch("robokassa_reconcile.urllib.request.build_opener")
    def test_transport_failure_and_oversize(self, build):
        opener = build.return_value
        opener.open.side_effect = OSError("private secret")
        with self.assertRaises(r.ReconciliationError) as err:
            r.read_provider(r.PAYMENT_URL, {})
        self.assertNotIn("private", str(err.exception))
        opener.open.side_effect = None
        response = opener.open.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = b"x"*(r.MAX_BYTES+1)
        with self.assertRaises(r.ReconciliationError):
            r.read_provider(r.REFUND_URL, {})
        with self.assertRaises(r.ReconciliationError):
            r.NoRedirect().redirect_request(None, None, 301, None, None, "https://example.test/")

    def test_explicit_opt_in(self):
        result = subprocess.run([sys.executable, str(Path(r.__file__)), "payment", "--invoice", INV, "--local-status", "pending"], capture_output=True, text=True, timeout=5)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no network request made", result.stderr)


if __name__ == "__main__":
    unittest.main()

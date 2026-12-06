"""Read-only operator reconciliation. No mutation, refund creation or customer data.
Run with --live-read-only to query fixed official HTTPS endpoints.
Never include credentials or raw response payloads in logs.
"""
import argparse
import getpass
import hashlib
import http.client
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from decimal import Decimal
from uuid import UUID

PAYMENT_URL = "https://auth.robokassa.ru/Merchant/WebService/Service.asmx/OpStateExt"
REFUND_URL = "https://services.robokassa.ru/RefundService/Refund/GetState"
NS = "{http://merchant.roboxchange.com/WebService/}"
MAX_BYTES = 64 * 1024
PRICE = 79900
MARKER = "slimsprint-live-v1"


class ReconciliationError(ValueError):
    """Fixed safe error text; never contains response contents or passwords."""


def valid_invoice(invoice):
    return isinstance(invoice, str) and bool(re.fullmatch(r"[1-9][0-9]{0,18}", invoice)) and int(invoice) <= 9223372036854775807


def canonical_uuid(value):
    try:
        return str(UUID(value)) if isinstance(value, str) and str(UUID(value)) == value.lower() and UUID(value).int != 0 else None
    except (ValueError, AttributeError):
        return None


def kopecks(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,9}(?:\.[0-9]{1,6})?", value):
        raise ReconciliationError("invalid provider amount")
    exact = Decimal(value) * 100
    if exact != exact.to_integral_value():
        raise ReconciliationError("invalid fractional kopeck")
    return int(exact)


def payment_fields(invoice, merchant, password2, algorithm):
    if not valid_invoice(invoice) or merchant != "slimsprint.ru":
        raise ReconciliationError("invalid invoice or unexpected merchant")
    if algorithm not in ("sha256", "sha512", "md5"):
        raise ReconciliationError("unsupported hash")
    if not isinstance(password2, str) or not 16 <= len(password2) <= 128 or re.search(r"[:\s\x00-\x1f\x7f]", password2):
        raise ReconciliationError("invalid Password2")
    digest = hashlib.new(algorithm, f"{merchant}:{invoice}:{password2}".encode()).hexdigest()
    return {"MerchantLogin": merchant, "InvoiceID": invoice, "Signature": digest}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ReconciliationError("provider redirect refused")


def read_provider(url, fields):
    if url not in (PAYMENT_URL, REFUND_URL):
        raise ReconciliationError("unexpected provider endpoint")
    # POST form is supported by OpStateExt and keeps signature out of URL.
    # This is a read operation, not a payment/refund creation endpoint.
    encoded = urllib.parse.urlencode(fields)
    request = (urllib.request.Request(url, data=encoded.encode("ascii"),
               headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST")
               if url == PAYMENT_URL else urllib.request.Request(url + "?" + encoded, method="GET"))
    # Disable environment proxy and redirects; standard HTTPS certificate verification.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=10) as response:
            if response.status != 200:
                raise ReconciliationError("unexpected provider HTTP status")
            payload = response.read(MAX_BYTES + 1)
    except (OSError, http.client.HTTPException, urllib.error.URLError, urllib.error.HTTPError):
        raise ReconciliationError("provider unreachable or HTTP error; no state change") from None
    if not payload or len(payload) > MAX_BYTES:
        raise ReconciliationError("invalid provider response size")
    return payload


def parse_xml(payload):
    if not isinstance(payload, bytes) or len(payload) > MAX_BYTES:
        raise ReconciliationError("invalid XML size")
    try:
        # Force UTF-8 and forbid DTDs/entities, including UTF-16 obfuscation.
        source = payload.decode("utf-8-sig")
        if re.search(r"<!\s*(?:DOCTYPE|ENTITY)", source, re.I) or "\x00" in source:
            raise ReconciliationError("unsafe XML")
        root = ET.fromstring(source)
    except (ET.ParseError, UnicodeError):
        raise ReconciliationError("invalid XML") from None
    if root.tag != NS + "OperationStateResponse":
        raise ReconciliationError("unexpected XML root or namespace")
    return root


def single(parent, name, optional=False):
    items = parent.findall(NS + name)
    if not items and optional:
        return None
    if len(items) != 1:
        raise ReconciliationError("missing or duplicate XML field")
    return items[0]


def leaf(parent, name, optional=False):
    node = single(parent, name, optional)
    if node is None:
        return None
    if len(node):
        raise ReconciliationError("invalid XML field")
    return node.text or ""


def code(parent):
    value = leaf(parent, "Code")
    if not re.fullmatch(r"[0-9]{1,4}", value):
        raise ReconciliationError("invalid provider state code")
    return int(value)


def reconcile_payment(payload, invoice, local_status):
    if not valid_invoice(invoice) or local_status not in ("pending", "paid", "closed"):
        raise ReconciliationError("invalid local order reference")
    root = parse_xml(payload)
    result = code(single(root, "Result"))
    report = {"invoice": invoice, "local_status": local_status, "result_code": result,
              "action": "manual_review", "changes_made": False}
    if result != 0:
        report["finding"] = {1: "signature_rejected", 2: "merchant_unavailable",
                             3: "not_found_not_final", 4: "ambiguous_invoice",
                             1000: "provider_error"}.get(result, "unknown_result")
        return report
    state = code(single(root, "State"))
    report["provider_state"] = state
    if state != 100:
        report["finding"] = {5: "initialized", 10: "provider_canceled_review_required",
                             20: "hold", 50: "settlement_pending", 60: "settlement_rejected",
                             80: "provider_review"}.get(state, "unknown_state")
        if local_status == "paid":
            report["finding"] = "local_paid_provider_not_confirmed"
        return report
    info = single(root, "Info")
    reported = kopecks(leaf(info, "OutSum"))
    currency = leaf(info, "OutCurrLabel", optional=True)
    fields = single(root, "UserFields", optional=True)
    markers = []
    if fields is not None:
        for field in fields.findall(NS + "Field"):
            if leaf(field, "Name").lower() == "shp_mode":
                markers.append(leaf(field, "Value"))
    # OutSum can be affected by provider settlement arrangements. Any mismatch
    # requires operator review, never a guess about commission or overpayment.
    report.update({"provider_out_kopecks": reported, "amount_matches": reported == PRICE,
                   "currency_matches": currency in ("RUB", "RUR"),
                   "live_marker_matches": markers == [MARKER]})
    if not all(report[k] for k in ("amount_matches", "currency_matches", "live_marker_matches")):
        report["finding"] = "payment_details_mismatch"
    elif local_status in ("pending", "closed"):
        report["finding"] = "provider_paid_local_" + local_status
        report["action"] = "investigate_missing_callback"
    else:
        report["finding"] = "payment_status_matches"
        report["action"] = "no_payment_status_discrepancy"
    # This check does not prove that no refund/dispute exists or a tax receipt exists.
    return report


def reject_duplicate_keys(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ReconciliationError("duplicate JSON field")
        out[key] = value
    return out


def reject_constant(_):
    raise ReconciliationError("invalid JSON numeric constant")


def reconcile_refund(payload, request_id, expected_kopecks):
    rid = canonical_uuid(request_id)
    if not rid or type(expected_kopecks) is not int or not 0 < expected_kopecks <= PRICE:
        raise ReconciliationError("invalid local refund reference")
    if not isinstance(payload, bytes) or len(payload) > MAX_BYTES:
        raise ReconciliationError("invalid refund response size")
    try:
        data = json.loads(payload.decode("utf-8"), parse_float=Decimal, parse_int=Decimal,
                          parse_constant=reject_constant, object_pairs_hook=reject_duplicate_keys)
    except (ValueError, UnicodeError, RecursionError):
        raise ReconciliationError("invalid refund response") from None
    report = {"request_id": rid, "expected_kopecks": expected_kopecks,
              "action": "manual_review", "changes_made": False}
    if not isinstance(data, dict) or canonical_uuid(data.get("requestId")) != rid:
        report["finding"] = "refund_not_verified"
        return report
    raw = data.get("amount")
    amount = kopecks(str(raw)) if isinstance(raw, Decimal) else None
    label = data.get("label")
    if amount != expected_kopecks:
        report["finding"] = "refund_amount_mismatch"
    elif label == "finished":
        report["finding"] = "provider_refund_finished"
        report["action"] = "verify_original_invoice_receipt_and_entitlement"
    elif label == "processing":
        report["finding"] = "refund_processing_do_not_resubmit"
    elif label == "canceled":
        report["finding"] = "refund_canceled_review_required"
    else:
        report["finding"] = "unknown_refund_state"
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live-read-only", action="store_true", help="explicitly authorize an official status request")
    sub = parser.add_subparsers(dest="command", required=True)
    pay = sub.add_parser("payment", help="compare an existing live invoice")
    pay.add_argument("--invoice", required=True)
    pay.add_argument("--local-status", choices=["pending", "paid", "closed"], required=True)
    refund = sub.add_parser("refund", help="check an existing provider refund request, never create one")
    refund.add_argument("--request-id", required=True)
    refund.add_argument("--expected-kopecks", required=True, type=int)
    args = parser.parse_args()
    if not args.live_read_only:
        parser.error("--live-read-only is required; no network request made")
    try:
        if args.command == "payment":
            if not valid_invoice(args.invoice):
                raise ReconciliationError("invalid invoice")
            merchant = os.getenv("ROBOKASSA_LIVE_MERCHANT", "slimsprint.ru")
            algorithm = os.getenv("ROBOKASSA_LIVE_HASH", "sha256")
            password = os.getenv("ROBOKASSA_LIVE_PASSWORD2")
            if not password:
                if not sys.stdin.isatty() or not sys.stderr.isatty():
                    raise ReconciliationError("use a private interactive terminal or securely injected Password2")
                password = getpass.getpass("Robokassa live Password2: ")
            fields = payment_fields(args.invoice, merchant, password, algorithm)
            report = reconcile_payment(read_provider(PAYMENT_URL, fields), args.invoice, args.local_status)
        else:
            rid = canonical_uuid(args.request_id)
            if not rid or not 0 < args.expected_kopecks <= PRICE:
                raise ReconciliationError("invalid refund reference")
            report = reconcile_refund(read_provider(REFUND_URL, {"id": rid}), rid, args.expected_kopecks)
        print(json.dumps(report, ensure_ascii=False))
        return 0 if report["action"] == "no_payment_status_discrepancy" else 2
    except (ReconciliationError, EOFError, KeyboardInterrupt) as e:
        print(json.dumps({"error": str(e) if isinstance(e, ReconciliationError) else "interrupted",
                          "changes_made": False}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())

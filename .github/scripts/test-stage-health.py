import hashlib
import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("stage_health", Path(__file__).with_name("stage-health.py"))
h = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = h
spec.loader.exec_module(h)

NOW = datetime(2026, 12, 6, 18, 0, tzinfo=timezone.utc)
HEADERS = {"content-type": ["application/json; charset=utf-8"], "cache-control": ["no-store"],
           "access-control-allow-origin": [h.STAGE], "access-control-allow-credentials": ["true"]}
PREFLIGHT = {**HEADERS, "access-control-max-age": ["300"], "access-control-allow-methods": ["GET, POST, PUT, OPTIONS"],
             "access-control-allow-headers": ["Content-Type, X-SS-Request"],
             "vary": ["Origin, Access-Control-Request-Method, Access-Control-Request-Headers"]}
TICK = {"storageReadable": True, "active": True, "healthy": True, "lastTick": "2026-12-06T17:55:30.000Z"}


def response(data=None, *, status=401, ms=50, headers=None, raw=None, error=None):
    return h.Response(status, ms, HEADERS if headers is None else headers,
                      raw if raw is not None else json.dumps(data).encode(), error)


def storage(data=TICK, **kwargs):
    return response({"error": "auth", "scheduler": data}, **kwargs)


class StageHealthTests(unittest.TestCase):
    def test_auth_failure_and_no_cookie(self):
        self.assertIsNone(h.auth_check(response({"error": "auth"})))
        self.assertEqual(h.auth_check(response({"error": "auth", "private": "do not log"})), "auth_contract")
        self.assertEqual(h.auth_check(response({"error": "auth"}, headers={**HEADERS, "set-cookie": ["private"]})), "auth_headers")
        self.assertEqual(h.auth_check(response({"error": "auth"}, status=503)), "unexpected_http")
        self.assertEqual(h.auth_check(response({"error": "auth"}, raw=b'{"error":"other","error":"auth"}')), "auth_contract")

    def test_storage_success_and_unreadable(self):
        code, extra = h.storage_check(storage(), NOW)
        self.assertIsNone(code)
        self.assertEqual(extra["heartbeatAgeSeconds"], 270)
        code, extra = h.storage_check(storage({"storageReadable": False,
            "storageFailure": {"kind": "timeout", "phase": "transport_pipeline", "secret": "never"}}), NOW)
        self.assertEqual(code, "storage_unreadable")
        self.assertEqual(extra, {"storageKind": "timeout", "storagePhase": "transport_pipeline"})
        self.assertEqual(h.storage_check(storage({"storageReadable": False,
            "storageFailure": {"kind": ["private"], "phase": "private"}}), NOW)[1],
            {"storageKind": "unknown", "storagePhase": "unknown"})
        self.assertEqual(h.storage_check(response({"error": "auth"}), NOW)[0], "diagnostic_contract")
        self.assertEqual(h.storage_check(storage({**TICK, "storageReadable": "true"}), NOW)[0], "storage_unreadable")

    def test_heartbeat_never_green_when_stale_or_unhealthy(self):
        for tick, code in [
            ({**TICK, "lastTick": "2026-12-06T17:45:00.000Z"}, "heartbeat_stale"),
            ({**TICK, "lastTick": "2026-12-06T18:05:00.000Z"}, "heartbeat_stale"),
            ({**TICK, "lastTick": "2026-12-32T18:00:00.000Z"}, "heartbeat_invalid"),
            ({**TICK, "lastTick": "private"}, "heartbeat_missing"),
            ({**TICK, "active": False}, "heartbeat_stale"),
            ({**TICK, "healthy": False}, "heartbeat_unhealthy"),
            ({**TICK, "storageFailure": {"kind": "timeout"}}, "diagnostic_contract"),
        ]:
            with self.subTest(code=code):
                self.assertEqual(h.storage_check(storage(tick), NOW)[0], code)
        self.assertEqual(h.storage_check(storage(status=504), NOW)[0], "unexpected_http")
        self.assertEqual(h.storage_check(storage(error="network_timeout"), NOW)[0], "network_timeout")

    def test_preflight_denial_cache_and_allowed_contract(self):
        self.assertIsNone(h.cors_check(response(status=204, headers=PREFLIGHT)))
        self.assertIsNone(h.cors_check(response(status=403), denied=True))
        self.assertEqual(h.cors_check(response(status=204, headers=HEADERS)), "cors_allowed")
        self.assertEqual(h.cors_check(response(status=204, headers={**PREFLIGHT, "vary": ["Origin"]})), "cors_contract")
        for value in (["https://untrusted.example"], [h.STAGE, "https://untrusted.example"]):
            self.assertEqual(h.cors_check(response(status=403, headers={**HEADERS, "access-control-allow-origin": value}), denied=True), "cors_denied")
        self.assertEqual(h.cors_check(response(status=403, headers=PREFLIGHT), denied=True), "cors_denied")

    def test_config_pinned_and_content_addressed_assets(self):
        config_headers = {"cache-control": ["no-cache"], "content-type": ["application/javascript"]}
        self.assertIsNone(h.config_check(response(status=200, headers=config_headers,
            raw=b"window.SLIMSPRINT_ACCOUNT_API = 'https://api-stage.slimsprint.ru';")))
        self.assertIsNone(h.config_check(response(status=200, headers={**config_headers, "cache-control": ["no-store"]},
            raw=b"window.SLIMSPRINT_ACCOUNT_API = 'https://api-stage.slimsprint.ru';")))
        self.assertEqual(h.config_check(response(status=200, headers={**config_headers, "cache-control": ["public, max-age=3600"]},
            raw=b"window.SLIMSPRINT_ACCOUNT_API = 'https://api-stage.slimsprint.ru';")), "config_headers")
        for raw in (b"window.SLIMSPRINT_ACCOUNT_API='https://slimsprint.ru';",
                    b"window.SLIMSPRINT_ACCOUNT_API='https://api-stage.slimsprint.ru'; alert(1)"):
            self.assertEqual(h.config_check(response(status=200, headers=config_headers, raw=raw)), "config_target")
        payload = b"const example=1;"
        name = "account." + hashlib.sha256(payload).hexdigest()[:16] + ".js"
        headers = {"content-type": ["application/javascript"], "cache-control": ["public, max-age=31536000, immutable"]}
        self.assertIsNone(h.asset_check(response(status=200, headers=headers, raw=payload), name))
        self.assertEqual(h.asset_check(response(status=200, headers=headers, raw=payload+b" "), name), "asset_digest")
        self.assertEqual(h.asset_check(response(status=200, headers=config_headers, raw=payload), name), "asset_headers")

    def test_html_requires_one_local_asset_per_type(self):
        html_headers = {"content-type": ["text/html"], "cache-control": ["no-cache"]}
        good = b'<form id="loginForm"></form><script src="config.js"></script><script src="account.0123456789abcdef.js"></script><link rel="stylesheet" href="account.0123456789abcdef.css">'
        self.assertEqual(h.html_check(response(status=200, headers=html_headers, raw=good)),
                         (None, {"js": "account.0123456789abcdef.js", "css": "account.0123456789abcdef.css"}))
        for bad in (good.replace(b"account.0123456789abcdef.js", b"https://evil.example/x.js"),
                    good + b'<script src="account.0123456789abcdef.js"></script>', b"not an account page"):
            self.assertEqual(h.html_check(response(status=200, headers=html_headers, raw=bad))[0], "html_contract")

    def test_report_and_exit_code_cannot_hide_partial_outage_or_slow_storage(self):
        body_js, body_css = b"js", b"css"
        files = {f"account.{hashlib.sha256(body).hexdigest()[:16]}.{ext}": body for ext, body in (("js", body_js), ("css", body_css))}
        js, css = files
        html = f'<form id="loginForm"></form><script src="config.js"></script><script src="{js}"></script><link rel="stylesheet" href="{css}">'.encode()
        def fake_probe(url, method="GET", headers=None):
            if url.endswith("/account/"):
                return response(status=200, raw=html, headers={"content-type": ["text/html"], "cache-control": ["no-cache"]})
            if url.endswith("config.js"):
                return response(status=200, raw=b"window.SLIMSPRINT_ACCOUNT_API='https://api-stage.slimsprint.ru';",
                                headers={"content-type": ["application/javascript"], "cache-control": ["no-cache"]})
            name = url.rsplit("/", 1)[-1]
            if name in files:
                return response(status=200, raw=files[name], headers={"content-type": ["application/javascript" if name.endswith(".js") else "text/css"], "cache-control": ["public, max-age=31536000, immutable"]})
            self.assertEqual(url, h.SESSION)
            if method == "OPTIONS":
                return response(status=204, headers=PREFLIGHT) if headers["Origin"] == h.STAGE else response(status=403)
            if "X-SS-Diagnostics" in headers:
                return data.pop(0)
            if "Cookie" in headers:
                self.assertRegex(headers["Cookie"], r"^__Host-ss_session=[A-Za-z0-9_-]{43}$")
            return response({"error": "auth"})
        for data, expected in [([storage(),storage()], 0), ([storage(ms=10001),storage()], 2),
                               ([storage(),storage({"storageReadable": False, "storageFailure": {"kind": "private-secret","phase": "private-secret"}})], 1)]:
            msgs = []
            status = h.run(2, probe=fake_probe, now=lambda: NOW, emit=lambda line, **_: msgs.append(line))
            self.assertEqual(status, expected)
            self.assertNotIn("private-secret", "".join(msgs))
            self.assertNotIn("__Host-ss_session", "".join(msgs))
            report = json.loads(msgs[-1].removeprefix("HEALTH_RESULT "))
            self.assertEqual(report["checks"], 10)
            self.assertEqual(report["failed"], int(expected == 1))

    def test_parser_uses_final_response_headers(self):
        result = h.parse_headers("HTTP/1.1 200 tunnel\nSet-Cookie: proxy\n\nHTTP/2 401\nAccess-Control-Allow-Origin: stage\nAccess-Control-Allow-Origin: other\n")
        self.assertNotIn("set-cookie", result)
        self.assertEqual(result["access-control-allow-origin"], ["stage", "other"])


if __name__ == "__main__":
    unittest.main()

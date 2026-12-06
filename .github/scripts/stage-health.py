#!/usr/bin/env python3
"""Read-only SlimSprint stage health monitor. No real accounts, writes, or response bodies in reports."""
import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import secrets
import statistics
import subprocess
import tempfile

STAGE = "https://stage.slimsprint.ru"
API = "https://api-stage.slimsprint.ru"
SESSION = API + "/session"
ORIGIN = {"Origin": STAGE, "X-SS-Request": "1"}
PREFLIGHT = {"Origin": STAGE, "Access-Control-Request-Method": "GET",
             "Access-Control-Request-Headers": "x-ss-request"}
FAILURE_KINDS = {"timeout", "connect_timeout", "credentials", "permission", "throttled",
                 "network", "not_found", "service", "invalid_response", "unknown"}
FAILURE_PHASES = {"before_transport", "transport_pipeline", "response", "budget", "unknown"}
BODY_LIMIT = 1024 * 1024
ASSET = re.compile(r"account\.([a-f0-9]{16})\.(js|css)\Z")
# Slow reads are a warning, not a fabricated failure. No automatic probe retry.
SLOW_STORAGE_MS = 10000
HEARTBEAT_MAX_SECONDS = 900


@dataclass
class Response:
    status: int
    ms: int
    headers: dict
    body: bytes
    error: str | None = None


def parse_headers(raw):
    headers = {}
    for line in raw.splitlines():
        if line.startswith("HTTP/"):
            headers = {}
        elif ":" in line:
            key, value = line.split(":", 1)
            key = key.strip().lower()
            headers[key] = headers.get(key, []) + [value.strip()]
    return headers


def fetch(url, method="GET", headers=None):
    """curl has a total timeout; no redirects, custom config, or raw output."""
    with tempfile.TemporaryDirectory() as tmp:
        body, head = Path(tmp) / "body", Path(tmp) / "headers"
        args = ["curl", "--disable", "--silent", "--show-error", "--proto", "=https",
                "--connect-timeout", "8", "--max-time", "20", "--max-filesize", str(BODY_LIMIT),
                "--request", method, "--output", str(body), "--dump-header", str(head),
                "--write-out", "%{http_code} %{time_total}"]
        for key, value in (headers or {}).items():
            args += ["--header", key + ": " + value]
        try:
            result = subprocess.run(args + [url], capture_output=True, text=True, timeout=23)
            fields = result.stdout.strip().split()
            status, ms = int(fields[0]), round(float(fields[1]) * 1000)
            if result.returncode:
                error = {28: "network_timeout", 63: "response_too_large", 6: "dns", 7: "connect",
                         35: "tls", 60: "tls"}.get(result.returncode, "transport_error")
                return Response(status, ms, {}, b"", error)
            if not body.exists() or body.stat().st_size > BODY_LIMIT:
                return Response(status, ms, {}, b"", "invalid_body")
            return Response(status, ms, parse_headers(head.read_text(errors="replace")), body.read_bytes())
        except subprocess.TimeoutExpired:
            return Response(0, 23000, {}, b"", "probe_timeout")
        except (OSError, ValueError, IndexError, OverflowError):
            return Response(0, 0, {}, b"", "probe_error")


def header(r, name):
    values = r.headers.get(name, [])
    return values[0] if len(values) == 1 else None


def directives(r):
    return {p.strip().lower() for p in (header(r, "cache-control") or "").split(",")}


def revalidated(r):
    return bool({"no-cache", "no-store"} & directives(r))


def check_base(r, expected):
    if r.error:
        return r.error
    if r.status != expected:
        return "unexpected_http"
    return None


def api_headers(r):
    return (header(r, "access-control-allow-origin") == STAGE
            and header(r, "access-control-allow-credentials") == "true"
            and "no-store" in directives(r) and "set-cookie" not in r.headers)


def unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("Duplicate JSON field")
        obj[key] = value
    return obj


def read_json(r):
    if (header(r, "content-type") or "").split(";", 1)[0].strip().lower() != "application/json":
        return None
    try:
        data = json.loads(r.body, object_pairs_hook=unique_object)
        return data if isinstance(data, dict) else None
    except (ValueError, UnicodeError, RecursionError):
        return None


def auth_check(r):
    err = check_base(r, 401)
    if err:
        return err
    if not api_headers(r) or "access-control-max-age" in r.headers:
        return "auth_headers"
    if read_json(r) != {"error": "auth"}:
        return "auth_contract"
    return None


def storage_check(r, now):
    err = check_base(r, 401)
    if err:
        return err, {}
    if not api_headers(r) or "access-control-max-age" in r.headers:
        return "auth_headers", {}
    body = read_json(r)
    if not body or body.get("error") != "auth" or set(body) != {"error", "scheduler"} or not isinstance(body.get("scheduler"), dict):
        return "diagnostic_contract", {}
    scheduler = body["scheduler"]
    if scheduler.get("storageReadable") is not True:
        failure = scheduler.get("storageFailure")
        failure = failure if isinstance(failure, dict) else {}
        kind, phase = failure.get("kind"), failure.get("phase")
        safe_kind = kind if isinstance(kind, str) and kind in FAILURE_KINDS else "unknown"
        safe_phase = phase if isinstance(phase, str) and phase in FAILURE_PHASES else "unknown"
        return "storage_unreadable", {"storageKind": safe_kind, "storagePhase": safe_phase}
    if "storageFailure" in scheduler:
        return "diagnostic_contract", {}
    heartbeat = scheduler.get("lastTick")
    if not isinstance(heartbeat, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z", heartbeat):
        return "heartbeat_missing", {}
    try:
        age = (now - datetime.fromisoformat(heartbeat.replace("Z", "+00:00"))).total_seconds()
    except ValueError:
        return "heartbeat_invalid", {}
    if age < -60 or age >= HEARTBEAT_MAX_SECONDS or scheduler.get("active") is not True:
        return "heartbeat_stale", {}
    if scheduler.get("healthy") is not True:
        return "heartbeat_unhealthy", {}
    return None, {"heartbeatAgeSeconds": max(0, round(age)), "heartbeatUTC": heartbeat}


def cors_check(r, denied=False):
    err = check_base(r, 403 if denied else 204)
    if err:
        return err
    if "no-store" not in directives(r) or "set-cookie" in r.headers:
        return "cors_cache"
    if denied:
        if r.headers.get("access-control-allow-origin", []) not in ([], [STAGE]) or "access-control-max-age" in r.headers:
            return "cors_denied"
    elif not api_headers(r) or header(r, "access-control-max-age") != "300":
        return "cors_allowed"
    else:
        def tokens(name):
            return {v.strip().lower() for v in (header(r, name) or "").split(",")}
        if ("get" not in tokens("access-control-allow-methods")
                or "x-ss-request" not in tokens("access-control-allow-headers")
                or not {"origin", "access-control-request-method", "access-control-request-headers"} <= tokens("vary")):
            return "cors_contract"
    return None


class AccountHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.login = False
        self.config = 0
        self.assets = {"js": [], "css": []}

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "form" and a.get("id") == "loginForm":
            self.login = True
        if tag == "script" and a.get("src") == "config.js":
            self.config += 1
        val = a.get("src") if tag == "script" else a.get("href") if tag == "link" and a.get("rel") == "stylesheet" else None
        match = ASSET.fullmatch(val or "")
        if match and ((tag == "script" and match[2] == "js") or (tag == "link" and match[2] == "css")):
            self.assets[match[2]].append(val)


def html_check(r):
    err = check_base(r, 200)
    if err:
        return err, {}
    if not (header(r, "content-type") or "").lower().startswith("text/html") or not revalidated(r):
        return "html_headers", {}
    try:
        parser = AccountHTML()
        parser.feed(r.body.decode("utf-8"))
        parser.close()
    except (ValueError, UnicodeError, RecursionError):
        return "html_parse", {}
    if not parser.login or parser.config != 1 or any(len(v) != 1 for v in parser.assets.values()):
        return "html_contract", {}
    return None, {ext: values[0] for ext, values in parser.assets.items()}


def config_check(r):
    err = check_base(r, 200)
    if err:
        return err
    if not revalidated(r) or not re.match(r"^(?:application|text)/javascript", header(r, "content-type") or ""):
        return "config_headers"
    # The published stage config is a single assignment, never JS execution.
    if not re.fullmatch(rb"\s*window\.SLIMSPRINT_ACCOUNT_API\s*=\s*(['\"])https://api-stage\.slimsprint\.ru\1\s*;\s*", r.body):
        return "config_target"
    return None


def asset_check(r, filename):
    err = check_base(r, 200)
    if err:
        return err
    match = ASSET.fullmatch(filename)
    if not match:
        return "asset_reference"
    expected_type = r"^(?:application|text)/javascript" if match[2] == "js" else r"^text/css"
    if not re.match(expected_type, header(r, "content-type") or "") or not {"public", "immutable", "max-age=31536000"} <= directives(r):
        return "asset_headers"
    if hashlib.sha256(r.body).hexdigest()[:16] != match[1]:
        return "asset_digest"
    return None


def run(samples, probe=fetch, now=lambda: datetime.now(timezone.utc), emit=print):
    rows = []
    def record(target, r, problem, extra=None):
        row = {"target": target, "status": r.status, "ms": r.ms,
               "result": "fail" if problem else "slow" if target == "storage" and r.ms >= SLOW_STORAGE_MS else "ok",
               "code": problem or None}
        row.update(extra or {})
        rows.append(row)
        emit("HEALTH_SAMPLE " + json.dumps(row, separators=(",", ":"), ensure_ascii=True), flush=True)

    r = probe(STAGE + "/account/")
    problem, assets = html_check(r)
    record("account_html", r, problem)
    r = probe(STAGE + "/account/config.js")
    record("account_config", r, config_check(r))
    for ext, filename in assets.items():
        r = probe(STAGE + "/account/" + filename)
        record("account_" + ext, r, asset_check(r, filename))
    r = probe(SESSION, "OPTIONS", PREFLIGHT)
    record("cors_allowed", r, cors_check(r))
    r = probe(SESSION, "OPTIONS", {**PREFLIGHT, "Origin": "https://untrusted.example"})
    record("cors_denied", r, cors_check(r, denied=True))
    r = probe(SESSION, headers=ORIGIN)
    record("anonymous_session", r, auth_check(r))
    for _ in range(samples):
        r = probe(SESSION, headers={**ORIGIN, "X-SS-Diagnostics": "reminder-heartbeat"})
        problem, extra = storage_check(r, now())
        record("storage", r, problem, extra)
    # One freshly generated 256-bit nonexistent token exercises the actual session lookup.
    # No account is created, no writes, and the token is never recorded.
    r = probe(SESSION, headers={**ORIGIN, "Cookie": "__Host-ss_session=" + secrets.token_urlsafe(32)})
    record("synthetic_session", r, auth_check(r))
    storage = [r for r in rows if r["target"] == "storage"]
    failures = sum(r["result"] == "fail" for r in rows)
    slow = sum(r["result"] == "slow" for r in rows)
    summary = {"checks": len(rows), "failed": failures, "slow": slow,
               "storagePassed": sum(r["result"] != "fail" for r in storage),
               "storageSamples": len(storage), "storageMedianMs": round(statistics.median(r["ms"] for r in storage)),
               "storageMaxMs": max(r["ms"] for r in storage),
               "verdict": "fail" if failures else "degraded" if slow else "ok"}
    emit("HEALTH_RESULT " + json.dumps(summary, separators=(",", ":")), flush=True)
    return 1 if failures else 2 if slow else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=3, choices=range(1, 6))
    raise SystemExit(run(parser.parse_args().samples))

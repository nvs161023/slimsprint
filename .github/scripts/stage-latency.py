#!/usr/bin/env python3
"""Read-only public stage timing probe. Never send cookies or log response data."""
import argparse
import json
import statistics
import subprocess
import tempfile
from pathlib import Path

STAGE = "https://stage.slimsprint.ru"
API = "https://api-stage.slimsprint.ru"
ORIGIN = "Origin: " + STAGE
TARGETS = {
    "html": (STAGE + "/account/", 200, []),
    "config": (STAGE + "/account/config.js", 200, []),
    "preflight": (API + "/session", 204, [
        "--request", "OPTIONS", "--header", ORIGIN,
        "--header", "Access-Control-Request-Method: GET",
        "--header", "Access-Control-Request-Headers: x-ss-request",
    ]),
    "session": (API + "/session", 401, [
        "--header", ORIGIN, "--header", "X-SS-Request: 1",
    ]),
    "deniedPreflight": (API + "/session", 403, [
        "--request", "OPTIONS", "--header", "Origin: https://untrusted.example",
        "--header", "Access-Control-Request-Method: GET",
        "--header", "Access-Control-Request-Headers: x-ss-request",
    ]),
}
BENCHMARK_TARGETS = ("html", "config", "preflight", "session")


def ms(value):
    return round(1000 * value, 1)


def probe(names, mode):
    """Use one curl process for a sequence so connection reuse is measurable."""
    with tempfile.TemporaryDirectory() as tmp:
        args = ["curl", "--disable"]
        files = []
        for i, name in enumerate(names):
            url, _, options = TARGETS[name]
            if i:
                args.append("--next")
            header_file = Path(tmp) / str(i)
            files.append(header_file)
            args += ["--silent", "--show-error", "--compressed",
                     "--connect-timeout", "10", "--max-time", "15",
                     "--output", "/dev/null", "--dump-header", str(header_file),
                     "--write-out", "%{json}\n", *options, url]
        run = subprocess.run(args, capture_output=True, text=True, timeout=16 * len(names) + 10)
        data = [json.loads(line) for line in run.stdout.splitlines()]
        if len(data) != len(names):
            raise RuntimeError("Missing curl timing results")
        rows = []
        for name, result, header_file in zip(names, data, files):
            fields = {}
            if header_file.exists():
                for line in header_file.read_text(errors="replace").splitlines():
                    if line.startswith("HTTP/"):
                        fields = {}
                    elif ":" in line:
                        key, val = line.split(":", 1)
                        fields[key.lower()] = val.strip()
            def phase(after, before):
                return ms(max(0, result[after] - result[before]))
            age = fields.get("access-control-max-age", "")
            row = {
                "mode": mode, "target": name, "status": result["http_code"],
                "exitCode": result.get("exitcode", run.returncode),
                "newConnections": result["num_connects"],
                "proxyUsed": result.get("proxy_used"), "httpVersion": result["http_version"],
                "dnsMs": ms(result["time_namelookup"]),
                "connectMs": phase("time_connect", "time_namelookup"),
                "tlsAndTunnelMs": phase("time_appconnect", "time_connect"),
                "afterConnectMs": phase("time_starttransfer", "time_pretransfer"),
                "ttfbMs": ms(result["time_starttransfer"]),
                "downloadMs": phase("time_total", "time_starttransfer"),
                "totalMs": ms(result["time_total"]),
                "wireBytes": result["size_download"],
                "preflightMaxAge": int(age) if age.isascii() and age.isdecimal() and len(age) <= 8 else None,
                "noStore": "no-store" in [v.strip().lower() for v in fields.get("cache-control", "").split(",")],
                "originMatches": fields.get("access-control-allow-origin") == STAGE,
                "credentialsAllowed": fields.get("access-control-allow-credentials") == "true",
            }
            print("LATENCY_SAMPLE " + json.dumps(row, separators=(",", ":")), flush=True)
            rows.append(row)
        return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=5, choices=range(2, 8))
    parser.add_argument("--verify-cors", action="store_true", help="Verify successful stage preflight caching and uncached API data")
    args = parser.parse_args()
    if args.verify_cors:
        allowed, read, denied = probe(["preflight", "session", "deniedPreflight"], "verification")
        ok = (all(r["exitCode"] == 0 and r["status"] == TARGETS[r["target"]][1] and r["noStore"]
                  for r in (allowed, read, denied))
              and allowed["preflightMaxAge"] == 300
              and allowed["originMatches"] and allowed["credentialsAllowed"]
              and read["originMatches"] and read["credentialsAllowed"]
              and read["preflightMaxAge"] is None and denied["preflightMaxAge"] is None)
        print("CORS_STAGE_VERIFIED " + str(ok), flush=True)
        return 0 if ok else 1
    rows = []
    for _ in range(args.samples):
        for name in BENCHMARK_TARGETS:
            rows += probe([name], "fresh-process")
    # Repeat within one host, preserving order of the browser-style OPTIONS/GET pair.
    for names in [["html", "config", "html", "config"],
                  ["preflight", "session", "preflight", "session"]]:
        rows += probe(names, "shared-process")
    failed = [r for r in rows if r["exitCode"] or r["status"] != TARGETS[r["target"]][1]]
    for mode in ("fresh-process", "shared-process", "reused-connection"):
        for name in BENCHMARK_TARGETS:
            matching = [r for r in rows if (r["mode"] == mode or
                        (mode == "reused-connection" and r["newConnections"] == 0))
                        and r["target"] == name and r not in failed]
            if matching:
                summary = {"mode": mode, "target": name, "samples": len(matching),
                           "newConnections": sum(r["newConnections"] for r in matching)}
                for field in ("tlsAndTunnelMs", "afterConnectMs", "ttfbMs", "totalMs"):
                    summary[field] = round(statistics.median(r[field] for r in matching), 1)
                print("LATENCY_MEDIAN " + json.dumps(summary, separators=(",", ":")), flush=True)
    print(f"LATENCY_RESULT {len(rows) - len(failed)}/{len(rows)} expected HTTP responses", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

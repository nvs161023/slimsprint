"""Stage-only Cloud Functions deployment. Never emit response bodies or settings."""
import base64
import hashlib
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

BASE = "https://serverless-functions.api.cloud.yandex.net/functions/v1"
OPS = "https://operation.api.cloud.yandex.net/operations"
ORIGIN = "https://stage.slimsprint.ru"
API = "https://api-stage.slimsprint.ru/session"
FOLDER = "b1gg0r73rbon92200col"
TARGETS = {"index.handler": "ajes9rkb7dp11ov2r71r",
           "mail-worker.handler": "ajev4503vmn76uhpp84s"}
FILES = {"core.js", "index.js", "ydb.js", "mail-worker.js", "notifications.js", "payments.js", "payment-core.js", "catalog.json",
         "package.json", "smart-cooking-core.js"}
CONFIG = ("runtime", "entrypoint", "resources", "executionTimeout",
          "serviceAccountId", "environment", "namedServiceAccounts",
          "concurrency", "connectivity", "secrets", "logOptions",
          "storageMounts", "asyncInvocationConfig", "tmpfsSize", "mounts",
          "metadataOptions")
READ_ONLY = {"id", "functionId", "description", "createdAt", "imageSize",
             "status", "tags", "logGroupId", "logGroupIdDeprecated", "@type"}


class DeployError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise DeployError(message)


def request(url, token, body=None, label="Cloud API"):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as result:
            return json.load(result)
    except urllib.error.HTTPError as exc:
        # Even errors might include secret-bearing configuration.
        raise DeployError(f"{label}: HTTP {exc.code}") from None
    except (OSError, ValueError):
        raise DeployError(f"{label}: transport/response error") from None


def query(path, token, **params):
    return request(BASE + path + "?" + urllib.parse.urlencode(params), token,
                   label=path)


def latest(fid, token):
    return query("/versions:byTag", token, functionId=fid, tag="$latest")


def report_tag_count(fid, token):
    """Read-only diagnostic: count tags without logging version configuration."""
    tags = set()
    page = ""
    seen = set()
    while True:
        result = query("/versions", token, functionId=fid, pageSize=100, pageToken=page)
        for version in result.get("versions", []):
            tags.update(str(tag) for tag in version.get("tags", []))
        page = result.get("nextPageToken", "")
        if not page:
            break
        require(page not in seen, "Repeated versions page token")
        seen.add(page)
    print(f"Stage function tag count: {len(tags)} (including $latest). "
          "If at quota, request a quota increase; no tags were removed.", flush=True)
    return len(tags)


def config(version):
    require(not (set(version) - set(CONFIG) - READ_ONLY),
            "Unknown version fields: review API schema before deploying")
    require(not version.get("logGroupId") and not version.get("logGroupIdDeprecated"),
            "Legacy log group configuration requires review")
    return {key: version[key] for key in CONFIG if key in version}


def guard(function, version, target):
    require(function.get("folderId") == FOLDER, "Wrong folder")
    require(function.get("name", "").startswith("slimsprint-") and
            function["name"].endswith("-stage"), "Non-stage function")
    require(version.get("functionId") == function.get("id"), "Wrong version")
    require(version.get("status") == "ACTIVE", "Latest version is not active")
    require(version.get("entrypoint") == target["entrypoint"], "Wrong entrypoint")
    require(version.get("serviceAccountId") == target["serviceAccountId"],
            "Wrong runtime account")
    env = version.get("environment", {})
    require(env.get("ACCOUNT_ORIGIN") == ORIGIN, "Wrong account origin")
    require(version.get("runtime", "").startswith("nodejs"), "Unexpected runtime")
    require(set(version.get("tags", [])) >= {"$latest"}, "Not latest")
    require(not (set(version.get("tags", [])) - {"$latest"} -
                 {t for t in version.get("tags", []) if t.startswith("ci-")}),
            "Custom routing tags require explicit review")
    if target["entrypoint"] == "index.handler":
        require(env.get("YMQ_MAIL_QUEUE_URL", "").endswith("/slimsprint-mail-stage"),
                "Wrong mail queue")
        require(env.get("YDB_DOCUMENT_ENDPOINT", "").endswith("/etn9n8eq8hpmt5lm19a6"),
                "Wrong database")
    config(version)


def discover(manifest, token):
    candidates = []
    visible_count = 0
    if any(not t["id"] for t in manifest["functions"]):
        next_page = ""
        while True:
            result = query("/functions", token, folderId=FOLDER, pageSize=100,
                           pageToken=next_page)
            visible_count += len(result.get("functions", []))
            candidates.extend(f for f in result.get("functions", [])
                              if f.get("name", "").startswith("slimsprint-")
                              and f["name"].endswith("-stage"))
            next_page = result.get("nextPageToken")
            if not next_page:
                break
        print(f"Visible functions: {visible_count}; stage-name candidates: {len(candidates)}", flush=True)
    pairs = []
    for target in manifest["functions"]:
        options = [request(BASE + "/functions/" + target["id"], token,
                           label="Get target function")] if target["id"] else candidates
        matches = []
        for f in options:
            v = latest(f["id"], token)
            entry_match = v.get("entrypoint") == target["entrypoint"]
            account_match = v.get("serviceAccountId") == target["serviceAccountId"]
            print(f"Candidate {f['name']}: target {target['entrypoint']}; entrypoint match={entry_match}; runtime account match={account_match}", flush=True)
            if entry_match and account_match:
                guard(f, v, target)
                matches.append((f, v, target))
        require(len(matches) == 1, f"Expected exactly one matching stage function for {target['entrypoint']}; found {len(matches)}")
        pairs.append(matches[0])
    require(len({f["id"] for f, _, _ in pairs}) == 2, "Duplicate function")
    return pairs


def wait(operation, token):
    deadline = time.monotonic() + 480
    while not operation.get("done"):
        require(time.monotonic() < deadline, "Operation timed out; inspect console before retry")
        time.sleep(5)
        operation = request(OPS + "/" + operation["id"], token, label="Poll operation")
    require("error" not in operation, "Cloud operation failed; inspect console")
    return operation.get("response", {})


def create_version(old, source, description, token):
    body = {**config(old), **source, "functionId": old["functionId"],
            "description": description}
    operation = request(BASE + "/versions", token, body, "Create stage version")
    created = wait(operation, token)
    require(created.get("id"), "Missing new version ID")
    version = latest(old["functionId"], token)
    require(version.get("id") == created["id"] and version.get("status") == "ACTIVE",
            "New version is not active/latest")
    require(config(version) == config(old), "Version settings differ; manual review required")
    print("New active version:", version["id"], flush=True)
    return version


def inspect_payment_gateway(token, expected_function):
    """Read-only permission/route preflight. Never print the gateway spec."""
    base = "https://serverless-apigateway.api.cloud.yandex.net/apigateways/v1/apigateways"
    try:
        candidates, page, seen = [], "", set()
        for _ in range(10):
            data = request(base + "?" + urllib.parse.urlencode({"folderId": FOLDER, "pageSize": 100, "pageToken": page}),
                           token, label="Stage gateway metadata")
            for g in data.get("apiGateways", []):
                if g.get("folderId") == FOLDER and any(d.get("domain") == "api-stage.slimsprint.ru" for d in g.get("attachedDomains", [])):
                    candidates.append(g)
            page = data.get("nextPageToken", "")
            if not page:
                break
            if page in seen:
                raise DeployError("Stage gateway pagination invalid")
            seen.add(page)
        else:
            raise DeployError("Stage gateway pagination incomplete")
        if len(candidates) != 1:
            print("PAYMENT_GATEWAY stage domain not uniquely identified", flush=True)
            return
        g = candidates[0]
        fid = g.get("id", "")
        if not isinstance(fid, str) or not fid.isalnum():
            raise DeployError("Stage gateway id invalid")
        spec = request(base + "/" + fid + ":spec?format=JSON", token, label="Stage gateway specification")
        require(spec.get("apiGatewayId") == fid, "Stage gateway spec mismatch")
        paths = json.loads(spec.get("openapiSpec", "")).get("paths", {})
        def match(path, method):
            op = paths.get(path, {}).get(method, {})
            integration = op.get("x-yc-apigateway-integration", {})
            return integration.get("type") == "cloud_functions" and integration.get("function_id") == expected_function
        print("PAYMENT_GATEWAY " + json.dumps({"stageDomainVerified": True, "gatewayId": fid,
            "knownLoginTarget": match("/login", "post"),
            "checkoutPost": match("/payment/checkout", "post"),
            "checkoutOptions": match("/payment/checkout", "options"),
            "resultPost": match("/payment/result", "post")}, separators=(",", ":")), flush=True)
    except DeployError as exc:
        print("PAYMENT_GATEWAY " + str(exc), flush=True)
    except (ValueError, KeyError, TypeError, AttributeError):
        print("PAYMENT_GATEWAY metadata unavailable", flush=True)


def smoke(diagnostics=False):
    headers = {"Origin": ORIGIN, "X-SS-Request": "1"}
    if diagnostics:
        headers["X-SS-Diagnostics"] = "reminder-heartbeat"
    req = urllib.request.Request(API, headers=headers)
    try:
        urllib.request.urlopen(req, timeout=30).close()
    except urllib.error.HTTPError as exc:
        if diagnostics and exc.code in (429, 502, 503, 504):
            print(f"Stage storage verification unavailable: HTTP {exc.code}", flush=True)
            return {"storageReadable": False, "active": False, "healthy": False}
        require(exc.code == 401 and exc.headers.get("Access-Control-Allow-Origin") == ORIGIN,
                "Stage API smoke check failed")
        data = json.load(exc)
        require(isinstance(data, dict) and data.get("error") == "auth", "Stage API smoke check failed")
        print("Stage API smoke: expected 401 auth + stage CORS", flush=True)
        if diagnostics:
            scheduler = data.get("scheduler")
            require(isinstance(scheduler, dict), "Stage storage diagnostic missing")
            readable = scheduler.get("storageReadable") is True
            active = scheduler.get("active") is True
            healthy = scheduler.get("healthy") is True
            at = scheduler.get("lastTick")
            failure = scheduler.get("storageFailure")
            # Whitelist the diagnostic fields, never log response bodies.
            timestamp = at if isinstance(at, str) and len(at) == 24 and at.endswith("Z") and all(c in "0123456789-T:.Z" for c in at) else "none"
            if not readable:
                if isinstance(failure, dict):
                    kind, phase = failure.get("kind"), failure.get("phase")
                else:
                    kind, phase = None, None
                kind = kind if kind in ("timeout", "connect_timeout", "credentials", "permission", "throttled", "network", "not_found", "service", "invalid_response", "unknown") else "unknown"
                phase = phase if phase in ("before_transport", "transport_pipeline", "response", "budget", "unknown") else "unknown"
                print(f"Stage storage unreadable: kind={kind}, phase={phase}", flush=True)
            print(f"Stage reminder timer: active={active}, healthy={healthy}, latest_tick_utc={timestamp}", flush=True)
            return {"storageReadable": readable, "active": active, "healthy": healthy}
        return
    except (TimeoutError, urllib.error.URLError, OSError):
        if diagnostics:
            print("Stage storage verification unavailable: request failed", flush=True)
            return {"storageReadable": False, "active": False, "healthy": False}
        raise DeployError("Stage API smoke request failed")
    raise DeployError("Stage API unexpectedly accepted unauthenticated request")


def main():
    require(os.environ.get("GITHUB_REPOSITORY") == "nvs161023/slimsprint" and
            os.environ.get("GITHUB_REF") == "refs/heads/account-authentication",
            "Stage deployment allowed only from protected project branch")
    token = os.environ["YC_IAM_TOKEN"]
    manifest = json.loads(pathlib.Path("scripts/stage-backend.json").read_text())
    require(manifest["folderId"] == FOLDER and
            {t["entrypoint"]: t["serviceAccountId"] for t in manifest["functions"]} == TARGETS
            and len(manifest["functions"]) == 2, "Stage manifest mismatch")
    mode = manifest["mode"]
    require(mode in ("preflight", "deploy"), "Unknown deployment mode")
    require(mode != "deploy" or all(t["id"] for t in manifest["functions"]),
            "Pin both verified stage function IDs before enabling deployment")
    archive = pathlib.Path(sys.argv[1]).read_bytes()
    with zipfile.ZipFile(sys.argv[1]) as z:
        require(set(z.namelist()) == FILES and z.testzip() is None, "Unexpected archive")
    require(len(archive) < 3_500_000, "Archive too large for inline deployment")
    digest = hashlib.sha256(archive).hexdigest()
    pairs = discover(manifest, token)
    for f, v, _ in pairs:
        print(f"Verified stage target {f['name']}: {f['id']}, current version {v['id']}", flush=True)
    inspect_payment_gateway(token, next(f["id"] for f, _, t in pairs if t["entrypoint"] == "index.handler"))
    smoke()
    if mode == "preflight":
        print("Preflight passed; no function changed", flush=True)
        return
    # Worker first, so the API cannot produce messages for newer code before worker.
    for f, old, target in reversed(pairs):
        description = "SlimSprint stage artifact " + digest
        if old.get("description") == description:
            print("Already published:", f["name"], flush=True)
            continue
        require(latest(f["id"], token)["id"] == old["id"], "Concurrent manual change detected")
        # Keep previous version available for explicit rollback by copying its code.
        tag = "ci-previous-" + old["id"]
        try:
            wait(request(BASE + "/versions/" + old["id"] + ":setTag", token,
                         {"tag": tag}, "Preserve previous version"), token)
        except DeployError as exc:
            if str(exc) == "Preserve previous version: HTTP 429":
                try:
                    report_tag_count(f["id"], token)
                except DeployError:
                    print("Stage tag count unavailable; check cloud quotas.", flush=True)
            raise
        print(f"Rollback source for {f['name']}: {old['id']}", flush=True)
        create_version(old, {"content": base64.b64encode(archive).decode()},
                       description, token)
    # Do not mark the deployment verified on an HTTP 401 alone.
    for attempt in range(3):
        state = smoke(diagnostics=True)
        if state["storageReadable"]:
            break
        if attempt < 2:
            time.sleep(5)
    else:
        raise DeployError("Stage database read not verified after three attempts")
    # Read-only verification of the actual scheduled invocation; never invoke the timer manually.
    # Up to six minutes covers one full five-minute timer interval plus propagation.
    for attempt in range(13):
        if state["active"] and state["healthy"]:
            break
        if attempt < 12:
            time.sleep(30)
            state = smoke(diagnostics=True)
            require(state["storageReadable"], "Stage storage became unavailable")
    else:
        print("Stage reminder timer is not yet verified; inspect trigger and function logs.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except DeployError as exc:
        print("STOP:", str(exc), file=sys.stderr)
        sys.exit(1)
    except Exception:
        # Avoid tracebacks dumping configuration or credentials.
        print("STOP: unexpected error; inspect code and stage console", file=sys.stderr)
        sys.exit(1)

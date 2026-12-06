"""Read-only stage storage metadata check; never log configuration or secrets."""
import importlib.util
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

spec = importlib.util.spec_from_file_location("stage_deploy", "scripts/deploy-stage-backend.py")
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)


def main():
    d.require(os.environ.get("GITHUB_REPOSITORY") == "nvs161023/slimsprint" and
              os.environ.get("GITHUB_REF") == "refs/heads/account-authentication",
              "Stage branch required")
    token = os.environ["YC_IAM_TOKEN"]
    manifest = json.loads(Path("scripts/stage-backend.json").read_text())
    d.require(manifest["folderId"] == d.FOLDER and
              {t["entrypoint"]: t["serviceAccountId"] for t in manifest["functions"]} == d.TARGETS
              and len(manifest["functions"]) == 2 and all(t["id"] for t in manifest["functions"]),
              "Pinned stage manifest required")
    pairs = d.discover(manifest, token)
    _, version, _ = next(pair for pair in pairs if pair[2]["entrypoint"] == "index.handler")
    env = version.get("environment") or {}
    secret_names = {s.get("environmentVariable") for s in version.get("secrets") or []}
    supplied = lambda name: bool(env.get(name)) or name in secret_names
    endpoint = urlsplit(env["YDB_DOCUMENT_ENDPOINT"])
    safe_host = endpoint.scheme == "https" and endpoint.hostname == "docapi.serverless.yandexcloud.net" and not endpoint.username and not endpoint.password and not endpoint.query and not endpoint.fragment and endpoint.port in (None, 443)
    result = {
        "documentEndpointExpectedHost": bool(safe_host),
        "tableConfigured": supplied("YDB_ACCOUNT_TABLE"),
        "awsAccessKeyBinding": supplied("AWS_ACCESS_KEY_ID"),
        "awsSecretKeyBinding": supplied("AWS_SECRET_ACCESS_KEY"),
        "instanceMetadataDisabled": env.get("AWS_EC2_METADATA_DISABLED", "").lower() == "true",
        "functionVPCConfigured": bool((version.get("connectivity") or {}).get("networkId")),
        "functionLoggingDisabled": (version.get("logOptions") or {}).get("disabled") is True,
    }
    print("STORAGE_CONFIG " + json.dumps(result, separators=(",", ":")), flush=True)
    if not safe_host:
        print("STORAGE_METADATA skipped: unexpected endpoint format", flush=True)
        return
    # The existing stage deployment guard pins the exact database id.
    database_id = endpoint.path.rsplit("/", 1)[-1]
    d.require(database_id == "etn9n8eq8hpmt5lm19a6", "Stage database id mismatch")
    try:
        db = d.request("https://ydb.api.cloud.yandex.net/ydb/v1/databases/" + database_id,
                       token, label="Stage YDB metadata")
    except d.DeployError as exc:
        print("STORAGE_METADATA " + str(exc), flush=True)
        return
    status = db.get("status")
    allowed_status = {"PROVISIONING", "RUNNING", "UPDATING", "ERROR", "DELETING", "STARTING", "STOPPED"}
    print("STORAGE_METADATA " + json.dumps({
        "status": status if status in allowed_status else "UNKNOWN",
        "documentEndpointMatches": db.get("documentApiEndpoint", "").rstrip("/") == env["YDB_DOCUMENT_ENDPOINT"].rstrip("/"),
        "serverless": "serverlessDatabase" in db,
    }, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    try:
        main()
    except d.DeployError as exc:
        print("STORAGE_CHECK_STOP " + str(exc), flush=True)
        raise SystemExit(1)
    except Exception:
        print("STORAGE_CHECK_STOP unexpected metadata error (details withheld)", flush=True)
        raise SystemExit(1)

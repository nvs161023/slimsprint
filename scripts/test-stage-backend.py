import copy
import io
import json
import urllib.error
from contextlib import redirect_stdout
import importlib.util
import pathlib
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("deploy", pathlib.Path(__file__).with_name("deploy-stage-backend.py"))
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)


class StageTests(unittest.TestCase):
    def setUp(self):
        self.target = {"entrypoint": "index.handler", "serviceAccountId": d.TARGETS["index.handler"]}
        self.function = {"id": "test-stage-id", "folderId": d.FOLDER, "name": "slimsprint-api-stage"}
        self.version = {
            "id": "old-version", "functionId": self.function["id"], "status": "ACTIVE",
            "tags": ["$latest"], "runtime": "nodejs22", "entrypoint": "index.handler",
            "serviceAccountId": self.target["serviceAccountId"], "resources": {"memory": "536870912"},
            "executionTimeout": "30s",
            "environment": {"ACCOUNT_ORIGIN": d.ORIGIN,
                "YMQ_MAIL_QUEUE_URL": "https://example.test/slimsprint-mail-stage",
                "YDB_DOCUMENT_ENDPOINT": "https://example.test/etn9n8eq8hpmt5lm19a6"},
            "secrets": [{"id": "fake-secret", "versionId": "fake-version",
                         "key": "key", "environmentVariable": "ACCOUNT_KEY_SECRET"}],
            "logOptions": {"minLevel": "ERROR"}, "concurrency": "1",
        }

    def test_discovery_endpoints(self):
        target = {**self.target, "id": None}
        worker_target = {"entrypoint": "mail-worker.handler", "serviceAccountId": d.TARGETS["mail-worker.handler"], "id": None}
        worker = {**self.function, "id": "worker", "name": "slimsprint-worker-stage"}
        worker_version = {**self.version, "id": "worker-version", "functionId": "worker",
                          "entrypoint": "mail-worker.handler", "serviceAccountId": worker_target["serviceAccountId"]}
        with patch.object(d, "query", return_value={"functions": [self.function, worker]}) as query, \
                patch.object(d, "latest", side_effect=lambda fid, _: self.version if fid == self.function["id"] else worker_version):
            self.assertEqual(len(d.discover({"functions": [target, worker_target]}, "token")), 2)
            self.assertEqual(query.call_args.args[0], "/functions")

    def test_valid(self):
        d.guard(self.function, self.version, self.target)

    def test_fail_closed(self):
        for field, value in [("folderId", "production"), ("name", "slimsprint-api-prod")]:
            with self.subTest(field=field), self.assertRaises(d.DeployError):
                d.guard({**self.function, field: value}, self.version, self.target)
        for field, value in [("serviceAccountId", "production"), ("entrypoint", "other.handler"),
                             ("tags", ["$latest", "production"]), ("status", "CREATING"),
                             ("unrecognizedSetting", True)]:
            with self.subTest(field=field), self.assertRaises(d.DeployError):
                d.guard(self.function, {**self.version, field: value}, self.target)

    def test_wrong_origin_queue_database(self):
        for key in ("ACCOUNT_ORIGIN", "YMQ_MAIL_QUEUE_URL", "YDB_DOCUMENT_ENDPOINT"):
            version = copy.deepcopy(self.version)
            version["environment"][key] = "https://production.example"
            with self.subTest(key=key), self.assertRaises(d.DeployError):
                d.guard(self.function, version, self.target)

    def test_version_copies_settings(self):
        new = {**self.version, "id": "new-version"}
        with patch.object(d, "request", return_value={"done": True, "response": new}) as request, \
                patch.object(d, "latest", return_value=new):
            d.create_version(self.version, {"content": "dGVzdA=="}, "release", "fake-token")
            body = request.call_args.args[2]
            self.assertEqual(body, {**d.config(self.version), "functionId": self.function["id"],
                                    "description": "release", "content": "dGVzdA=="})
            self.assertNotIn("tags", body)
            self.assertNotIn("id", body)

    def test_tag_count_diagnostic_read_only(self):
        pages = [{"versions": [{"tags": ["$latest", "ci-a"]}, {"tags": ["ci-b"]}], "nextPageToken": "p"},
                 {"versions": [{"tags": ["ci-b", "ci-c"]}]}]
        with patch.object(d, "query", side_effect=pages) as query:
            self.assertEqual(d.report_tag_count("stage-id", "token"), 4)
            self.assertEqual(query.call_count, 2)
            self.assertEqual(query.call_args.kwargs["pageToken"], "p")

    def test_detect_changed_config(self):
        new = {**self.version, "id": "new-version", "secrets": []}
        with patch.object(d, "request", return_value={"done": True, "response": new}), \
                patch.object(d, "latest", return_value=new), self.assertRaises(d.DeployError):
            d.create_version(self.version, {"content": "dGVzdA=="}, "release", "fake-token")


class StageSmokeTests(unittest.TestCase):
    def response(self, code, body, origin=d.ORIGIN):
        return urllib.error.HTTPError(d.API, code, "test", {"Access-Control-Allow-Origin": origin},
                                      io.BytesIO(json.dumps(body).encode()))

    def test_sanitized_storage_failure(self):
        for kind, expected in [("connect_timeout", "connect_timeout"), ("secret-data", "unknown")]:
            error = self.response(401, {"error": "auth", "scheduler": {
                "storageReadable": False, "storageFailure": {"kind": kind, "phase": "transport_pipeline"}}})
            output = io.StringIO()
            with patch.object(d.urllib.request, "urlopen", side_effect=error), redirect_stdout(output):
                self.assertEqual(d.smoke(True), {"storageReadable": False, "active": False, "healthy": False})
            self.assertIn(f"kind={expected}, phase=transport_pipeline", output.getvalue())
            self.assertNotIn("secret-data", output.getvalue())

    def test_valid_storage_and_unauthenticated_check(self):
        body = {"error": "auth", "scheduler": {"storageReadable": True, "active": True, "healthy": True}}
        with patch.object(d.urllib.request, "urlopen", side_effect=self.response(401, body)):
            self.assertEqual(d.smoke(True), {"storageReadable": True, "active": True, "healthy": True})
        with patch.object(d.urllib.request, "urlopen", side_effect=self.response(401, {"error": "auth"})):
            self.assertIsNone(d.smoke())

    def test_fail_closed_and_retryable_gateway_error(self):
        for code in (429, 502, 503, 504):
            with patch.object(d.urllib.request, "urlopen", side_effect=self.response(code, {})):
                self.assertFalse(d.smoke(True)["storageReadable"])
        with patch.object(d.urllib.request, "urlopen", side_effect=TimeoutError()):
            self.assertFalse(d.smoke(True)["storageReadable"])
        for error in (self.response(401, {"error": "auth"}), self.response(401, {"error": "auth", "scheduler": {}}, "https://other.invalid"), self.response(403, {})):
            with patch.object(d.urllib.request, "urlopen", side_effect=error), self.assertRaises(d.DeployError):
                d.smoke(True)

class PaymentGatewayTests(unittest.TestCase):
    def test_gateway_read_only_pinned_domain(self):
        target = {"id": "stagegateway", "folderId": d.FOLDER, "attachedDomains": [{"domain": "api-stage.slimsprint.ru"}]}
        prod = {"id": "prodgateway", "folderId": d.FOLDER, "attachedDomains": [{"domain": "api.slimsprint.ru"}]}
        integration = {"x-yc-apigateway-integration": {"type": "cloud_functions", "function_id": "stagefunction"}}
        spec = {"apiGatewayId": "stagegateway", "openapiSpec": json.dumps({"paths": {"/login": {"post": integration}, "/payment/result": {"post": integration}}, "secret": "never-log"})}
        output = io.StringIO()
        with patch.object(d, "request", side_effect=[{"apiGateways": [prod, target]}, spec]) as read, redirect_stdout(output):
            d.inspect_payment_gateway("test-token", "stagefunction")
        self.assertEqual(read.call_count, 2)
        self.assertTrue(all(len(call.args) == 2 for call in read.call_args_list))
        self.assertIn('"checkoutPost":false', output.getvalue())
        self.assertIn('"resultPost":true', output.getvalue())
        self.assertNotIn("never-log", output.getvalue())

    def test_gateway_permission_failure_does_not_change_any_resource(self):
        with patch.object(d, "request", side_effect=d.DeployError("Stage gateway metadata: HTTP 403")) as read, redirect_stdout(io.StringIO()) as output:
            d.inspect_payment_gateway("test-token", "stagefunction")
        self.assertEqual(read.call_count, 1)
        self.assertIn("HTTP 403", output.getvalue())



if __name__ == "__main__":
    unittest.main()

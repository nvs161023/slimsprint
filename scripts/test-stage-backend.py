import copy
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

    def test_detect_changed_config(self):
        new = {**self.version, "id": "new-version", "secrets": []}
        with patch.object(d, "request", return_value={"done": True, "response": new}), \
                patch.object(d, "latest", return_value=new), self.assertRaises(d.DeployError):
            d.create_version(self.version, {"content": "dGVzdA=="}, "release", "fake-token")


if __name__ == "__main__":
    unittest.main()

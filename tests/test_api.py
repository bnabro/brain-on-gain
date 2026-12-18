"""The API and its migrations, against a real Postgres started for the test.

The Lambda function talks to the database through the RDS Data API. Here a stand-in speaks the
same calls (each one checked against AWS's own description of the API) and runs them on Postgres,
so the SQL, the migrations and the per-person filtering are all tested for real.
"""
import base64
import datetime
import decimal
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import uuid
from pathlib import Path

import botocore.session
import pytest
from botocore.validate import validate_parameters

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "api"))
import handler  # noqa: E402
import migrate  # noqa: E402
from dataapi import Database  # noqa: E402

MODEL = botocore.session.get_session().get_service_model("rds-data")


def postgres_bin():
    found = shutil.which("initdb")
    if found:
        return Path(found).parent
    versions = sorted(Path("/usr/lib/postgresql").glob("*/bin/initdb"))
    return versions[-1].parent if versions else None


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    bin_dir = postgres_bin()
    if os.geteuid() == 0:
        pytest.skip("Postgres won't run as root; run the tests as an ordinary user")
    if not bin_dir:
        if os.environ.get("CI"):
            pytest.fail("Postgres isn't installed")
        pytest.skip("needs Postgres installed (initdb, pg_ctl): brew install postgresql")
    folder = tmp_path_factory.mktemp("pg")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    subprocess.run([bin_dir / "initdb", "-D", folder / "data", "-U", "brainongain", "--auth=trust"], check=True, capture_output=True)
    subprocess.run([bin_dir / "pg_ctl", "-D", folder / "data", "-o", f"-p {port} -k {folder} -c listen_addresses=127.0.0.1",
                    "-l", folder / "log", "-w", "start"], check=True, capture_output=True)
    yield port
    subprocess.run([bin_dir / "pg_ctl", "-D", folder / "data", "-m", "immediate", "stop"], capture_output=True)


class DataAPI:
    """The RDS Data API's calls, run on a real Postgres."""

    def __init__(self, port):
        import psycopg
        self.connect = lambda: psycopg.connect(host="127.0.0.1", port=port, user="brainongain", dbname="postgres")
        self.open = {}

    def check(self, operation, args):
        validate_parameters(args, MODEL.operation_model(operation).input_shape)

    @staticmethod
    def plain(v):
        if isinstance(v, (datetime.datetime, datetime.date)):
            return v.isoformat(sep=" ")
        if isinstance(v, (uuid.UUID, decimal.Decimal)):
            return str(v)
        return v

    def execute_statement(self, **a):
        self.check("ExecuteStatement", a)
        values = {}
        for p in a.get("parameters", []):
            (kind, v), = p["value"].items()
            values[p["name"]] = None if kind == "isNull" else v
        sql = re.sub(r"(?<!:):([A-Za-z_]\w*)", r"%(\1)s", a["sql"])
        conn = self.open.get(a.get("transactionId")) or self.connect()
        cur = conn.execute(sql, values)
        rows = [{c.name: self.plain(v) for c, v in zip(cur.description, row)} for row in cur.fetchall()] if cur.description else []
        if not a.get("transactionId"):
            conn.commit()
            conn.close()
        reply = {"numberOfRecordsUpdated": max(cur.rowcount, 0)}
        if a.get("formatRecordsAs") == "JSON":
            reply["formattedRecords"] = json.dumps(rows)
        return reply

    def begin_transaction(self, **a):
        self.check("BeginTransaction", a)
        tid = base64.b64encode(os.urandom(12)).decode()
        self.open[tid] = self.connect()
        return {"transactionId": tid}

    def commit_transaction(self, **a):
        self.check("CommitTransaction", a)
        conn = self.open.pop(a["transactionId"])
        conn.commit()
        conn.close()
        return {"transactionStatus": "Transaction Committed"}

    def rollback_transaction(self, **a):
        self.check("RollbackTransaction", a)
        conn = self.open.pop(a["transactionId"])
        conn.rollback()
        conn.close()
        return {"transactionStatus": "Rollback Complete"}


@pytest.fixture
def db(server):
    database = Database(DataAPI(server), "arn:aws:rds:us-east-2:1:cluster:test", "arn:aws:secretsmanager:us-east-2:1:secret:test", "postgres")
    database.query("drop schema public cascade")
    database.query("create schema public")
    migrate.migrate(database, log=lambda *_: None)
    return database


def call(db, method, path, body=None, user="alice", raw=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method}}}
    if user:
        event["requestContext"]["authorizer"] = {"jwt": {"claims": {"sub": user}}}
    if body is not None or raw is not None:
        event["body"] = raw if raw is not None else json.dumps(body)
    reply = handler.main(event, db=db)
    assert reply["headers"]["cache-control"] == "no-store"  # never kept by CloudFront or the browser
    return reply["statusCode"], json.loads(reply["body"])


# --- migrations -----------------------------------------------------------------------

def test_migrations_run_once(db):
    assert migrate.migrate(db, log=lambda *_: None) == []
    assert [r["version"] for r in db.query("select version from schema_migrations")] == ["001_accounts"]


def test_a_failing_migration_changes_nothing(db, tmp_path):
    (tmp_path / "001_accounts.sql").write_text("select 1;")
    (tmp_path / "002_half_done.sql").write_text("create table half (id int);\ncreate table broken (id nonsense_type);\n")
    with pytest.raises(Exception):
        migrate.migrate(db, folder=tmp_path, log=lambda *_: None)
    assert db.query("select to_regclass('public.half') as t") == [{"t": None}]
    assert {r["version"] for r in db.query("select version from schema_migrations")} == {"001_accounts"}


def test_migration_files_are_named_in_order():
    names = [p.name for p in migrate.migrations()]
    assert names == sorted(names) and names[0] == "001_accounts.sql"


# --- the API --------------------------------------------------------------------------

def test_health_needs_no_sign_in_and_no_database():
    reply = handler.main({"rawPath": "/api/health", "requestContext": {"http": {"method": "GET"}}}, db=object())
    assert reply["statusCode"] == 200


def test_everything_else_needs_a_sign_in(db):
    assert call(db, "GET", "/api/designs", user=None) == (401, {"error": "Sign in first."})


def test_progress_round_trips(db):
    assert call(db, "GET", "/api/progress") == (200, {"progress": None})
    mine = {"depth": "engineer", "lessons": {"fuzz": {"player": True, "answered": {"feedback": True}}}}
    assert call(db, "PUT", "/api/progress", {"progress": mine})[0] == 200
    assert call(db, "GET", "/api/progress") == (200, {"progress": mine})
    assert call(db, "GET", "/api/progress", user="bob") == (200, {"progress": None})


def test_designs_can_be_saved_listed_opened_changed_and_deleted(db):
    doc = {"parts": {"R1": {"kind": "resistor", "value": "10k"}}, "wires": [[0, 0, 10, 0]]}
    status, made = call(db, "POST", "/api/designs", {"name": "  My fuzz  ", "doc": doc})
    assert status == 201 and made["design"]["name"] == "My fuzz"
    design = made["design"]["id"]

    status, listed = call(db, "GET", "/api/designs")
    assert [d["name"] for d in listed["designs"]] == ["My fuzz"] and "doc" not in listed["designs"][0]
    assert call(db, "GET", f"/api/designs/{design}")[1]["design"]["doc"] == doc

    assert call(db, "PUT", f"/api/designs/{design}", {"name": "Brighter fuzz"})[0] == 200
    assert call(db, "PUT", f"/api/designs/{design}", {"doc": {**doc, "note": "more treble"}})[0] == 200
    opened = call(db, "GET", f"/api/designs/{design}")[1]["design"]
    assert opened["name"] == "Brighter fuzz" and opened["doc"]["note"] == "more treble"

    assert call(db, "DELETE", f"/api/designs/{design}") == (200, {"deleted": True})
    assert call(db, "GET", f"/api/designs/{design}")[0] == 404


def test_nobody_can_see_or_touch_anyone_elses_designs(db):
    design = call(db, "POST", "/api/designs", {"name": "Alice's", "doc": {}})[1]["design"]["id"]
    assert call(db, "GET", "/api/designs", user="bob") == (200, {"designs": []})
    for method, body in (("GET", None), ("PUT", {"name": "mine now"}), ("DELETE", None)):
        assert call(db, method, f"/api/designs/{design}", body, user="bob")[0] == 404
    assert call(db, "GET", f"/api/designs/{design}")[1]["design"]["name"] == "Alice's"


def test_newest_designs_come_first(db):
    for name in ("first", "second", "third"):
        call(db, "POST", "/api/designs", {"name": name, "doc": {}})
    assert [d["name"] for d in call(db, "GET", "/api/designs")[1]["designs"]] == ["third", "second", "first"]


@pytest.mark.parametrize("body,status,says", [
    ({"name": "", "doc": {}}, 400, "name"),
    ({"name": "x" * 101, "doc": {}}, 400, "name"),
    ({"name": "fine"}, 400, "circuit"),
    ({"name": "fine", "doc": [1, 2]}, 400, "circuit"),
    ({"name": "big", "doc": {"x": "y" * 300_000}}, 413, "too big"),
])
def test_bad_designs_are_refused_with_a_reason(db, body, status, says):
    got, reply = call(db, "POST", "/api/designs", body)
    assert got == status and says in reply["error"]


def test_requests_that_are_not_json_are_refused(db):
    assert call(db, "POST", "/api/designs", raw="{not json")[0] == 400
    assert call(db, "POST", "/api/designs", raw="[]")[0] == 400


def test_unknown_paths_ids_and_methods(db):
    assert call(db, "GET", "/api/nothing")[0] == 404
    assert call(db, "GET", "/api/designs/not-a-uuid")[0] == 404
    assert call(db, "DELETE", "/api/designs")[0] == 405


def test_there_is_a_limit_on_how_many_designs(db, monkeypatch):
    monkeypatch.setattr(handler, "MAX_DESIGNS", 2)
    for name in ("a", "b"):
        assert call(db, "POST", "/api/designs", {"name": name, "doc": {}})[0] == 201
    status, reply = call(db, "POST", "/api/designs", {"name": "c", "doc": {}})
    assert status == 409 and "Delete one" in reply["error"]


def test_a_sleeping_database_gets_a_retry_answer():
    class Asleep:
        class DatabaseResumingException(Exception):
            pass

        def execute_statement(self, **a):
            raise self.DatabaseResumingException("resuming")

    clock = iter(range(0, 1000, 2))
    db = Database(Asleep(), "arn", "secret", "db", wait=20, sleep=lambda s: None, clock=lambda: next(clock))
    reply = handler.main({"rawPath": "/api/designs", "requestContext": {"http": {"method": "GET"}, "authorizer": {"jwt": {"claims": {"sub": "a"}}}}}, db=db)
    assert reply["statusCode"] == 503 and reply["headers"]["retry-after"] == "5" and json.loads(reply["body"])["waking"]

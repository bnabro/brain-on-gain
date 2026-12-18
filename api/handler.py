"""The Your Brain on Gain API, one Lambda function behind API Gateway at /api.

API Gateway checks the sign-in token before a request gets here (except /api/health), and
passes on who the person is as `sub`, Cognito's permanent id for them. Everything a person
reads or writes is filtered by that id, never by anything they send.

    GET    /api/health              is the API up (no sign-in, no database)
    GET    /api/progress            what you've finished
    PUT    /api/progress            save it
    GET    /api/designs             your saved designs, newest first, without their contents
    POST   /api/designs             save a new one: {"name", "doc"}
    GET    /api/designs/{id}        one design, with its contents
    PUT    /api/designs/{id}        change its name or contents
    DELETE /api/designs/{id}        delete it
"""
import json
import os
import re

from dataapi import Database, Waking

MAX_BODY = 256 * 1024  # bytes; a big schematic is a few tens of kilobytes
MAX_DESIGNS = 200
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

_db = None


def database():
    global _db
    if _db is None:  # made once per Lambda container, on first use
        import boto3
        _db = Database(boto3.client("rds-data"), os.environ["CLUSTER_ARN"], os.environ["SECRET_ARN"], os.environ["DATABASE"])
    return _db


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


def reply(status, body=None, headers=None):
    return {"statusCode": status, "headers": {"content-type": "application/json", "cache-control": "no-store", **(headers or {})},
            "body": json.dumps(body if body is not None else {})}


def read_body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        import base64
        raw = base64.b64decode(raw).decode()
    if len(raw.encode()) > MAX_BODY:
        raise Problem(413, "That's too big to save.")
    try:
        body = json.loads(raw or "null")
    except ValueError:
        raise Problem(400, "The request wasn't valid JSON.") from None
    if not isinstance(body, dict):
        raise Problem(400, "Send a JSON object.")
    return body


def name_of(body):
    name = body.get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 100:
        raise Problem(400, "Give the design a name of up to 100 characters.")
    return name.strip()


def doc_of(body):
    doc = body.get("doc")
    if not isinstance(doc, dict):
        raise Problem(400, "A design needs its circuit, as a JSON object.")
    return doc


def design_id(path_id):
    if not UUID.match(path_id or ""):
        raise Problem(404, "There's no such design.")
    return path_id


# --- what each route does -------------------------------------------------------------

def get_progress(db, user, event):
    # jsonb comes back as text and is parsed here, so it reads the same whatever the Data API does with jsonb
    row = db.one("select cast(data as text) as data from progress where user_id = :user", user=user)
    return reply(200, {"progress": json.loads(row["data"]) if row else None})


def put_progress(db, user, event):
    body = read_body(event)
    data = body.get("progress")
    if not isinstance(data, dict):
        raise Problem(400, "Send your progress as {\"progress\": {...}}.")
    db.query("insert into progress (user_id, data) values (:user, cast(:data as jsonb)) "
             "on conflict (user_id) do update set data = excluded.data, updated_at = now()", user=user, data=data)
    return reply(200, {"saved": True})


def list_designs(db, user, event):
    rows = db.query("select id, name, created_at, updated_at from designs where user_id = :user order by updated_at desc", user=user)
    return reply(200, {"designs": rows})


def create_design(db, user, event):
    body = read_body(event)
    name, doc = name_of(body), doc_of(body)
    count = db.one("select count(*) as n from designs where user_id = :user", user=user)["n"]
    if count >= MAX_DESIGNS:
        raise Problem(409, f"You can keep up to {MAX_DESIGNS} designs. Delete one to save another.")
    row = db.one("insert into designs (user_id, name, doc) values (:user, :name, cast(:doc as jsonb)) returning id, created_at, updated_at",
                 user=user, name=name, doc=doc)
    return reply(201, {"design": {"name": name, **row}})


def get_design(db, user, event):
    row = db.one("select id, name, cast(doc as text) as doc, created_at, updated_at from designs where id = cast(:id as uuid) and user_id = :user",
                 id=design_id(event["pathParameters"]["id"]), user=user)
    if not row:
        raise Problem(404, "There's no such design.")
    return reply(200, {"design": {**row, "doc": json.loads(row["doc"])}})


def update_design(db, user, event):
    body = read_body(event)
    changes, params = [], {"id": design_id(event["pathParameters"]["id"]), "user": user}
    if "name" in body:
        changes.append("name = :name")
        params["name"] = name_of(body)
    if "doc" in body:
        changes.append("doc = cast(:doc as jsonb)")
        params["doc"] = doc_of(body)
    if not changes:
        raise Problem(400, "Send a new name, a new doc, or both.")
    row = db.one(f"update designs set {', '.join(changes)}, updated_at = now() "
                 "where id = cast(:id as uuid) and user_id = :user returning id, name, updated_at", **params)
    if not row:
        raise Problem(404, "There's no such design.")
    return reply(200, {"design": row})


def delete_design(db, user, event):
    row = db.one("delete from designs where id = cast(:id as uuid) and user_id = :user returning id",
                 id=design_id(event["pathParameters"]["id"]), user=user)
    if not row:
        raise Problem(404, "There's no such design.")
    return reply(200, {"deleted": True})


ROUTES = {
    ("GET", "/api/progress"): get_progress,
    ("PUT", "/api/progress"): put_progress,
    ("GET", "/api/designs"): list_designs,
    ("POST", "/api/designs"): create_design,
    ("GET", "/api/designs/{id}"): get_design,
    ("PUT", "/api/designs/{id}"): update_design,
    ("DELETE", "/api/designs/{id}"): delete_design,
}


def route(event):
    """Which handler a request is for, by method and path, with {id} filled in."""
    method, path = event["requestContext"]["http"]["method"], event.get("rawPath", "").rstrip("/")
    match = re.fullmatch(r"/api/designs/([^/]+)", path)
    if match:
        event["pathParameters"] = {"id": match.group(1)}
        path = "/api/designs/{id}"
    if (method, path) in ROUTES:
        return ROUTES[(method, path)]
    if any(p == path for _, p in ROUTES):
        raise Problem(405, "That method isn't allowed here.")
    raise Problem(404, "There's nothing here.")


def main(event, context=None, db=None):
    try:
        if event.get("rawPath", "").rstrip("/") == "/api/health":
            return reply(200, {"ok": True})
        handler = route(event)
        claims = event["requestContext"].get("authorizer", {}).get("jwt", {}).get("claims", {})
        user = claims.get("sub")
        if not user:
            raise Problem(401, "Sign in first.")
        db = db or database()
        db.query("insert into users (id) values (:user) on conflict (id) do update set seen_at = now()", user=user)
        return handler(db, user, event)
    except Problem as p:
        return reply(p.status, {"error": p.message})
    except Waking:
        return reply(503, {"error": "The database is waking up. Try again in a few seconds.", "waking": True}, {"retry-after": "5"})

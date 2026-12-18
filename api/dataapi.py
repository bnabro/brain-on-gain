"""A small client for the RDS Data API: SQL over HTTPS, with AWS permissions instead of a network path.

The database pauses when idle and wakes when asked, which takes about 15 seconds. Calls keep
trying until a deadline, then raise Waking so the caller can tell the person to try again.
"""
import json
import time


class Waking(Exception):
    """The database is still waking up. Try again in a few seconds."""


def value(v):
    """A Python value as a Data API parameter value."""
    if v is None:
        return {"isNull": True}
    if isinstance(v, bool):
        return {"booleanValue": v}
    if isinstance(v, int):
        return {"longValue": v}
    if isinstance(v, (dict, list)):
        return {"stringValue": json.dumps(v)}
    return {"stringValue": str(v)}


class Database:
    def __init__(self, client, cluster_arn, secret_arn, database, wait=20, sleep=time.sleep, clock=time.monotonic):
        self.client, self.cluster_arn, self.secret_arn, self.database = client, cluster_arn, secret_arn, database
        self.wait, self.sleep, self.clock = wait, sleep, clock

    def _call(self, operation, **args):
        deadline = self.clock() + self.wait
        while True:
            try:
                return getattr(self.client, operation)(resourceArn=self.cluster_arn, secretArn=self.secret_arn, **args)
            except Exception as error:
                if "DatabaseResuming" not in type(error).__name__:
                    raise
                if self.clock() >= deadline:
                    raise Waking() from None
                self.sleep(2)

    def query(self, sql, transaction=None, **params):
        """Run one statement. Rows come back as dicts; jsonb columns come back already parsed."""
        args = {"database": self.database, "sql": sql, "formatRecordsAs": "JSON",
                "parameters": [{"name": k, "value": value(v)} for k, v in params.items()]}
        if transaction:
            args["transactionId"] = transaction
        reply = self._call("execute_statement", **args)
        return json.loads(reply.get("formattedRecords") or "[]")

    def one(self, sql, **params):
        rows = self.query(sql, **params)
        return rows[0] if rows else None

    def transaction(self, statements):
        """Run several statements together: all of them, or none."""
        tid = self._call("begin_transaction", database=self.database)["transactionId"]
        try:
            for sql in statements:
                self.query(sql, transaction=tid)
        except Exception:
            self._call("rollback_transaction", transactionId=tid)
            raise
        self._call("commit_transaction", transactionId=tid)

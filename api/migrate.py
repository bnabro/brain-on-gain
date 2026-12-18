"""Bring the database's tables up to date: run each file in api/migrations once, in order.

Each file runs inside a transaction, so it applies completely or not at all. Statements are
separated by a semicolon at the end of a line; keep each statement free of other semicolons.

Usage: python api/migrate.py   (reads CLUSTER_ARN, SECRET_ARN and DATABASE from the environment)
"""
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
MIGRATIONS = HERE / "migrations"
NAME = re.compile(r"^(\d{3})_[a-z0-9_]+\.sql$")


def migrations(folder=MIGRATIONS):
    files = sorted(p for p in folder.glob("*.sql"))
    for p in files:
        if not NAME.match(p.name):
            raise SystemExit(f"{p.name}: name migrations like 002_what_it_does.sql")
    numbers = [p.name[:3] for p in files]
    if len(set(numbers)) != len(numbers):
        raise SystemExit("two migrations share a number")
    return files


def statements(text):
    text = "\n".join(line for line in text.splitlines() if not line.strip().startswith("--"))
    return [s.strip() for s in re.split(r";\s*$", text, flags=re.M) if s.strip()]


def migrate(db, folder=MIGRATIONS, log=print):
    db.query("create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())")
    done = {row["version"] for row in db.query("select version from schema_migrations")}
    applied = []
    for path in migrations(folder):
        version = path.stem
        if version in done:
            continue
        log(f"Applying {path.name}")
        db.transaction(statements(path.read_text()) + [f"insert into schema_migrations (version) values ('{version}')"])
        applied.append(version)
    if not applied:
        log("Already up to date")
    return applied


def main():
    import boto3
    from dataapi import Database
    db = Database(boto3.client("rds-data"), os.environ["CLUSTER_ARN"], os.environ["SECRET_ARN"], os.environ["DATABASE"], wait=300)
    migrate(db)
    return 0


if __name__ == "__main__":
    sys.path.insert(0, str(HERE))
    sys.exit(main())

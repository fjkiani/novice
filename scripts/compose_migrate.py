#!/usr/bin/env python3
"""compose_migrate.py — one-shot DB bootstrap for `docker compose up`.

Applies db/sql/*.sql in lexical order (001..008), then the demo seed
(novice-web/e2e/seed.sql: guardian + child Ada + a blunder fixture) and the
CC0 Lichess puzzle slice. All steps are idempotent (ON CONFLICT DO NOTHING /
guarded), so compose restarts are safe.

env: DATABASE_URL (set by compose to the db service).
"""
import glob
import os
import subprocess
import sys

import psycopg

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SQL_DIR = os.path.join(REPO, "db", "sql")
DEMO_SEED = os.path.join(REPO, "novice-web", "e2e", "seed.sql")


def main() -> int:
    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 1
    files = sorted(glob.glob(os.path.join(SQL_DIR, "*.sql")))
    if not files:
        print(f"no SQL migrations found in {SQL_DIR}", file=sys.stderr)
        return 1
    with psycopg.connect(url) as conn, conn.cursor() as cur:
        # ledger: the raw SQL files use bare CREATE TABLE, so re-runs are
        # skipped per-file instead of relying on IF NOT EXISTS
        cur.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            "filename text PRIMARY KEY, applied_at timestamptz DEFAULT now())"
        )
        cur.execute("SELECT filename FROM schema_migrations")
        done = {r[0] for r in cur.fetchall()}
        for path in files:
            name = os.path.basename(path)
            if name in done:
                print(f"[migrate] {name} already applied — skipping")
                continue
            print(f"[migrate] applying {name}")
            with open(path) as f:
                cur.execute(f.read())
            cur.execute("INSERT INTO schema_migrations (filename) VALUES (%s)", (name,))
        if os.path.exists(DEMO_SEED):
            print("[migrate] applying demo seed (guardian + child Ada; idempotent)")
            with open(DEMO_SEED) as f:
                cur.execute(f.read())
        conn.commit()
    print("[migrate] seeding CC0 puzzle slice (2,000 rows, idempotent)")
    r = subprocess.run([sys.executable, os.path.join(REPO, "scripts", "seed_lichess_cc0.py")])
    if r.returncode != 0:
        return r.returncode
    print("[migrate] DONE — schema 001-008 + demo seed + puzzles ready")
    return 0


if __name__ == "__main__":
    sys.exit(main())

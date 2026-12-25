"""db.py — psycopg (v3) connection helpers for the FastAPI worker."""
import os
import psycopg

DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://postgres@/novice_test?host=/workspace/pgtmp&port=5433")

def get_conn():
    return psycopg.connect(DATABASE_URL)

def fetch_one(sql: str, params: tuple = ()):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        row = cur.fetchone()
        return row

def execute(sql: str, params: tuple = ()) -> list:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        if cur.description:
            return cur.fetchall()
        conn.commit()
        return []

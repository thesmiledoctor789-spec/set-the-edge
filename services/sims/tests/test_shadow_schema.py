"""Dev-side schema compatibility; probes are temporary and rolled back."""
import os
from pathlib import Path

import pytest


@pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="Development database required")
def test_shadow_boolean_check_rewrite_preserves_rows_and_invariant():
    import psycopg
    from src.simlab_store import connect

    assert "CHECK (singleton IS TRUE)" in Path("migrations/009_shadow_track.sql").read_text()
    sql = Path("migrations/010_shadow_control_check.sql").read_text().replace(
        "public.ledger_shadow_control", "pg_temp.shadow_control_probe")
    conn = connect()
    try:
        conn.execute("""
            CREATE TEMP TABLE shadow_control_probe (
                singleton boolean PRIMARY KEY DEFAULT true
                    CONSTRAINT ledger_shadow_control_singleton_check CHECK (singleton),
                enabled_at timestamptz NOT NULL DEFAULT now()
            )
        """)
        conn.execute("INSERT INTO shadow_control_probe(enabled_at) VALUES('2026-01-01T00:00:00Z')")
        before = conn.execute("SELECT * FROM shadow_control_probe").fetchall()
        for _ in range(2):
            conn.execute(sql)
            assert conn.execute("SELECT * FROM shadow_control_probe").fetchall() == before
        constraint = conn.execute("""
            SELECT pg_get_constraintdef(oid) AS definition, convalidated
            FROM pg_constraint WHERE conrelid='pg_temp.shadow_control_probe'::regclass
            AND conname='ledger_shadow_control_singleton_check'
        """).fetchone()
        assert constraint["definition"] == "CHECK ((singleton IS TRUE))"
        assert constraint["convalidated"] is True
        for value, error in ((False, psycopg.errors.CheckViolation),
                             (None, psycopg.errors.NotNullViolation),
                             (True, psycopg.errors.UniqueViolation)):
            with pytest.raises(error):
                with conn.transaction():
                    conn.execute("INSERT INTO shadow_control_probe(singleton) VALUES(%s)", (value,))
    finally:
        conn.rollback()
        conn.close()

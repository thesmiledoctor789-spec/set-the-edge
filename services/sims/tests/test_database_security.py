"""Catalog-only audits and rolled-back security setup. No real pick is locked."""
from pathlib import Path
from unittest.mock import Mock

import psycopg
import pytest

from src import database_security as security, simlab_store as store

ROOT = Path(__file__).resolve().parents[1]
VERIFY = (ROOT/"scripts/verify-database-security.sql").read_text()


@pytest.fixture
def conn():
    connection = store.connect()
    try:
        yield connection
    finally:
        connection.rollback()
        connection.close()


def failures(rows):
    return [r for r in rows if r["Status"] != "PASS"]


def test_development_security_matches_reviewed_setup(conn):
    assert not failures(security.check(conn))


def test_setup_is_atomic_idempotent_and_matches_development(conn):
    before = list(conn.execute(VERIFY))
    assert len(before) == 9 and all(r["status"] == "PASS" for r in before)
    for _ in range(2):
        conn.execute(security.SETUP.read_text())
        assert list(conn.execute(VERIFY)) == before
        assert not failures(security.check(conn))
    # Fixture rolls back role, grant and trigger DDL, without touching any picks.


@pytest.mark.parametrize("mode", ["DISABLE", "ENABLE REPLICA"])
def test_disabled_or_replica_only_trigger_fails(conn, mode):
    conn.execute(f"ALTER TABLE ledger_picks {mode} TRIGGER ledger_picks_immutable")
    failed = failures(security.check(conn))
    assert any("ledger_picks_immutable" in r["Requirement"] for r in failed)


def test_missing_trigger_remains_visible_in_sql_and_diagnostics(conn):
    conn.execute("DROP TRIGGER ledger_shadow_props_guard ON ledger_shadow_props")
    row = next(r for r in conn.execute(VERIFY) if r["trigger_name"] == "ledger_shadow_props_guard")
    assert row["status"] == "FAIL"
    assert any("ledger_shadow_props_guard" in r["Requirement"] for r in failures(security.check(conn)))


@pytest.mark.parametrize("privilege", ["SELECT", "SELECT(payload)"])
def test_reader_private_access_is_detected(conn, privilege):
    conn.execute(f"GRANT {privilege} ON ledger_shadow_runs TO ledger_public_reader")
    failed = failures(security.check(conn))
    assert any(r["Requirement"] == "ledger_shadow_runs / SELECT" for r in failed)


def test_missing_role_does_not_crash_or_false_pass(conn):
    class MissingRole:
        def execute(self, sql, params=None):
            if "FROM pg_roles WHERE rolname=" in sql:
                return Mock(fetchone=lambda: None)
            return conn.execute(sql, params)
    failed = failures(security.check(MissingRole()))
    assert any(r["Requirement"] == "Restricted public reader exists" for r in failed)
    assert any(r["Requirement"] == "ledger_public_versions / SELECT" for r in failed)


def test_changed_guard_body_is_detected(conn):
    class WrongBody:
        def execute(self, sql, params=None):
            cursor = conn.execute(sql, params)
            if "SELECT p.proname,p.prosrc" in sql:
                return [dict(row, prosrc="BEGIN RETURN NEW; END") for row in cursor]
            return cursor
    failed = failures(security.check(WrongBody()))
    assert sum(r["Category"] == "Function" for r in failed) == 4


def test_preflight_failure_leaves_security_unchanged(conn):
    before = list(conn.execute(VERIFY))
    conn.execute("SAVEPOINT setup_failure")
    broken = security.SETUP.read_text().replace("'ledger_picks'", "'missing_security_table'", 1)
    with pytest.raises(psycopg.errors.RaiseException, match="Publish the normal table schema first"):
        conn.execute(broken)
    conn.execute("ROLLBACK TO SAVEPOINT setup_failure")
    assert list(conn.execute(VERIFY)) == before


def test_official_guard_blocks_mutations_on_a_temporary_probe_only(conn):
    conn.execute("CREATE TEMP TABLE security_mutation_probe(value integer)")
    conn.execute("INSERT INTO security_mutation_probe VALUES(1)")
    conn.execute("CREATE TRIGGER security_probe BEFORE UPDATE OR DELETE OR TRUNCATE "
                 "ON security_mutation_probe FOR EACH STATEMENT "
                 "EXECUTE FUNCTION public.ledger_reject_pick_mutation()")
    for statement in ("UPDATE security_mutation_probe SET value=2",
                      "DELETE FROM security_mutation_probe", "TRUNCATE security_mutation_probe"):
        conn.execute("SAVEPOINT mutation_probe")
        with pytest.raises(psycopg.errors.RaiseException, match="Official picks are append-only"):
            conn.execute(statement)
        conn.execute("ROLLBACK TO SAVEPOINT mutation_probe")

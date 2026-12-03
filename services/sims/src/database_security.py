"""Read-only database prerequisites; no setup, lock, or paid action can run here."""
from pathlib import Path
import re

from src import simlab_store as store

TRIGGERS = (
    ("ledger_picks", "ledger_picks_immutable", "ledger_reject_pick_mutation", 27),
    ("ledger_picks", "ledger_picks_no_truncate", "ledger_reject_pick_mutation", 34),
    ("ledger_market_pulls", "ledger_market_pulls_immutable", "ledger_reject_market_mutation", 58),
    ("ledger_market_quotes", "ledger_market_quotes_immutable", "ledger_reject_market_mutation", 58),
    ("ledger_market_milestones", "ledger_market_milestones_immutable", "ledger_reject_market_mutation", 58),
    ("ledger_prop_quotes", "ledger_prop_quotes_immutable", "ledger_reject_market_mutation", 58),
    ("ledger_public_versions", "ledger_public_no_update", "ledger_public_immutable", 27),
    ("ledger_shadow_runs", "ledger_shadow_runs_guard", "ledger_shadow_guard", 31),
    ("ledger_shadow_props", "ledger_shadow_props_guard", "ledger_shadow_guard", 31),
)
SHADOW = ("ledger_shadow_control", "ledger_shadow_runs", "ledger_shadow_props", "ledger_shadow_actuals")
PRIVILEGES = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER")
SETUP = Path(__file__).resolve().parents[1]/"scripts"/"database-security-production.sql"


def expected_bodies():
    # This reviewed manual setup is also the definition baseline shipped to admin.
    text = SETUP.read_text()
    return dict(re.findall(
        r"CREATE OR REPLACE FUNCTION public\.(ledger_\w+)\(\) RETURNS trigger\s+"
        r"LANGUAGE plpgsql AS \$function\$(.*?)\$function\$;", text, re.S))


def normalized(body):
    return " ".join(body.split())


def check(conn):
    rows = []
    def add(category, name, passed, detail):
        rows.append(dict(Category=category, Requirement=name,
                         Status="PASS" if passed else "FAIL", Details=detail))
    triggers = {(r["table_name"], r["tgname"]): r for r in conn.execute(
        "SELECT c.relname AS table_name,t.tgname,t.tgenabled,t.tgtype,t.tgqual IS NULL AS no_filter,"
        "t.tgnargs,t.tgattr::text AS columns,p.proname,pn.nspname AS function_schema "
        "FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid "
        "JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid "
        "JOIN pg_namespace pn ON pn.oid=p.pronamespace WHERE n.nspname='public' AND NOT t.tgisinternal")}
    for table, name, function, bits in TRIGGERS:
        t = triggers.get((table, name))
        good = bool(t and t["tgenabled"] in ("O", "A") and t["tgtype"] == bits
                    and t["proname"] == function and t["function_schema"] == "public"
                    and t["no_filter"] and not t["tgnargs"] and not t["columns"])
        add("Trigger", table+" / "+name, good,
            "Enabled; events and guard match development" if good else
            "Missing, disabled, replica-only, or wrong events/guard/filter")
    functions = {r["proname"]: r for r in conn.execute(
        "SELECT p.proname,p.prosrc,p.prosecdef,p.proconfig,l.lanname,"
        "has_function_privilege(current_user,p.oid,'EXECUTE') AS executable,"
        "p.prorettype='trigger'::regtype AS returns_trigger FROM pg_proc p "
        "JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang "
        "WHERE n.nspname='public' AND p.pronargs=0 AND p.proname LIKE 'ledger_%'")}
    bodies = expected_bodies()
    if len(bodies) != 4:
        raise RuntimeError("Reviewed guard definitions are unavailable")
    for name, body in bodies.items():
        f = functions.get(name)
        good = bool(f and normalized(f["prosrc"]) == normalized(body) and f["returns_trigger"]
                    and f["lanname"] == "plpgsql" and not f["prosecdef"] and not f["proconfig"])
        add("Function", name+"()", good, "Matches reviewed development guard" if good else
            "Missing or differs from reviewed guard body/execution attributes")
        add("Admin grant", name+"() / EXECUTE", bool(f and f["executable"]),
            "Required for the guard function")
    role = conn.execute(
        "SELECT oid,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication,rolbypassrls,rolconfig "
        "FROM pg_roles WHERE rolname='ledger_public_reader'").fetchone()
    add("Role", "Restricted public reader exists", bool(role), "ledger_public_reader")
    if role:
        restricted = role["rolcanlogin"] and not any(role[k] for k in (
            "rolsuper", "rolcreatedb", "rolcreaterole", "rolinherit", "rolreplication", "rolbypassrls"))
        add("Role", "Public reader is login-only and unprivileged", restricted,
            "No superuser, create, inheritance, replication, or bypass-RLS rights")
        members = conn.execute("SELECT count(*) AS n FROM pg_auth_members WHERE member=%s",
                               (role["oid"],)).fetchone()["n"]
        add("Role", "Public reader has no role memberships", members == 0, f"{members} memberships")
        config = dict(v.split("=", 1) for v in role["rolconfig"] or [])
        for key, value in (("default_transaction_read_only", "on"), ("statement_timeout", "1500ms")):
            add("Role setting", key, config.get(key) == value, "Required: "+value)
    else:
        for name in ("Public reader is login-only and unprivileged", "Public reader has no role memberships",
                     "default_transaction_read_only", "statement_timeout"):
            add("Role", name, False, "Reader role missing")
    oid = role["oid"] if role else None
    schema = conn.execute(
        "SELECT has_schema_privilege(%s::oid,'public','USAGE') AS usage,"
        "has_schema_privilege(%s::oid,'public','CREATE') AS create", (oid, oid)).fetchone()
    add("Grant", "Public reader: schema USAGE", bool(schema["usage"]), "Required")
    add("Grant", "Public reader: no schema CREATE", bool(role) and not schema["create"], "Must be denied")
    admin_schema = conn.execute("SELECT has_schema_privilege(current_user,'public','USAGE') AS granted").fetchone()
    add("Admin grant", "Public schema / USAGE", admin_schema["granted"], "Required")
    tables = conn.execute(
        "SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') ORDER BY c.relname").fetchall()
    known_tables = {t["relname"] for t in tables}
    for table in sorted({t[0] for t in TRIGGERS} | set(SHADOW) | {"ledger_workflow_jobs"}):
        add("Table", table, table in known_tables, "Required; managed by normal Publish")
    grants = conn.execute(
        "SELECT c.oid,v.privilege,has_table_privilege(%s::oid,c.oid,v.privilege) AS reader,"
        "CASE WHEN v.privilege IN ('SELECT','INSERT','UPDATE','REFERENCES') "
        "THEN has_any_column_privilege(%s::oid,c.oid,v.privilege) ELSE false END AS reader_column,"
        "has_table_privilege(current_user,c.oid,v.privilege) AS admin "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "CROSS JOIN unnest(%s::text[]) AS v(privilege) "
        "WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')",
        (oid, oid, list(PRIVILEGES))).fetchall()
    grants = {(g["oid"], g["privilege"]): g for g in grants}
    immutable = {t[0] for t in TRIGGERS}
    for table in tables:
        for privilege in PRIVILEGES:
            grant = grants[(table["oid"], privilege)]
            effective = grant["reader"]
            allowed = table["relname"] == "ledger_public_versions" and privilege == "SELECT"
            add("Reader grant", table["relname"]+" / "+privilege,
                bool(role) and effective is not None and
                (bool(effective) if allowed else not (effective or grant["reader_column"])),
                "Required" if allowed else "Must be denied (effective, including PUBLIC)")
        if table["relname"].startswith("ledger_"):
            for privilege in (("SELECT", "INSERT") if table["relname"] in immutable else
                              ("SELECT", "INSERT", "UPDATE", "DELETE")):
                granted = grants[(table["oid"], privilege)]["admin"]
                add("Admin grant", table["relname"]+" / "+privilege, granted,
                    "Required for the connected admin database role")
    for table in SHADOW:
        public = conn.execute(
            "SELECT count(*) AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
            "CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a "
            "WHERE n.nspname='public' AND c.relname=%s AND a.grantee=0", (table,)).fetchone()["n"]
        add("Private boundary", "PUBLIC has no grants: "+table, public == 0,
            "No public access to private shadow evidence")
    sequences = conn.execute(
        "SELECT c.oid,c.relname,v.privilege,"
        "has_sequence_privilege(current_user,c.oid,'USAGE') AS admin,"
        "has_sequence_privilege(%s::oid,c.oid,v.privilege) AS reader "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "CROSS JOIN unnest(ARRAY['USAGE','SELECT','UPDATE']) AS v(privilege) "
        "WHERE n.nspname='public' AND c.relkind='S' AND c.relname LIKE 'ledger_%%' "
        "ORDER BY c.relname,v.privilege", (oid,)).fetchall()
    for sequence in sequences:
        if sequence["privilege"] == "USAGE":
            add("Admin grant", sequence["relname"]+" / USAGE", sequence["admin"],
                "Required for generated identifiers")
        add("Reader grant", sequence["relname"]+" / "+sequence["privilege"],
            bool(role) and sequence["reader"] is not None and not sequence["reader"], "Must be denied")
    return rows


def report():
    with store.connect() as conn:
        conn.execute("SET TRANSACTION READ ONLY")
        conn.execute("SET LOCAL statement_timeout='5s'")
        return check(conn)

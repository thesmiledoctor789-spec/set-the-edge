"""Read-only queue compatibility checks; never repair schema at runtime."""
import logging

from psycopg import sql
from src import simlab_store as db
from src.workflow_store import KINDS

LOG = logging.getLogger(__name__)


def check():
    """Evaluate actual catalog predicates, rather than search their SQL text."""
    with db.connect() as conn:
        constraints = conn.execute(
            "SELECT c.conname, pg_get_expr(c.conbin,c.conrelid) AS expression "
            "FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid "
            "AND a.attname='kind' WHERE c.conrelid='public.ledger_workflow_jobs'::regclass "
            "AND c.contype='c' AND a.attnum=ANY(c.conkey)"
        ).fetchall()
        if not constraints:
            return dict(ok=False, rejected=[], details="Queue kind CHECK constraint is missing.")
        rejected = set()
        for constraint in constraints:
            # Expression comes exclusively from PostgreSQL's own catalog, not
            # request input. A read-only SELECT cannot enqueue or execute a job.
            statement = sql.SQL(
                "SELECT ({predicate}) IS NOT FALSE AS accepted FROM "
                "(SELECT %s::text AS kind) AS candidate"
            ).format(predicate=sql.SQL(constraint["expression"]))
            for kind in sorted(KINDS):
                if not conn.execute(statement, (kind,)).fetchone()["accepted"]:
                    rejected.add(kind)
    rejected = sorted(rejected)
    return dict(ok=not rejected, rejected=rejected,
                details=("Database would reject job kinds: " + ", ".join(rejected)
                         if rejected else "Database accepts all job kinds: " + ", ".join(sorted(KINDS))))


def startup_check():
    try:
        result = check()
    except Exception:
        LOG.error("Admin durable queue startup check unavailable; compatibility is unknown.",
                  exc_info=True)
        return
    if result["ok"]:
        LOG.info("Admin durable queue startup check: %s", result["details"])
    else:
        LOG.error("Admin durable queue startup check FAILED: %s", result["details"])

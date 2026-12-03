#!/bin/bash
# Runs a Sims (Sunday Ledger) command from inside the suite repo without
# changing any Python code. Sims keeps its own database until the suite
# databases are merged at cutover: this wrapper maps SIMS_DATABASE_URL onto the
# DATABASE_URL the Python service reads, and refuses to start without it so the
# service can never attach to the main suite database by accident.
#
#   services/sims/run-in-suite.sh python -m src.admin_server
#   services/sims/run-in-suite.sh python -m pytest tests
set -euo pipefail
if [ -z "${SIMS_DATABASE_URL:-}" ] && [ "${SIMS_ALLOW_NO_DATABASE:-}" != "1" ]; then
  echo "SIMS_DATABASE_URL is not set. Sims never falls back to DATABASE_URL in the suite." >&2
  echo "Set SIMS_ALLOW_NO_DATABASE=1 only for commands that need no database (unit tests)." >&2
  exit 1
fi
if [ -n "${SIMS_DATABASE_URL:-}" ]; then
  export DATABASE_URL="$SIMS_DATABASE_URL"
else
  unset DATABASE_URL
fi
cd "$(dirname "$0")"
exec "$@"

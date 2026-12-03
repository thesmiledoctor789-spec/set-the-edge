#!/bin/bash
set -e
pnpm install --frozen-lockfile
# Preserve the existing Python lockfile and Replit's dependency location.
# Never push the scaffold's empty schema to Sunday Ledger's existing database.
UV_PROJECT_ENVIRONMENT="$PWD/.pythonlibs" uv sync --frozen
# Development-only additive publication schema. Production schema is applied
# by Replit Publish; production roles/grants need separate owner provisioning.
if [ "${REPLIT_DEPLOYMENT:-}" != "1" ]; then
python - <<'PY'
from pathlib import Path
from src.simlab_store import connect
with connect() as conn:
    for name in ("migrations/006_publication.sql", "migrations/008_weekly_workflow.sql",
                 "migrations/009_shadow_track.sql", "migrations/010_shadow_control_check.sql",
                 "migrations/011_live_score_source.sql",
                 "scripts/public-role-development.sql"):
        conn.execute(Path(name).read_text())
PY
if [ -n "${PUBLIC_READER_PASSWORD:-}" ]; then
    python scripts/configure-public-reader-dev.py
fi
fi

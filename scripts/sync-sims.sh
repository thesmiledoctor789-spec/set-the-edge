#!/bin/bash
# Rebuilds services/sims from a Sunday Ledger checkout.
#
# Sunday Ledger keeps changing in its own repo until cutover. services/sims is
# never edited by hand: it is that repo's tree plus the mechanical changes
# below, so it can be refreshed at any time by running this again.
#
#   scripts/sync-sims.sh /path/to/sunday-ledger [ref]
#
# ref defaults to origin/core-rebuild, the branch the live site runs from.
# After it finishes: pnpm install, pnpm run typecheck, then review and commit.
set -euo pipefail
SRC="${1:?usage: scripts/sync-sims.sh /path/to/sunday-ledger [ref]}"
REF="${2:-origin/core-rebuild}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/services/sims"
COMMIT="$(git -C "$SRC" rev-parse "$REF")"
WHEN="$(git -C "$SRC" log -1 --format=%cs "$REF")"

rm -rf "$DEST"
mkdir -p "$DEST"
git -C "$SRC" archive "$REF" | tar -x -C "$DEST"
cd "$DEST"

# Not needed inside the suite: Replit agent state, old backups, the mockup
# sandbox (the suite has its own), and workspace files the suite root owns.
rm -rf .migration-backup .agents artifacts/mockup-sandbox screenshots \
  pnpm-lock.yaml pnpm-workspace.yaml .npmrc .replitignore

# Kept for reference. The suite root owns the real Replit config and rules.
mv .replit replit-config.original.toml
mv replit.md SIMS-RULES.md

# Sims service definitions claim "/", "/api" and "/admin/", which belong to
# DraftIQu in this repo, so they are parked until Sims is mounted.
for a in artifacts/*/; do
  if [ -d "${a}.replit-artifact" ]; then mv "${a}.replit-artifact" "${a}.replit-artifact.pending"; fi
done

# Package names that collide with DraftIQu's get a sims- prefix.
grep -rlIE "@workspace/(db|api-zod|api-client-react|api-spec|api-server|scripts)\b" . | xargs -r sed -i -E \
  -e 's#@workspace/db\b#@workspace/sims-db#g' \
  -e 's#@workspace/api-zod\b#@workspace/sims-api-zod#g' \
  -e 's#@workspace/api-client-react\b#@workspace/sims-api-client-react#g' \
  -e 's#@workspace/api-spec\b#@workspace/sims-api-spec#g' \
  -e 's#@workspace/api-server\b#@workspace/sims-public-api#g' \
  -e 's#@workspace/scripts\b#@workspace/sims-scripts#g'

python3 - <<'PY'
import json, pathlib
# The Sims root becomes an ordinary workspace package.
p = pathlib.Path("package.json"); j = json.loads(p.read_text())
j["name"] = "@workspace/sims-root"
j["scripts"].pop("preinstall", None); j["scripts"].pop("build", None)
p.write_text(json.dumps(j, indent=2) + "\n")
# SIMS-RULES: never push the scaffold schema. Remove the scripts that could.
p = pathlib.Path("lib/db/package.json"); j = json.loads(p.read_text())
j.pop("scripts", None)
p.write_text(json.dumps(j, indent=2) + "\n")
PY

printf 'Source: Sunday Ledger %s\nCommit: %s\nCommit date: %s\n' "$REF" "$COMMIT" "$WHEN" > UPSTREAM
echo "services/sims rebuilt from $REF ($COMMIT, $WHEN)"

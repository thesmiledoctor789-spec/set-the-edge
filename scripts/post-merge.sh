#!/bin/bash
set -e
pnpm install --frozen-lockfile
# --force: this runs unattended after a pull, where the plain push stops to ask a
# question nobody can answer and leaves new tables uncreated. Development database only;
# Publish is what changes production.
pnpm --filter @workspace/db push-force

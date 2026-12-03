# Sunday Ledger

## Phase 13 admin replacement

The user's Phase 13 request supersedes the old Streamlit-preservation-only UI
restriction below. Build the React admin in the existing public web package,
with a private Python API reusing the existing models and durable queue.
The user approved serving the React UI at `/admin` as well as `/admin-next`.
The owner approved production cutover and explicitly authorized Publish 2 removal.
React `/admin` is now the only lock writer, fixed in code. Streamlit is removed;
`/admin-legacy` redirects permanently to `/admin/`. Preserve public-reader isolation,
model math, official record formats and database immutability guards.

Sunday Ledger uses a React admin with a Python API, NFL pipeline and published simlab. Python model and shared service functions remain intact.

## Preserve the existing product

- Keep the Python admin, pipeline, model logic, fitted parameters, password gate, and pick-locking rules unchanged.
- Do not convert the NFL pipeline or model calculations to TypeScript.
- Do not run fitting, simulations, paid odds calls, change picks, mutate production data, replace the schema, or publish automatically during migration.
- The public read-only site is separate work. Do not build it as part of preserving the admin.
- Keep existing deployment settings until public/admin hosting is explicitly configured.

## Run and operate

- `artifacts/sunday-ledger-admin: web` runs the private Python API and serves the shared React app at `/admin`. There is no Streamlit child process or workflow.
- Existing production entry point: `python -m src.simlab_server`. This also starts the market scheduler; do not use it for migration verification.
- Preserve `pyproject.toml` and `uv.lock`. Replit's existing Python dependency directory is `.pythonlibs`; restore with `UV_PROJECT_ENVIRONMENT="$PWD/.pythonlibs" uv sync --frozen`.
- Tests: `python -m pytest tests`. Test fixtures isolate storage from the real ledger database; fitting/simulation tests should not run during this preservation task.
- Existing models are bundled in App Storage; durable simlab edits and immutable picks belong in PostgreSQL. Keep the original bundle configuration and migrations.
- Do not run scaffold database-push commands against the existing PostgreSQL database, including in post-merge setup.

## Workspace

Shared Python services remain at the root so pipeline paths, cached inputs and deployment commands continue to work. The React application does not replace the Python model runtime.

New web apps should use their own registered artifacts and unique preview paths. The public React site owns `/`; the private Python service owns `/admin/` and `/api/admin/`.

## Deployed weekly operations

The user has authorized weekly source refreshes and the existing weekly pipeline
on the password-protected deployed admin, with unchanged model settings. This
supersedes workspace-only operation restrictions outside migration work.
See `docs/deployed-workflow.md` for scheduling, stage snapshots, quotas, private
post kits and release setup. The play-by-play engine remains frozen; official
picks and props still use the existing team/player models. Locks stay manual and
immutable. Public highlights require a reviewed snapshot. Never provision
production roles/grants/passwords from startup, builds or migrations.

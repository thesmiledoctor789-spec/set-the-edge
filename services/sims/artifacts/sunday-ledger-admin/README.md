# Sunday Ledger Python admin preview

This web artifact registers the **existing Python Streamlit application**, not a React replacement. The Python source, assets, configuration, data paths, dependency lockfile, and production scheduler entry point remain at the workspace root unchanged.

The managed `web` workflow runs the root `app.py` with its assigned preview port. The `NFL control panel` workflow forwards to that workflow so there is only one admin server. `PORT` is supplied by the artifact workflow; the existing `.streamlit/config.toml` is unchanged.

There is intentionally no production/static build definition here. The original `.replit` deployment command remains `python -m src.simlab_server`. Configure public/admin production hosting explicitly before publishing either the future public site or this workspace.

Unused component helpers from the web-artifact bootstrap are not part of the admin UI. There is no React entry point and no Vite server. Do not rebuild the Python interface in them.

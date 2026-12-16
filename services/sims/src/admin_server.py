"""React-only private admin. Legacy URLs redirect without a second writer."""
import os
from pathlib import Path
import json

import httpx
import uvicorn
from fastapi import Request
from fastapi.responses import Response, HTMLResponse, RedirectResponse

from src.admin_api import create_app


def make_server():
    app = create_app()

    @app.middleware("http")
    async def admin_http(request: Request, call_next):
        path = request.url.path
        if path == "/admin-legacy" or path.startswith("/admin-legacy/"):
            return RedirectResponse("/admin/", status_code=308)
        if path.startswith("/api/admin/test/") and not (
            os.getenv("REPLIT_DEPLOYMENT") or os.getenv("NODE_ENV") == "production"):
            # Explicit local QA process only. Production can never enable this
            # proxy. It uses a separate test session and isolated SQL namespace.
            file = Path("generated-artifacts/phase13/e2e-runtime.json")
            if not file.is_file():
                return Response("Isolated test server is not running.",404)
            config = json.loads(file.read_text())
            port = int(config["port"])
            if not 1024 <= port <= 65535:
                return Response(status_code=503)
            mapped = path.replace("/api/admin/test/", "/api/admin/", 1)
            async with httpx.AsyncClient(timeout=60) as client:
                result = await client.request(request.method,
                    f"http://127.0.0.1:{port}"+mapped+("?" + request.url.query if request.url.query else ""),
                    content=await request.body(),headers={k:v for k,v in request.headers.items()
                        if k.lower() not in ("host","content-length")})
            return Response(result.content,result.status_code,
                {k:v for k,v in result.headers.items() if k.lower() not in
                 ("content-length","content-encoding","transfer-encoding","connection")})
        if path == "/admin" or path.startswith("/admin/"):
            production = os.getenv("REPLIT_DEPLOYMENT") or os.getenv("NODE_ENV") == "production"
            if production:
                file = Path("artifacts/sunday-ledger-public/dist/public/index.html")
                if not file.is_file():
                    return Response("Build the web frontend before serving the admin.",503)
                html = file.read_text()
            else:
                # Static HTML only. Never forward owner credentials.
                try:
                    async with httpx.AsyncClient(timeout=10) as client:
                        result = await client.get("http://localhost:80/")
                        result.raise_for_status()
                    html = result.text
                except httpx.HTTPError:
                    return Response("Web admin frontend is starting. Reload shortly.",503)
            return HTMLResponse(html, headers={"Cache-Control":"no-store"})
        return await call_next(request)

    return app


def main():
    # Explicit commands run without a browser session. Production's
    # supervisor has already started the same idempotent worker with its scheduler.
    if os.getenv("LEDGER_WORKER_EXTERNAL") != "1":
        from src.workflow_worker import start as start_workflow
        start_workflow(schedule_enabled=False)
    uvicorn.run(make_server(),host="0.0.0.0",port=int(os.environ.get("PORT","5000")),
                access_log=False)


if __name__ == "__main__":
    main()

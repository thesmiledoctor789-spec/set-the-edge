"""Authenticated Python API; the public server never receives owner credentials."""
from contextlib import asynccontextmanager
import logging
import os
import time
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from src.admin_auth import Sessions, COOKIE, TTL, test_mode
from src.admin_models import ModelCache
from src.admin_service import AdminService
from fastapi.exceptions import RequestValidationError

LOG = logging.getLogger(__name__)


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=256)


def create_app(service=None, sessions=None, *, warm=True):
    models = ModelCache() if service is None else service.models
    service = service or AdminService(models)
    sessions = sessions or Sessions()

    @asynccontextmanager
    async def lifespan(app):
        if warm:
            from src.simlab_store import start_api_pool
            start_api_pool()
            # Bind HTTP before model/storage/network work. A slow bundle must
            # not make every routed service fail deployment startup probes.
            import threading
            def check_queue():
                from src.admin_queue_schema import startup_check
                startup_check()
            threading.Thread(target=check_queue, name="admin-schema-check", daemon=True).start()
            # The loader already retries and atomically publishes a complete
            # bundle. Views stay lazy: prewarming shadow and every game creates
            # a large memory/DB spike on every deployment.
            models.start()
            from src.process_monitor import start as start_process_monitor
            start_process_monitor()
        yield
        if warm:
            models.stop.set()
            from src.simlab_store import close_api_pool
            close_api_pool()

    app = FastAPI(title="Sunday Ledger private admin", docs_url=None, redoc_url=None,
                  openapi_url=None, lifespan=lifespan)
    app.state.service, app.state.sessions = service, sessions
    # Game and record pages are several hundred KB of JSON and are re-read every
    # two seconds while a job runs. Compressed they are about a tenth of that.
    from starlette.middleware.gzip import GZipMiddleware
    app.add_middleware(GZipMiddleware, minimum_size=2000, compresslevel=5)

    @app.middleware("http")
    async def guard(request, call_next):
        start = time.perf_counter()
        try:
            if not request.url.path.startswith("/api/admin/"):
                return JSONResponse({"error":"Not found"}, 404)
            if request.method not in ("GET", "HEAD"):
                limit = 4096 if request.url.path == "/api/admin/login" else 524288
                if int(request.headers.get("content-length", "0")) > limit:
                    raise HTTPException(413, "Request is too large")
                origin = request.headers.get("origin")
                allowed = {request.headers.get("host"), urlparse(os.getenv("PUBLIC_ORIGIN", "")).netloc}
                allowed.update(os.getenv("REPLIT_DOMAINS", "").split(","))
                if origin and urlparse(origin).netloc not in allowed:
                    raise HTTPException(403, "Cross-origin admin request refused")
                if request.url.path != "/api/admin/login":
                    sessions.require(request)
            if request.url.path not in ("/api/admin/login", "/api/admin/session"):
                sessions.require(request)
            if request.method not in ("GET", "HEAD"):
                chunks, size = [], 0
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > limit:
                        raise HTTPException(413, "Request is too large")
                    chunks.append(chunk)
                request._body = b"".join(chunks)
            response = await call_next(request)
        except HTTPException as exc:
            response = JSONResponse({"error":exc.detail}, exc.status_code)
        except (ValueError, KeyError):
            response = JSONResponse({"error":"Invalid request"}, 400)
        response.headers["Cache-Control"] = "no-store, private"
        response.headers["Vary"] = "Cookie"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Server-Timing"] = f"app;dur={(time.perf_counter()-start)*1000:.1f}"
        return response

    @app.exception_handler(ValueError)
    async def invalid(request, exc):
        from src.workflow_worker import redact
        return JSONResponse({"error":redact(str(exc))}, 400)

    @app.exception_handler(RequestValidationError)
    async def invalid_fields(request, exc):
        # Never echo password input through Pydantic's default validation detail.
        return JSONResponse({"error":"Invalid request fields"}, 422)

    @app.exception_handler(Exception)
    async def unavailable(request, exc):
        # Private, authenticated admin: say what actually broke, and keep the trace.
        from src.workflow_worker import redact
        LOG.exception("Admin request failed: %s %s", request.method, request.url.path)
        return JSONResponse({"error":redact(f"{type(exc).__name__}: {str(exc)[:300]}")}, 500)

    @app.get("/api/admin/session")
    def session(request: Request):
        return sessions.get(request.cookies.get(COOKIE)) or {"authenticated":False}

    @app.post("/api/admin/login")
    def login(body: Login, request: Request):
        sid, data = sessions.login(body.password, request.client.host)
        response = JSONResponse(data)
        # Browser preview and production are HTTPS. Local tests explicitly opt out.
        secure = not test_mode()
        response.set_cookie(COOKIE, sid, max_age=TTL, httponly=True, secure=secure,
                            samesite="strict", path="/api/admin")
        return response

    @app.delete("/api/admin/session")
    def logout(request: Request):
        sessions.logout(request.cookies.get(COOKIE))
        response = JSONResponse({"authenticated":False})
        response.delete_cookie(COOKIE, path="/api/admin")
        return response

    def prepared(view):
        return Response(view, media_type="application/json") if isinstance(view, (bytes, bytearray)) else view

    @app.get("/api/admin/state")
    def state(season: int | None = None, week: int | None = None):
        # Already JSON text, prepared once per refresh of the view.
        return prepared(service.state(season, week, raw=True))

    @app.get("/api/admin/games/{game_id}")
    def game(game_id: str):
        return service.game(game_id)

    @app.get("/api/admin/games/{game_id}/card.png")
    def game_card(game_id: str):
        import re
        if not re.fullmatch(r"\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}", game_id):
            raise HTTPException(404, "Unknown game")
        from src.game_card import png
        name, content = png(game_id)
        return Response(content, media_type="image/png",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/admin/games/{game_id}/td-card.png")
    def td_card(game_id: str):
        import re
        if not re.fullmatch(r"\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}", game_id):
            raise HTTPException(404, "Unknown game")
        from src.td_card import png
        name, content = png(game_id)
        return Response(content, media_type="image/png",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/admin/games/{game_id}/prop-sheet.png")
    def prop_sheet(game_id: str):
        import re
        if not re.fullmatch(r"\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}", game_id):
            raise HTTPException(404, "Unknown game")
        from src.prop_sheet import png
        name, content = png(game_id)
        return Response(content, media_type="image/png",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/admin/games/{game_id}/prop-sheet-recap")
    def prop_sheet_recap_status(game_id: str):
        import re
        if not re.fullmatch(r"\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}", game_id):
            raise HTTPException(404, "Unknown game")
        from src.prop_sheet_recap import status
        return status(game_id)

    @app.get("/api/admin/games/{game_id}/prop-sheet-recap.png")
    def prop_sheet_recap(game_id: str, as_of: str | None = None):
        # The posted prop sheet with each play's final and result. as_of picks the price pull
        # only for a game whose sheet was not kept.
        import re
        if not re.fullmatch(r"\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}", game_id):
            raise HTTPException(404, "Unknown game")
        from src.prop_sheet_recap import png
        name, content = png(game_id, as_of)
        return Response(content, media_type="image/png",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/admin/td-prices.png")
    def td_prices(season: int, week: int, day: str | None = None):
        # One day's likeliest TD scorers against the best price. Nothing is stored.
        import re
        if day is not None and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
            raise ValueError("Give the day as YYYY-MM-DD")
        from src.td_prices import png
        name, content = png(season, week, day=day)
        return Response(content, media_type="image/png",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/admin/record")
    def record():
        return prepared(service.record(raw=True))

    @app.get("/api/admin/market")
    def market():
        return service.market()

    @app.post("/api/admin/commands")
    def command(body: dict):
        if len(str(body)) > 524288:
            raise ValueError("Request too large")
        return service.command(body)

    @app.get("/api/admin/prop-slates")
    def prop_slates(season: int, week: int):
        from src.official_props import slates
        return slates(service.models.get(),season,week)

    @app.post("/api/admin/prop-slates/{identifier}")
    def publish_prop_slate(identifier: str, body: dict):
        if body.get("confirmed") is not True:
            raise ValueError("Confirm official slate publication")
        from src.official_props import publish
        result=publish(service.models.get(),int(body["season"]),int(body["week"]),identifier)
        service.clear()
        return result

    @app.get("/api/admin/prop-picks")
    def prop_picks(season: int, week: int):
        from src.official_props import picks
        return picks(service.models.get(),season,week)

    @app.post("/api/admin/prop-picks")
    def publish_prop_picks(body: dict):
        keys=body.get("keys")
        if not isinstance(keys,list) or len(keys)>40:
            raise ValueError("Select the props to publish")
        from src.official_props import publish_picks
        result=publish_picks(service.models.get(),int(body["season"]),int(body["week"]),keys)
        service.clear(picks=True)
        return result

    @app.post("/api/admin/prop-picks/remove")
    def remove_prop_picks(body: dict):
        keys=body.get("keys")
        if not isinstance(keys,list) or len(keys)>40:
            raise ValueError("Select the props to remove")
        from src.official_props import withdraw
        result=withdraw(service.models.get(),int(body["season"]),int(body["week"]),keys)
        service.clear(picks=True)
        return result

    @app.get("/api/admin/td-picks")
    def td_picks(season: int, week: int):
        from src.official_tds import picks
        return picks(service.models.get(),season,week)

    @app.post("/api/admin/td-picks")
    def publish_td_picks(body: dict):
        keys=body.get("keys")
        if not isinstance(keys,list) or len(keys)>20:
            raise ValueError("Select the TD plays to publish")
        from src.official_tds import publish_picks
        result=publish_picks(service.models.get(),int(body["season"]),int(body["week"]),keys)
        service.clear(picks=True)
        return result

    @app.post("/api/admin/td-picks/remove")
    def remove_td_picks(body: dict):
        keys=body.get("keys")
        if not isinstance(keys,list) or len(keys)>20:
            raise ValueError("Select the TD plays to remove")
        from src.official_tds import withdraw
        result=withdraw(service.models.get(),int(body["season"]),int(body["week"]),keys)
        service.clear(picks=True)
        return result

    @app.get("/api/admin/recaps")
    def recap_list():
        # The Recaps page used to read the whole Record (every graded pick, prop and
        # closing line of the season) only to list the saved card sets.
        from src.recap import listed
        from src.admin_service import clean
        return dict(recaps=clean(listed()))

    @app.post("/api/admin/recaps")
    def recap_generate(body: dict):
        from src.recap import generate
        if "season" not in body or "week" not in body:
            raise ValueError("Choose an explicit season and week for the recap")
        result=generate(None,int(body["season"]),int(body["week"]),body.get("scope","week"))
        service.clear()
        return result

    @app.get("/api/admin/recaps/custom/plays")
    def recap_custom_plays(season: int, week: int):
        from src.custom_recap import candidates
        return dict(season=season, week=week, plays=candidates(season, week))

    @app.post("/api/admin/recaps/custom")
    def recap_custom(body: dict):
        # A card of whichever graded plays are ticked. Nothing is stored.
        from src.custom_recap import png
        if "season" not in body or "week" not in body:
            raise ValueError("Choose a season and week for the card")
        name, content = png(int(body["season"]), int(body["week"]), [str(i) for i in body.get("ids") or []],
                            body.get("title"))
        return Response(content, media_type="image/png",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.post("/api/admin/recaps/{identifier}/posted")
    def recap_posted(identifier: str):
        from src.recap import mark_posted
        result=mark_posted(identifier)
        service.clear()
        return result

    @app.get("/api/admin/recaps/{identifier}/assets/{index}")
    def recap_asset(identifier: str,index: int):
        from src.recap import get
        from src.workflow_assets import asset_bytes
        assets=get(identifier)["assets"]
        if not 0<=index<len(assets):
            raise HTTPException(404,"Recap image not found")
        asset=assets[index]
        return Response(asset_bytes(asset),media_type="image/png",
            headers={"Content-Disposition":f'inline; filename="{asset["name"]}"',
                     "Cache-Control":"private, max-age=3600"})

    @app.get("/api/admin/assets/{job_id}/{asset_index}")
    def asset(job_id: int, asset_index: int):
        from src import workflow_store as queue
        from src.workflow_assets import asset_bytes
        job = queue.get(job_id)
        if not job or job["kind"] != "kit" or job["status"] not in ("done", "running"):
            raise HTTPException(404, "Asset unavailable")
        assets = (job.get("result") or {}).get("assets", [])
        if not 0 <= asset_index < len(assets):
            raise HTTPException(404, "Asset unavailable")
        item = assets[asset_index]
        # No user-supplied object keys, filenames or bucket paths are accepted.
        return Response(asset_bytes(item), media_type=item.get("mime", "application/octet-stream"),
                        headers={"Content-Disposition":'attachment; filename="'+
                                 item["name"].replace('"', "").replace("\r","").replace("\n","")+'"'})
    return app

"""Real sockets/Postgres with synthetic display data and inert job children.

Only the pytest launcher should invoke this file. No model loading, real job
runner, external providers, storage uploads, or production schema is involved.
"""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
from types import SimpleNamespace

import httpx
import psycopg
from psycopg.rows import dict_row
import uvicorn

ROOT = Path(__file__).resolve().parents[2]
FAST = 2.0
BOUNDED = 7.0  # includes the production five-second HTTP pool wait


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def eventually(predicate, seconds=5):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(.02)
    raise AssertionError("Timed out waiting for scenario synchronization")


@contextmanager
def cluster(work):
    data, sock = work / "pgdata", work / "socket"
    sock.mkdir()
    pgport = port()
    subprocess.run(["initdb", "-D", str(data), "-A", "trust", "-U", "resilience"],
                   check=True, timeout=15, stdout=subprocess.DEVNULL)
    subprocess.run(["pg_ctl", "-D", str(data), "-l", str(work / "postgres.log"),
                    "-o", f"-h 127.0.0.1 -p {pgport} -k {sock} -F", "-w", "start"],
                   check=True, timeout=15, stdout=subprocess.DEVNULL)
    dsn = f"postgresql://resilience@127.0.0.1:{pgport}/postgres"
    try:
        yield dsn, data
    finally:
        subprocess.run(["pg_ctl", "-D", str(data), "-m", "immediate", "-w", "stop"],
                       timeout=10, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def schema(dsn):
    with psycopg.connect(dsn) as conn:
        conn.execute("""
            CREATE TABLE ledger_workflow_jobs (
              id serial PRIMARY KEY, kind text, game_id text, payload jsonb DEFAULT '{}',
              status text DEFAULT 'queued', planned_at timestamptz DEFAULT now(),
              started_at timestamptz, heartbeat_at timestamptz, finished_at timestamptz,
              error text, message text);
            CREATE TABLE executions (job_id integer PRIMARY KEY, pid integer);
            CREATE TABLE display_value (id integer PRIMARY KEY, value text);
            INSERT INTO display_value VALUES (1, 'before');
            REVOKE CREATE ON SCHEMA public FROM PUBLIC;
            CREATE ROLE ledger_public_reader LOGIN NOSUPERUSER NOCREATEROLE
              NOCREATEDB NOINHERIT;
            CREATE TABLE ledger_public_versions (id serial PRIMARY KEY, game_id text, payload jsonb);
            INSERT INTO ledger_public_versions(game_id,payload)
              VALUES ('fixture', '{"game_id":"fixture","tier":"Locked"}');
            GRANT USAGE ON SCHEMA public TO ledger_public_reader;
            GRANT SELECT ON ledger_public_versions TO ledger_public_reader;
        """)


class Workload:
    """Keep real tick/claim/lock code; replace only costly domain execution."""
    def __init__(self, dsn, work):
        self.dsn, self.work = dsn, work
        self.release = threading.Event()
        self.entered = {lane: threading.Event() for lane in ("compute", "operations", "media")}
        self.children = []
        self.mutex = threading.Lock()

    def execute(self, job):
        lane = {"final": "compute", "weekly": "compute",
                "kit": "media", "admin": "operations"}[job["kind"]]
        # A real but inert OS child. Its pipe blocks until the harness releases
        # it. Never import workflow_run, which can write picks/call paid APIs.
        child = subprocess.Popen([sys.executable, "-c", "import sys; sys.stdin.read()"],
                                 stdin=subprocess.PIPE)
        with self.mutex:
            self.children.append(child)
        try:
            with psycopg.connect(self.dsn) as conn:
                # Unique key makes any duplicate execution a hard failure.
                conn.execute("INSERT INTO executions VALUES (%s,%s)", (job["id"], child.pid))
            self.entered[lane].set()
            assert self.release.wait(35), "Synthetic child was not released"
            child.communicate(timeout=2)
            with psycopg.connect(self.dsn) as conn:
                conn.execute("UPDATE ledger_workflow_jobs SET status='done' WHERE id=%s", (job["id"],))
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=2)

    def enqueue(self, kind, game, action=None):
        with psycopg.connect(self.dsn) as conn:
            return conn.execute(
                "INSERT INTO ledger_workflow_jobs(kind,game_id,payload) VALUES (%s,%s,%s) RETURNING id",
                (kind, game, json.dumps({"admin_action": action}) if action else "{}"),
            ).fetchone()[0]


class Displays:
    """Instrument real AdminService.memo and real pooled database queries."""
    def __init__(self, service, db):
        self.service, self.db = service, db
        self.gate = threading.Event()
        self.started = threading.Event()
        self.mutex = threading.Lock()
        self.calls, self.active, self.peak = Counter(), 0, 0
        self.mode = "normal"

    def read(self, key):
        def build():
            with self.mutex:
                self.calls[key] += 1
                self.active += 1
                self.peak = max(self.peak, self.active)
            try:
                with self.db.connect() as conn:
                    value = conn.execute("SELECT value FROM display_value WHERE id=1").fetchone()["value"]
                    if self.mode == "gate":
                        self.started.set()
                        assert self.gate.wait(8), "Display gate not released"
                    if self.mode == "timeout":
                        # Fault injection shortens only this transaction's SQL
                        # timeout, not the production pool/connection settings.
                        conn.execute("SET LOCAL statement_timeout='250ms'")
                        conn.execute("SELECT pg_sleep(5)")
                    return {"value": value}
            finally:
                with self.mutex:
                    self.active -= 1
        return self.service.memo(key, build, ttl=.2)


@contextmanager
def services(work, dsn, displays, service):
    from src.admin_api import create_app
    adminport, publicport, healthport = port(), port(), port()
    app = create_app(service=service, warm=False)
    # Real routing/auth/error handling, fixture-only model-dependent adapters.
    service.state = lambda *args, **kwargs: displays.read("state")
    service.record = lambda **kwargs: displays.read("record")
    service.shadow = lambda: displays.read("shadow")
    service.command = lambda body: service.clear() or {"ok": True}
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=adminport,
                                           log_level="critical"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    children = []
    try:
        eventually(lambda: server.started)
        # Copy only to isolate the fixed telemetry socket, never unlink the
        # running site's /tmp/sunday-ledger-telemetry/views.sock. All HTTP/DB
        # implementation code and timeout values remain unmodified.
        source = ROOT / "artifacts/api-server/src"
        public = work / "public-service.mjs"
        text = (source / "public-service.mjs").read_text()
        assert text.count('"/tmp/sunday-ledger-telemetry"') == 1
        text = text.replace('"/tmp/sunday-ledger-telemetry"', json.dumps(str(work / "telemetry")))
        public.write_text(text)
        (work / "public-media.mjs").symlink_to(source / "public-media.mjs")
        (work / "node_modules").symlink_to(ROOT / "artifacts/api-server/node_modules")
        static = work / "artifacts/sunday-ledger-public/dist/public"
        (static / "assets").mkdir(parents=True)
        (static / "index.html").write_text("<html><head></head><body>Isolated public shell</body></html>")
        (static / "assets/check.css").write_text("body{color:black}")
        nodeenv = {key: os.environ[key] for key in ("PATH", "HOME", "LANG")}
        nodeenv.update(PORT=str(publicport), PUBLIC_DATABASE_URL=dsn.replace(
            "resilience@", "ledger_public_reader@"), NODE_ENV="production")
        children.append(subprocess.Popen(
            ["node", "--input-type=module", "-e",
             f"import {{startPublicServer}} from {json.dumps(public.as_uri())}; startPublicServer();"],
            cwd=work, env=nodeenv))
        public_command = children[0].args
        public_env = dict(nodeenv)

        def restart_public():
            children[0].terminate()
            children[0].wait(timeout=3)
            children[0] = subprocess.Popen(public_command, cwd=work, env=public_env)
            # HTML readiness must not require a working database.
            def ready():
                try:
                    with httpx.Client(timeout=1, trust_env=False) as client:
                        return client.get(f"http://127.0.0.1:{publicport}/").status_code == 200
                except httpx.TransportError:
                    return False
            eventually(ready)
        # The production static service has no healthz handler. Also run the
        # actual Express API entry to cover its real /api/healthz independently.
        subprocess.run(["node", "build.mjs"], cwd=ROOT / "artifacts/api-server",
                       env=nodeenv, check=True, timeout=20, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL)
        nodeenv["PORT"] = str(healthport)
        children.append(subprocess.Popen(["node", str(ROOT / "artifacts/api-server/dist/index.mjs")],
                                         cwd=work, env=nodeenv, stdout=subprocess.DEVNULL))
        with httpx.Client(timeout=BOUNDED, trust_env=False) as client:
            def ready():
                try:
                    return (client.get(f"http://127.0.0.1:{publicport}/").status_code == 200 and
                            client.get(f"http://127.0.0.1:{healthport}/api/healthz").status_code == 200)
                except httpx.TransportError:
                    return False
            eventually(ready)
        yield (*tuple(f"http://127.0.0.1:{p}" for p in (adminport, publicport, healthport)), restart_public)
    finally:
        server.should_exit = True
        thread.join(3)
        for child in children:
            child.terminate()
        for child in children:
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=2)


def scenario(work, dsn, data):
    # Set the only DB destination before importing application modules.
    os.environ.update(DATABASE_URL=dsn, SIMLAB_DATABASE="false", SIMLAB_ENABLED="false",
                      WORKFLOW_ENABLED="false", MARKET_PLAYER_PROPS_ENABLED="false",
                      ADMIN_TEST_MODE="true", ADMIN_TEST_PASSWORD="isolated-resilience-only")
    from src import simlab_store as db, workflow_worker as worker
    from src.admin_service import AdminService
    from src.workflow_health import LANES
    db.start_api_pool()
    workload = Workload(dsn, work)
    worker.execute = workload.execute
    service = AdminService(SimpleNamespace())
    displays = Displays(service, db)
    timings = {}

    def request(url, path, expected=200, *, cookie=None, method="GET", body=None, headers=None, bound=FAST):
        start = time.monotonic()
        with httpx.Client(timeout=BOUNDED, trust_env=False, cookies=cookie) as client:
            result = client.request(method, url + path, json=body, headers=headers)
        elapsed = time.monotonic() - start
        timings[path] = max(timings.get(path, 0), round(elapsed, 3))
        assert result.status_code == expected, (path, result.status_code, result.text)
        assert elapsed < bound, (path, elapsed, bound)
        return result

    try:
        with services(work, dsn, displays, service) as (admin, public, health, restart_public), \
                ThreadPoolExecutor(max_workers=24) as pool:
            login = request(admin, "/api/admin/login", method="POST",
                            body={"password": "isolated-resilience-only"})
            cookie = dict(login.cookies)
            csrf = {"X-CSRF-Token": login.json()["csrf"]}
            login_attempts = 1

            def probes():
                nonlocal login_attempts
                checks = [(admin, "/api/admin/session"), (public, "/"),
                          (public, "/assets/check.css"), (health, "/api/healthz")]
                futures = [pool.submit(request, url, path) for url, path in checks]
                # Actual login remains independent of pooled DB leases.
                # Preserve its real five-attempt rate limit as well.
                login_attempts += 1
                futures.append(pool.submit(request, admin, "/api/admin/login",
                                           expected=200 if login_attempts <= 5 else 429, method="POST",
                                           body={"password": "isolated-resilience-only"}))
                for future in futures:
                    future.result(timeout=BOUNDED)

            ids = [workload.enqueue("final", "compute-game"),
                   workload.enqueue("admin", "ops-game", "scores"),
                   workload.enqueue("kit", "media-game")]
            running = [pool.submit(worker.tick, lane) for lane in LANES]
            for entered in workload.entered.values():
                assert entered.wait(3), "All three lanes must overlap"
            pending_ids = [workload.enqueue("final", "second-compute"),
                           workload.enqueue("admin", "second-ops", "scores"),
                           workload.enqueue("kit", "second-media")]
            # Locks stay in dedicated sessions; all four request leases remain
            # available while the three real child processes are still blocked.
            with db.connect() as conn:
                held = conn.execute("SELECT count(*) AS n FROM pg_locks WHERE locktype='advisory' "
                                    "AND objid=ANY(%s) AND granted", (list(LANES.values()),)).fetchone()["n"]
                assert held == 3
                assert conn.execute("SELECT count(*) AS n FROM pg_stat_activity "
                                    "WHERE application_name='ledger-worker-lane'").fetchone()["n"] == 3
            duplicates = [pool.submit(worker.tick, lane) for lane in LANES for _ in range(2)]
            for duplicate in duplicates:
                duplicate.result(timeout=2)
            with psycopg.connect(dsn) as conn:
                assert conn.execute("SELECT count(*) FROM executions").fetchone()[0] == 3
                assert conn.execute("SELECT count(*) FROM ledger_workflow_jobs "
                                    "WHERE id=ANY(%s) AND status='queued'",
                                    (pending_ids,)).fetchone()[0] == 3
            assert all(child.poll() is None for child in workload.children)
            request(public, "/api/public/ledger")

            # Cold fan-in: several HTTP requests share exactly one DB builder.
            displays.mode = "gate"
            cold = [pool.submit(request, admin, "/api/admin/state", cookie=cookie, bound=BOUNDED)
                    for _ in range(6)]
            assert displays.started.wait(2)
            eventually(lambda: displays.calls["state"] == 1)
            probes()
            displays.gate.set()
            for future in cold:
                assert future.result(timeout=BOUNDED).json() == {"value": "before"}
            assert displays.calls["state"] == 1

            # Stale fan-in serves old data immediately; an in-flight snapshot
            # taken before a committed mutation cannot refill the cleared cache.
            displays.gate.clear()
            displays.started.clear()
            time.sleep(.25)
            stale = [pool.submit(request, admin, "/api/admin/state", cookie=cookie) for _ in range(6)]
            for future in stale:
                assert future.result(timeout=BOUNDED).json() == {"value": "before"}
            assert displays.started.wait(2)
            assert displays.calls["state"] == 2
            with psycopg.connect(dsn) as conn:
                conn.execute("UPDATE display_value SET value='after'")
            request(admin, "/api/admin/commands", method="POST", body={}, cookie=cookie, headers=csrf)
            displays.mode = "normal"
            assert request(admin, "/api/admin/state", cookie=cookie).json() == {"value": "after"}
            displays.gate.set()
            eventually(lambda: not service.refreshing)
            assert request(admin, "/api/admin/state", cookie=cookie).json() == {"value": "after"}

            # Two distinct delayed views occupy the bounded builder slots; a
            # third cold view must fail fast rather than launching more work.
            service.clear()
            displays.mode = "gate"
            displays.gate.clear()
            blocked = [pool.submit(request, admin, f"/api/admin/{key}", cookie=cookie, bound=BOUNDED)
                       for key in ("state", "record")]
            eventually(lambda: displays.active == 2)
            request(admin, "/api/admin/shadow", expected=503, cookie=cookie)
            probes()
            displays.gate.set()
            for future in blocked:
                future.result(timeout=BOUNDED)
            assert displays.peak == 2

            # Actual SQL cancellation and request-pool exhaustion both become
            # bounded HTTP 503s, while static/session/health routes keep serving.
            displays.mode = "timeout"
            service.clear()
            failure = pool.submit(request, admin, "/api/admin/state", expected=503, cookie=cookie)
            probes()
            failure.result(timeout=BOUNDED)
            displays.mode = "normal"
            service.clear()
            from contextlib import ExitStack
            with ExitStack() as leases:
                for _ in range(4):
                    leases.enter_context(db.connect())
                failed = pool.submit(request, admin, "/api/admin/state", expected=503,
                                     cookie=cookie, bound=BOUNDED)
                eventually(lambda: displays.active == 1)
                probes()
                failed.result(timeout=BOUNDED)
            assert request(admin, "/api/admin/state", cookie=cookie).json() == {"value": "after"}

            # Same-game and global refresh fencing still hold across lanes.
            workload.release.set()
            for future in running:
                future.result(timeout=3)
            for lane in LANES:
                worker.tick(lane)
            same_game = workload.enqueue("kit", "compute-game")
            exclusive = workload.enqueue("weekly", "")
            # A running compute owner blocks media on that same game.
            with psycopg.connect(dsn) as conn:
                conn.execute("UPDATE ledger_workflow_jobs SET status='running',heartbeat_at=now() WHERE id=%s",
                             (ids[0],))
            worker.tick("media")
            worker.tick("compute")  # weekly refresh cannot claim with any active game
            with psycopg.connect(dsn) as conn:
                assert conn.execute("SELECT count(*) FROM executions").fetchone()[0] == 6
                conn.execute("UPDATE ledger_workflow_jobs SET status='done' WHERE id=%s", (ids[0],))
            worker.tick("compute")
            with psycopg.connect(dsn) as conn:
                conn.execute("UPDATE ledger_workflow_jobs SET status='running',heartbeat_at=now() WHERE id=%s",
                             (exclusive,))
            worker.tick("media")  # any running weekly refresh blocks all game jobs
            with psycopg.connect(dsn) as conn:
                assert conn.execute("SELECT status FROM ledger_workflow_jobs WHERE id=%s",
                                    (same_game,)).fetchone()[0] == "queued"
                conn.execute("UPDATE ledger_workflow_jobs SET status='done' WHERE id=%s", (exclusive,))
            worker.tick("media")
            for lane in LANES:
                worker.tick(lane)
            with psycopg.connect(dsn) as conn:
                assert conn.execute("SELECT count(*) FROM executions").fetchone()[0] == 8
                assert conn.execute("SELECT count(*) FROM ledger_workflow_jobs WHERE status<>'done'").fetchone()[0] == 0

            # Lock public publication reads. The public process answers from the
            # published data it already holds in memory (never a private
            # snapshot), within the bound, while Python's display read times out.
            with psycopg.connect(dsn) as locked:
                locked.execute("LOCK ledger_public_versions IN ACCESS EXCLUSIVE MODE")
                service.clear()
                displays.mode = "timeout"
                faults = [pool.submit(request, public, "/api/public/ledger", expected=200, bound=3),
                          pool.submit(request, admin, "/api/admin/state", expected=503, cookie=cookie)]
                probes()
                for future in faults:
                    future.result(timeout=BOUNDED)
            # Whole-database outage: static and authentication remain alive;
            # workers fail without executing anything and admin reads fail closed.
            subprocess.run(["pg_ctl", "-D", str(data), "-m", "immediate", "-w", "stop"],
                           check=True, timeout=8, stdout=subprocess.DEVNULL)
            # Clear Node's previous failure backoff by restarting its private
            # test process. This proves a real refused DB connection, not just
            # another 503 from the earlier SQL-timeout cache.
            restart_public()
            service.clear()
            displays.mode = "normal"
            outage = pool.submit(request, admin, "/api/admin/state", expected=503,
                                 cookie=cookie, bound=BOUNDED)
            probes()
            request(public, "/api/public/ledger", expected=503)
            outage.result(timeout=BOUNDED)
            for lane in LANES:
                start = time.monotonic()
                try:
                    worker.tick(lane)
                except psycopg.OperationalError:
                    pass
                else:
                    raise AssertionError("Unavailable DB must not execute a worker")
                assert time.monotonic() - start < BOUNDED
            assert len(workload.children) == 8
            assert not service.inflight
            assert displays.active == 0
            assert service.display_slots.acquire(False)
            assert service.display_slots.acquire(False)
            service.display_slots.release()
            service.display_slots.release()
            print("RESILIENCE_OK " + json.dumps({"max_seconds_by_route": timings,
                                               "executed_once": 8, "peak_display_builders": displays.peak}))
    finally:
        workload.release.set()
        for child in workload.children:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=2)
        db.close_api_pool()


if __name__ == "__main__":
    # Refuse ad-hoc use with inherited credentials, even before imports of app
    # modules. The launcher supplies only PATH/HOME/LANG/PYTHONPATH.
    assert not any(key in os.environ for key in (
        "DATABASE_URL", "PUBLIC_DATABASE_URL", "APP_PASSWORD", "ODDS_API_KEY",
        "REPLIT_DEPLOYMENT", "PGHOST", "PGPASSWORD")), "Use the isolated pytest launcher"
    work = Path(sys.argv[1]).resolve()
    assert work.is_dir()
    with cluster(work) as (dsn, data):
        schema(dsn)
        scenario(work, dsn, data)

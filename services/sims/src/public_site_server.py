"""Public service launcher: only restricted credentials reach the web process."""
import os
from pathlib import Path
import subprocess
import sys
import time
import signal


def public_environment():
    # A positive allowlist: never inherit DATABASE_URL, PG*, APP_PASSWORD,
    # ODDS_API_KEY, session secrets or cloud storage credentials into public code.
    allowed = ("PATH", "HOME", "LANG", "NODE_ENV", "PUBLIC_DATABASE_URL", "PUBLIC_ORIGIN",
               "PUBLIC_READER_PASSWORD", "PUBLIC_DB_HOST", "PUBLIC_DB_PORT", "PUBLIC_DB_NAME", "PUBLIC_DB_SSL")
    env = {**{key: os.environ[key] for key in allowed if key in os.environ},
           "PORT": os.environ.get("PORT", "5002")}
    if "PUBLIC_DATABASE_URL" not in env and "PUBLIC_READER_PASSWORD" in env:
        # Connection metadata is not a credential. The owner connection stays
        # entirely in this private supervisor; only restricted login reaches child.
        from psycopg.conninfo import conninfo_to_dict
        info = conninfo_to_dict(os.environ["DATABASE_URL"])
        env.setdefault("PUBLIC_DB_HOST", info.get("host", ""))
        env.setdefault("PUBLIC_DB_PORT", info.get("port", "5432"))
        env.setdefault("PUBLIC_DB_NAME", info.get("dbname", ""))
        env.setdefault("PUBLIC_DB_SSL", "false" if info.get("sslmode") == "disable" else "true")
    return env


def main():
    """Run the public web process and start it again if it ever stops.

    It used to exit when the child stopped, which left the public site down until
    the next republish.
    """
    root = Path(__file__).resolve().parent.parent
    os.chdir(root)
    child = None
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True
        if child and child.poll() is None:
            child.terminate()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    quick = 0
    try:
        while not stopping:
            started = time.monotonic()
            child = subprocess.Popen(["node", "artifacts/api-server/src/public-entry.mjs"],
                                     env=public_environment())
            code = child.wait()
            if stopping:
                break
            # Back off only when it keeps stopping straight away.
            quick = quick + 1 if time.monotonic() - started < 30 else 0
            delay = min(30, 1 + 2 * quick)
            print(f"Public site process stopped (code {code}); starting it again in {delay}s", flush=True)
            time.sleep(delay)
    finally:
        if child and child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()


if __name__ == "__main__":
    main()

"""Bounded multi-service regression; never inherits a ledger connection."""
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys

import pytest


def test_isolated_service_resilience(tmp_path):
    for executable in ("initdb", "pg_ctl", "node"):
        assert shutil.which(executable), f"Resilience check requires {executable}"
    # Positive allowlist: neither real database credentials nor provider secrets
    # can reach the harness. A fresh cluster, not a schema in the real ledger.
    env = {key: os.environ[key] for key in ("PATH", "HOME", "LANG") if key in os.environ}
    root = Path(__file__).resolve().parents[1]
    env["PYTHONPATH"] = str(root)
    proc = subprocess.Popen(
        [sys.executable, str(root / "tests/resilience/scenario.py"), str(tmp_path)],
        cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, start_new_session=True,
    )
    try:
        output, _ = proc.communicate(timeout=90)
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        output, _ = proc.communicate(timeout=5)
        pytest.fail("Isolated resilience scenario exceeded 90 seconds:\n" + output)
    finally:
        # Also remove descendants on assertion failures. They share this private
        # process group; no workspace workflow or production process is targeted.
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        # pg_ctl intentionally detaches postgres into its own session. Stop it
        # explicitly as well, including if startup or harness cleanup hung.
        if (tmp_path / "pgdata/postmaster.pid").exists():
            subprocess.run(
                ["pg_ctl", "-D", str(tmp_path / "pgdata"), "-m", "immediate", "-w", "stop"],
                env=env, timeout=10, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
    assert proc.returncode == 0, output
    assert "RESILIENCE_OK" in output, output
    print(next(line for line in output.splitlines() if line.startswith("RESILIENCE_OK")))

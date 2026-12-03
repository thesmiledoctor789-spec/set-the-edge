"""Publish 2 regression checks with the retired package actually uninstalled."""
import ast
import importlib.util
from pathlib import Path
import subprocess
import sys
import pytest
from src import admin_lock_authority, admin_cutover


def test_no_runtime_streamlit_dependency():
    assert importlib.util.find_spec("streamlit") is None
    for path in Path("src").rglob("*.py"):
        tree = ast.parse(path.read_text())
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [node.module or ""]
            assert not any(n == "streamlit" or n.startswith("streamlit.") for n in names), path
    assert not Path("app.py").exists()
    assert not Path(".streamlit/config.toml").exists()
    assert 'name = "streamlit"' not in Path("uv.lock").read_text()


def test_api_and_replay_import_without_legacy_package():
    result = subprocess.run([sys.executable, "-c", """
import importlib.abc, sys
class RefuseLegacy(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname == 'streamlit' or fullname.startswith('streamlit.'):
            raise AssertionError('API depends on retired package: '+fullname)
sys.meta_path.insert(0, RefuseLegacy())
from src import admin_server, admin_service, admin_jobs, admin_readiness, simlab_server
from src.pbp_sim import story_video
app = admin_server.make_server()
assert not any('admin-legacy' in getattr(route, 'path', '') for route in app.routes)
assert not any(name.startswith('streamlit') for name in sys.modules)
"""], capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stderr


def test_writer_cannot_be_restored_by_compatibility_command(monkeypatch):
    def forbidden():
        raise AssertionError("Rejected legacy request must not reach the database")
    monkeypatch.setattr(admin_cutover.db, "connect", forbidden)
    assert admin_lock_authority.owner() == "web"
    admin_lock_authority.require("web")
    for surface in ("legacy", "cli", "", None):
        with pytest.raises(ValueError, match="Only /admin"):
            admin_lock_authority.require(surface)
        with pytest.raises(ValueError, match="Only /admin"):
            admin_cutover.switch(surface, approved=True)


def test_no_legacy_child_process_or_revert_control():
    source = Path("src/admin_server.py").read_text()
    assert "subprocess" not in source and "legacy_ws" not in source
    for path in Path("artifacts/sunday-ledger-public/src/admin").glob("*.tsx"):
        assert "revert to legacy" not in path.read_text().lower()

"""The restored data archive must not replace the calibration tied to the code."""
import pandas as pd
import pytest
from src import workflow_assets as assets
from src.calibration import calibration_signature


def rows(signature):
    return pd.DataFrame([dict(prediction_season=2026, calibration_signature=signature)]).to_csv(index=False).encode()


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    assets.CALIBRATION.parent.mkdir(parents=True)
    class Storage:
        def exists(self, key): return True
    monkeypatch.setattr(assets, "Client", Storage)
    return tmp_path


def restore_writing(raw):
    return lambda pointer: assets.CALIBRATION.write_bytes(raw)


def test_archive_from_before_a_model_change_does_not_replace_the_deployed_file(workspace, monkeypatch):
    current, old = rows(calibration_signature()), rows("signature-before-the-change")
    assets.CALIBRATION.write_bytes(current)
    monkeypatch.setattr(assets, "restore", restore_writing(old))
    assets.ensure_runtime()
    assert assets.CALIBRATION.read_bytes() == current


def test_archived_file_is_kept_when_only_it_fits_the_code(workspace, monkeypatch):
    current, stale = rows(calibration_signature()), rows("never-refit")
    assets.CALIBRATION.write_bytes(stale)
    monkeypatch.setattr(assets, "restore", restore_writing(current))
    assets.ensure_runtime()
    assert assets.CALIBRATION.read_bytes() == current


def test_restore_runs_once_per_container(workspace, monkeypatch):
    calls = []
    monkeypatch.setattr(assets, "restore", lambda pointer: calls.append(pointer))
    assets.ensure_runtime(); assets.ensure_runtime()
    assert len(calls) == 1

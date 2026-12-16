from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
from unittest.mock import Mock
import pandas as pd
import pytest
from src import workflow_worker as worker

NOW=datetime(2026,11,10,5,tzinfo=timezone.utc)  # Monday 11 PM CT, not Tuesday morning.


@pytest.fixture
def setup(monkeypatch):
    last=dict(game_id="last",season=2026,week=9,gameday="2026-11-09",gametime="20:15",home_score=None,away_score=None,game_type="REG")
    next_game=dict(game_id="next",season=2026,week=10,gameday="2026-11-12",gametime="20:15",home_score=None,away_score=None,game_type="REG")
    schedules=pd.DataFrame([last,next_game])
    monkeypatch.setattr("src.data_loader.load_dataset",lambda *a,**k:SimpleNamespace(to_pandas=lambda:schedules))
    @contextmanager
    def connect():yield Mock()
    monkeypatch.setattr(worker.db,"connect",connect)
    monkeypatch.setattr("src.official_public.status_for",lambda *a:{"state":"Final"})
    monkeypatch.setattr("src.publication_schedule.schedule_news",lambda *a:None)
    from src.workflow_settings import defaults
    monkeypatch.setattr("src.workflow_settings.load",defaults)
    monkeypatch.setattr(worker.queue,"slot_rows",lambda *a:[])
    monkeypatch.setattr(worker.queue,"slots",lambda *a:set())
    queued=Mock();monkeypatch.setattr(worker.queue,"enqueue",queued)
    return dict(season=2026,week=10,fixtures=pd.DataFrame([next_game])),queued


def test_refresh_starts_after_last_final_before_tuesday(setup):
    bundle,q=setup
    worker.schedule(bundle,NOW)
    assert q.call_args.args==("weekly",2026,10)
    assert q.call_args.kwargs["slot"].startswith("weekly-first:2026:10:")


def test_no_rollover_before_last_game_final(setup,monkeypatch):
    bundle,q=setup
    monkeypatch.setattr("src.official_public.status_for",lambda *a:{"state":"Live"})
    worker.schedule(bundle,NOW)
    q.assert_not_called()


@pytest.mark.parametrize("minutes,expected",[(59,False),(61,True)])
def test_source_retry_is_hourly(setup,monkeypatch,minutes,expected):
    bundle,q=setup
    failed=dict(id=1,slot="weekly-first:2026:10:one",status="failed",payload={"scheduled":True},finished_at=NOW-timedelta(minutes=minutes))
    monkeypatch.setattr(worker.queue,"slot_rows",lambda *a:[failed])
    worker.schedule(bundle,NOW)
    assert q.called==expected


def test_first_sim_after_fresh_bundle_not_old_two_day_slot(setup,monkeypatch):
    bundle,q=setup
    done=dict(id=1,slot="weekly-first:2026:10:one",status="done",payload={})
    monkeypatch.setattr(worker.queue,"slot_rows",lambda *a:[done])
    worker.schedule(bundle,NOW)
    assert len(q.call_args_list)==1
    assert q.call_args.args==("initial",2026,10,"next")
    monkeypatch.setattr(worker.queue,"slots",lambda *a:{"next:initial"})
    q.reset_mock();worker.schedule(bundle,NOW)
    q.assert_not_called()


def test_weekly_job_is_found_directly_not_among_recent_jobs(setup,monkeypatch):
    """A busy week pushed the finished weekly job out of the recent list and a
    second full rebuild started on game day. The lookup is now by slot."""
    bundle,q=setup
    asked=[]
    done=dict(id=1,slot="weekly-first:2026:10:one",status="done",payload={})
    monkeypatch.setattr(worker.queue,"slot_rows",lambda prefix:asked.append(prefix) or [done])
    monkeypatch.setattr(worker.queue,"jobs",lambda *a:pytest.fail("scheduler scanned recent jobs"),raising=False)
    worker.schedule(bundle,NOW)
    assert asked==["weekly-first:2026:10"]
    assert all(call.args[0]!="weekly" for call in q.call_args_list)


def test_failed_hand_started_rebuild_is_retried(setup,monkeypatch):
    """A rebuild started from the admin has no "scheduled" flag. Its failure must
    not stop the hourly retry."""
    bundle,q=setup
    failed=dict(id=1,slot="weekly-first:2026:10:manual:abc",status="failed",payload={},finished_at=NOW-timedelta(minutes=61))
    monkeypatch.setattr(worker.queue,"slot_rows",lambda *a:[failed])
    worker.schedule(bundle,NOW)
    assert q.call_args.args==("weekly",2026,10)


def test_running_hand_started_rebuild_is_not_doubled(setup,monkeypatch):
    bundle,q=setup
    running=dict(id=1,slot="weekly-first:2026:10:manual:abc",status="running",payload={},finished_at=None)
    monkeypatch.setattr(worker.queue,"slot_rows",lambda *a:[running])
    worker.schedule(bundle,NOW)
    q.assert_not_called()

"""Publication privacy and immutable evidence; no paid requests or model inference."""
from datetime import datetime, timezone
import copy
import json
import os
from unittest.mock import Mock

import pandas as pd
import pytest

from src import public_publish as public


def game():
    return pd.Series(dict(game_id="2026_08_ARI_DAL", season=2026, week=8,
        home_team="DAL", away_team="ARI", gameday="2026-11-01", gametime="13:00",
        home_score=21, away_score=24))


def observation():
    return dict(tier="Unlocked", saved_at="2026-11-01T08:00:00+00:00",
        inputs=dict(qbs={"DAL":"A Quarterback", "ARI":"B Quarterback"},
                    weather=dict(roof="closed", temperature=70, wind=0, raw_fantasylife="PRIVATE"),
                    players=[dict(team="ARI",player_name="An Absence",status="out",raw="PRIVATE")],
                    private_scenario_name="PRIVATE"),
        market={"spread":7, "total":44.5, "quoted_at":"2026-11-01T07:00:00Z"},
        results=dict(summary=dict(projected_margin=6, projected_total=45,
                     home_projected_score=25.5, away_projected_score=19.5,
                     home_points_p10=10,home_points_median=24,home_points_p90=38,
                     raw_fantasylife="PRIVATE", arbitrary={"secret":"PRIVATE"}),
            players=[dict(player_id="1",player_name="A Player", team="DAL", position="QB",
                          passing_yards_mean=250,passing_yards_p10=190,
                          passing_yards_median=245,passing_yards_p90=320,
                          quality_source="PRIVATE", salary="PRIVATE")],
            distribution=[dict(team="DAL", score=21, probability=.05, raw="PRIVATE")],
            lean_distributions={"spread":{"values":[-1,0,1],"counts":[100,50,200]},
                                "total":{"values":[40,41],"counts":[10,20]},
                                "players":{"PRIVATE":{}}},
            model_version="frozen", api_usage={"secret":"PRIVATE"}))


def test_public_allowlist_excludes_every_private_source_and_never_mutates_input():
    obs = observation()
    before = copy.deepcopy(obs)
    payload = public.snapshot(game(),obs)
    assert "PRIVATE" not in json.dumps(payload)
    assert obs == before
    assert payload["summary"]["home_projected_score"] == 25.5
    assert payload["players"][0]["passing_yards_mean"] == 250
    assert payload["distributions"]["spread"]["counts"] == [100,50,200]
    assert payload["conditions"]["weather"]["roof"] == "closed"


def test_uploaded_coverage_and_dc_data_never_pass_public_allowlists():
    obs = observation()
    for container in (obs, obs["inputs"], obs["results"], obs["results"]["summary"],
                      obs["results"]["players"][0]):
        container.update(coverage_profiles_2026={"private":"CURRENT_COVERAGE_PRIVATE"},
                         man_rate=.434, dc_changed=True, coverage_sha256="CURRENT_COVERAGE_PRIVATE")
    serialized = json.dumps(public.snapshot(game(), obs))
    for forbidden in ("CURRENT_COVERAGE_PRIVATE", "coverage_profiles_2026", '"man_rate"',
                      '"dc_changed"', '"coverage_sha256"'):
        assert forbidden not in serialized


def test_actual_saved_rush_attempt_field_names_are_retained():
    obs = observation()
    obs["results"]["summary"]["home_rush_attempts_p10"] = 19
    data = public.snapshot(game(), obs)
    assert data["summary"]["home_rush_attempts_p10"] == 19
    assert any(r["stat"] == "rush_attempts" and r["p10"] == 19 for r in data["team_stats"])


def test_unreviewed_private_sim_cannot_enter_public_record():
    obs = observation()
    record = dict(tier="Unlocked",sim_timestamp="2026-11-01T09:00:00+00:00",
                  ats_result="W",line_spread=8)
    assert public.snapshot(game(),obs,record=record)["grade"] == {}


def test_matching_reviewed_record_keeps_its_exact_graded_line():
    obs = observation()
    grade = dict(tier="Unlocked",sim_timestamp=obs["saved_at"],ats_result="W",
                 line_spread=7, line_total=44.5, status="graded",ats_pick_team="ARI",ou_direction="Under")
    payload = public.snapshot(game(),obs,record=grade,
        line_history=[dict(timestamp="2026-11-01T17:59:00Z",spread=8,total=45)])
    assert payload["grade"]["line_spread"] == 7
    assert payload["grade"]["home_score"] == 21
    assert payload["grade"]["away_score"] == 24
    assert payload["grade"]["ats_clv"] == -1
    assert payload["grade"]["ou_clv"] == -.5


def test_no_histograms_fabricated_for_old_saves():
    obs=observation()
    del obs["results"]["lean_distributions"]
    data=public.snapshot(game(),obs)
    assert data["distributions"]["spread"] == {}
    assert data["distributions"]["total"] == {}


def test_reviewed_completed_game_uses_record_eligible_save_not_later_scenario():
    early = observation()
    later = copy.deepcopy(early)
    later["saved_at"] = "2026-11-02T08:00:00Z"
    later["results"]["summary"]["projected_margin"] = 99
    assert public.reviewed_observation([early, later],
        {"sim_timestamp": early["saved_at"]}) is early
    assert public.reviewed_observation([early, later]) is later


def test_public_launcher_parses_ssl_metadata_without_owner_database_io(monkeypatch):
    from contextlib import contextmanager
    from types import SimpleNamespace
    from src.public_site_server import public_environment
    @contextmanager
    def connect():
        yield SimpleNamespace(info=SimpleNamespace(host="db", port=5432, dbname="test"),
                              pgconn=SimpleNamespace(ssl_in_use=False))
    monkeypatch.setattr(public.store, "connect", Mock(side_effect=AssertionError("Startup must not open an owner connection")))
    monkeypatch.delenv("PUBLIC_DATABASE_URL", raising=False)
    for key in ("PUBLIC_DB_HOST", "PUBLIC_DB_NAME", "PUBLIC_DB_SSL"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("PUBLIC_READER_PASSWORD", "test-not-a-real-secret")
    monkeypatch.setenv("DATABASE_URL", "postgresql://test:test@db:5432/test?sslmode=disable")
    env = public_environment()
    assert env["PUBLIC_DB_HOST"] == "db"
    assert env["PUBLIC_DB_SSL"] == "false"


def test_nested_value_under_allowed_name_does_not_pass():
    assert public.leaves({"player_name":{"private":"nested"},"mean":float("nan")}, public.PLAYER) == {}
    assert public.histogram({"values":[1,2],"counts":[10]}) == {}
    assert public.histogram({"values":[float("inf")],"counts":[1]}) == {}




def test_child_environment_never_inherits_admin_secrets(monkeypatch):
    from src.public_site_server import public_environment
    for key in ("DATABASE_URL","APP_PASSWORD","ODDS_API_KEY","SESSION_SECRET","PGPASSWORD"):
        monkeypatch.setenv(key,"do-not-inherit")
    monkeypatch.delenv("PUBLIC_READER_PASSWORD",raising=False)
    monkeypatch.setenv("PUBLIC_DATABASE_URL","test-public-only")
    child=public_environment()
    assert child["PUBLIC_DATABASE_URL"] == "test-public-only"
    assert not {"DATABASE_URL","APP_PASSWORD","ODDS_API_KEY","SESSION_SECRET","PGPASSWORD"} & child.keys()


def test_exact_lock_outbox_publishes_without_relocking(monkeypatch):
    from src import public_lock_outbox as outbox
    from contextlib import contextmanager
    value=dict(inputs={"qbs":{"DAL":"A"}},result={"summary":{"projected_margin":7}},
               pick={"locked_at":"2026-11-01T10:00:00Z"},bundle_id="model")
    class Cursor:
        def fetchall(self): return [{"game_id":"2026_08_ARI_DAL","payload":value}]
    class Conn:
        def execute(self,*args): return Cursor()
    @contextmanager
    def connect(): yield Conn()
    monkeypatch.setattr(outbox.store,"connect",connect)
    publish=Mock()
    monkeypatch.setattr(public,"publish_lock",publish)
    assert outbox.retry({"bundle_id":"model"}) == 1
    publish.assert_called_once_with({"bundle_id":"model"},"2026_08_ARI_DAL",
                                   value["inputs"],value["result"],value["pick"])

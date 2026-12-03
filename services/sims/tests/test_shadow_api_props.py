from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from src import simlab_prop_market as api, shadow_api_props as shadow
from src.shadow_picks import prop_forecast, empirical as distribution


def quote(book="A", **kwargs):
    return dict(player_id="p", player_name="Player", team="SF", stat="receiving_yards",
                line=50.5, over_price=kwargs.get("over_price", -110),
                under_price=kwargs.get("under_price", -110), book=book)


def test_anytime_yes_only_and_paired_no_are_not_discarded():
    people = [dict(player_id="p", player_name="Player", team="SF")]
    payload = dict(bookmakers=[dict(key="A", markets=[dict(key="player_anytime_td", outcomes=[
        dict(description="Player", name="Yes", price=140)])])])
    rows = api.normalize(payload, people)
    assert len(rows) == 1
    assert rows[0]["stat"] == "anytime_td" and rows[0]["line"] == .5
    assert rows[0]["under_price"] is None
    payload["bookmakers"][0]["markets"][0]["outcomes"].append(dict(description="Player", name="No", price=-170))
    assert api.normalize(payload, people)[0]["under_price"] == -170
    f = prop_forecast(distribution([0, 1, 1, 0, 1]), .5, 140, None)
    assert f["over_probability"] == .6 and f["side"] == "Over"
    assert "not de-vigged" in f["status"]
    f = prop_forecast(distribution([0, 0, 1, 0]), .5, 140, None)
    assert f["side"] is None  # No fabricated Under bet on a Yes-only board.


def test_best_prices_and_consensus_keep_real_books():
    rows = shadow.snapshots([quote("A", over_price=110, under_price=-130),
                             quote("B", over_price=-120, under_price=100)])
    best = next(r for r in rows if r["quote_type"] == "Best available")
    assert (best["over_price"], best["over_book"], best["under_price"], best["under_book"]) == (110, "A", 100, "B")
    consensus = next(r for r in rows if r["quote_type"] == "Consensus")
    assert (consensus["over_price"], consensus["under_price"]) in [(110, -130), (-120, 100)]
    assert consensus["contributing_books"] == ["A", "B"]


def test_manual_precedence_no_duplicate_grading_and_no_cross_player_override():
    now = datetime.now(timezone.utc)
    def row(i, source, **kwargs):
        return dict(id=i, game_id="g", entered_at=now+timedelta(seconds=i),
                    payload=dict(quote(**kwargs), source=source))
    manual, before, after = row(2, "Manual"), row(1, "API"), row(3, "API")
    other = row(4, "API", book="B")
    assert shadow.effective([before, manual, after, other]) == [manual, other]
    assert shadow.effective([before, after]) == [after]


@pytest.mark.parametrize("stage", [None, "initial", "news", "kit"])
def test_initial_and_unscheduled_pulls_never_reach_api(stage, monkeypatch):
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "true")
    request = Mock()
    monkeypatch.setattr(api.market, "_request", request)
    with pytest.raises(ValueError, match="only"):
        api.refresh(SimpleNamespace(), [], stage=stage)
    request.assert_not_called()


def test_stage_wiring_only_final_and_game_day(monkeypatch):
    from src import workflow_actions as actions
    import pandas as pd
    request = Mock(return_value=dict(quotes=1, shadow_rows=3))
    monkeypatch.setattr(api, "enabled", lambda: True)
    monkeypatch.setattr(api, "refresh", request)
    monkeypatch.setattr(actions.simlab, "roster", lambda *_: pd.DataFrame([quote()]))
    monkeypatch.setattr(actions.queue, "log", Mock())
    for kind in ("initial", "news", "final", "game_day"):
        actions.stage_props(dict(id=1, kind=kind), {}, SimpleNamespace(home_team="SF", away_team="LV"))
    assert [call.kwargs["stage"] for call in request.call_args_list] == ["final", "game_day"]


def test_runtime_release_kernel_can_load_a_different_matchup(monkeypatch):
    """Coverage data already fitted in the release must work for all teams."""
    import pandas as pd
    from src.pbp_sim import story_runtime as runtime
    fields = ("off_pass", "def_pass", "off_rush", "def_rush", "success_rate",
              "neutral_pass_rate", "plays_per_game")
    ratings = pd.DataFrame([dict(season=2026, as_of_week=9, team=t, **dict.fromkeys(fields, 0.))
                            for t in ("SF", "LV")])
    monkeypatch.setattr(runtime.strength, "attach", lambda pack, *_: pack)
    monkeypatch.setattr(runtime.simlab, "roster", lambda _, team: pd.DataFrame([
        dict(player_name="QB "+team, position="QB", player_id=team)]))
    monkeypatch.setattr(runtime, "parameters", lambda: ({}, {}))
    # This test isolates coverage initialization, not the QB evidence adapter.
    monkeypatch.setattr("src.qb_rushing_profile.attach_engine", lambda *args: None)
    ctx = {k: dict(values={}, league=0.) for k in
           ("qb_completion", "qb_scramble", "qb_ttt", "off_pressure", "def_pressure", "def_blitz")}
    mix = pd.DataFrame([dict(team=t, man=.6, zone=.4, other=0.) for t in ("SF", "LV")]).set_index("team")
    package = dict(bundle=dict(season=2026, week=9, ratings=ratings, players=None), heads={}, context=ctx,
                   kernel=dict(teams={t: dict(qb_id=t) for t in ("SF", "LV")}), personnel={},
                   coverage=dict(receiver=dict(mix=mix), quarterback=dict(effects={
                       (t, c): v for t in ("SF", "LV") for c, v in (("man", 1.1), ("zone", .9))})))
    official = dict(projection={s+k: 0. for s in ("home", "away") for k in ("_qb_delta", "_starter_qb_rating")},
                    inputs=dict(qbs={t: "QB "+t for t in ("SF", "LV")}, players=[]), players=[],
                    availability=dict(units=[dict(team=t, unit=u, missing_index=0.)
                                             for t in ("SF", "LV") for u in ("OL", "EDGE", "IDL")]))
    pack, _ = runtime.current_pack(package, SimpleNamespace(home_team="SF", away_team="LV"), official)
    assert all(pack["teams"][t]["coverage_context"]["efficiency_factor"] == pytest.approx(1.02)
               for t in ("SF", "LV"))
    assert "coverage_context" not in package["kernel"]["teams"]["SF"]

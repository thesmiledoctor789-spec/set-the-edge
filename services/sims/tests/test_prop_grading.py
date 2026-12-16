"""Published props settle on their own once the game is over and stats exist."""
from datetime import datetime, timezone
from src import prop_grading, simlab_leans

NOW = datetime(2026, 11, 16, 5, 0, tzinfo=timezone.utc)


def row(game, kickoff, *props):
    return dict(game_id=game, kickoff=kickoff, week="10", props=list(props))


def test_only_unsettled_props_from_finished_games_wait_for_stats():
    rows = [
        row("early", "2026-11-15T18:00:00Z", dict(player_id="a", stat="receptions", result=""),
            dict(player_id="b", stat="receptions", result="W")),
        row("live", "2026-11-16T03:30:00Z", dict(player_id="c", stat="receptions", result="")),
        row("monday", "2026-11-17T01:15:00Z", dict(player_id="d", stat="receptions")),
        row("ancient", "2026-11-01T18:00:00Z", dict(player_id="e", stat="receptions")),
        row("none", None, dict(player_id="f", stat="receptions")),
    ]
    assert prop_grading.waiting(rows, NOW) == {("early", 10, "a", "receptions")}


def test_stats_come_from_the_current_nflverse_file_first():
    assert "stats_player/stats_player_week_{season}.csv" in simlab_leans.FINALS_URLS[0]


def test_auto_pulls_stats_only_when_something_is_waiting(monkeypatch):
    from contextlib import nullcontext
    state = dict(published=[row("early", "2026-11-15T18:00:00Z", dict(player_id="a", stat="receptions"))], pulls=[])
    class Conn:
        def execute(self, sql, params=None):
            class R:
                def fetchone(self): return None
            return R()
    monkeypatch.setattr(prop_grading.store, "connect", lambda: nullcontext(Conn()))
    monkeypatch.setattr(prop_grading, "_published", lambda conn, season: state["published"])
    def pull(season, weeks=None):
        state["pulls"].append(weeks)
        state["published"] = [row("early", "2026-11-15T18:00:00Z", dict(player_id="a", stat="receptions", result="W"))]
    monkeypatch.setattr("src.simlab_leans.refresh_finals", pull)
    monkeypatch.setattr("src.espn_stats.ingest", lambda season, wanted: state.setdefault("espn", wanted) and 0)
    monkeypatch.setattr("src.official_public.refresh", lambda: None)
    monkeypatch.setattr("src.props_records.refresh_public_records", lambda: None)
    monkeypatch.setattr("src.recap.generate", lambda *a, **k: None)
    bundle = dict(season=2026, week=10)
    assert prop_grading.auto(bundle, NOW) == {"settled": 1, "waiting": 0}
    assert state["pulls"] == [{10}]
    assert state["espn"] == [dict(game_id="early", week=10, player_id="a", player_name=None, team=None)]
    assert "skipped" in prop_grading.auto(bundle, NOW) and len(state["pulls"]) == 1


def test_td_plays_wait_for_stats_like_props():
    rows = [row("early", "2026-11-15T18:00:00Z", dict(player_id="a", stat="anytime_td", result=""),
                dict(player_id="b", stat="anytime_td", result="L"))]
    assert prop_grading.waiting(rows, NOW) == {("early", 10, "a", "anytime_td")}


def test_td_play_settles_from_the_stat_line_before_play_by_play(monkeypatch):
    import pandas as pd
    from src import props_report
    monkeypatch.setattr("src.td_settlement.grade", lambda game, lean: dict(result="", units=None, settlement_note="Pending"))
    play = lambda pid: dict(player_id=pid, player_name=pid, team="NYG", stat="anytime_td", side="yes", line=None, price=150, status="locked")
    finals = {"scored": dict(touchdowns=1.0), "blanked": dict(touchdowns=0.0), "old-row": dict(receptions=3.0)}
    final = pd.Series(dict(game_id="g", season=2026, home_score=20, away_score=17))
    out = {r["player_id"]: r for r in props_report.settle([play("scored"), play("blanked"), play("old-row"), play("absent")], finals, final)}
    assert (out["scored"]["result"], out["scored"]["units"], out["scored"]["risk"]) == ("W", 1.5, 1)
    assert (out["blanked"]["result"], out["blanked"]["units"]) == ("L", -1)
    assert out["old-row"]["result"] == "" and out["absent"]["result"] == ""   # no touchdown count: stays pending, never voided here
    live = pd.Series(dict(game_id="g", season=2026, home_score=None, away_score=None))
    assert props_report.settle([play("scored")], finals, live)[0]["result"] == ""


def test_play_by_play_still_decides_once_it_exists(monkeypatch):
    import pandas as pd
    from src import props_report
    monkeypatch.setattr("src.td_settlement.grade", lambda game, lean: dict(result="V", units=0., settlement_note="Did not participate"))
    final = pd.Series(dict(game_id="g", season=2026, home_score=20, away_score=17))
    row_ = dict(player_id="a", player_name="a", team="NYG", stat="anytime_td", side="yes", line=None, price=150)
    assert props_report.settle([row_], {"a": dict(touchdowns=0.0)}, final)[0]["result"] == "V"

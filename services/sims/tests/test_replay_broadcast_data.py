from pathlib import Path

import numpy as np
from PIL import Image
import pytest

from scripts.prepare_broadcast import finite_json, logos
from scripts.broadcast_stats import add_running_stats, drive_summaries
from src.pbp_sim.replay_wp import FEATURES, replay_probabilities


class DisplayEstimator:
    def predict_proba(self, x):
        assert list(x.columns) == FEATURES
        p = np.full(len(x), .7)
        return np.column_stack([1-p, p])


def test_wp_display_anchors_official_prior_and_ends_at_result():
    artifact = dict(model=DisplayEstimator(), timeout_priors={
        bucket: [dict(home=1., away=2., weight=.6), dict(home=2., away=1., weight=.4)]
        for bucket in range(6)})
    plays = [
        dict(clock_before=3600, team="LV", yardline=65, down=1, distance=10,
             quarter=1, home_score=0, away_score=0),
        dict(clock_before=23, team="SF", yardline=66, down=2, distance=11,
             quarter=4, home_score=29, away_score=14),
    ]
    result = replay_probabilities(artifact, plays, "SF", .80385, 10)
    assert result[0]["home_wp_before"] == pytest.approx(.80385)
    assert result[-1]["home_wp_after"] == 1
    assert result[0]["home_wp_after"] == result[1]["home_wp_before"]
    assert result[0]["home_timeouts"] is None
    assert result[1]["away_timeouts"] is None


def test_logo_loader_only_local_uploaded_team_files(tmp_path):
    Image.new("RGBA", (20, 20), "#AA0000").save(tmp_path/"SF.png")
    found, missing = logos(["SF", "LV"], roots=(tmp_path,))
    assert found["SF"].startswith("data:image/png;base64,")
    assert found["LV"] is None
    assert missing == ["LV"]


def test_export_is_strict_json_safe():
    assert finite_json(dict(a=float("nan"), b=[np.int64(2), np.float64(.3)])) == dict(a=None, b=[2, .3])


def test_running_box_score_updates_only_after_play_and_keeps_roles():
    def play(event, stats, **extra):
        return dict(team="LV", event=event, player_stats=stats, **extra)
    def stat(pid, kind, value):
        return dict(team="LV", player_id=pid, stat=kind, value=value)
    data = dict(away="LV", home="SF", players=[
        dict(player_id="q", player_name="Quarterback"),
        dict(player_id="r", player_name="Receiver")],
        panel_players=[dict(team=t, player_id=p, stat="passing_yards")
                       for t, p in (("LV", "q"), ("SF", "s"))],
        plays=[
            play("touchdown", [stat("r", "receptions", 1),
                 stat("r", "targets", 1), stat("r", "receiving_yards", 12),
                 stat("q", "passing_yards", 12)], receiver_id="r"),
            play("sack", [stat("r", "receptions", 1),
                 stat("r", "targets", 1), stat("r", "receiving_yards", 12),
                 stat("q", "passing_yards", 12)]),
            play("interception", []),
            play("scramble", [stat("q", "rushing_yards", 9)], rusher_id="q")])
    add_running_stats(data)
    a, b, c, d = data["plays"]
    assert "passing_attempts" not in a["running_stats_before"]["LV"]["q"]
    assert a["running_stats"]["LV"]["q"]["passing_tds"] == 1
    assert a["running_stats"]["LV"]["r"]["receiving_tds"] == 1
    assert b["running_stats"]["LV"]["q"]["sacks_taken"] == 1
    assert b["running_stats"]["LV"]["q"]["passing_attempts"] == 1
    assert c["running_stats"]["LV"]["q"]["passing_attempts"] == 2
    assert c["running_stats"]["LV"]["q"]["interceptions"] == 1
    assert d["running_stats"]["LV"]["q"]["carries"] == 1
    assert "q" in d["involved_player_ids"]


def test_drive_cards_follow_possession_and_half_not_quarter():
    plays = [
        dict(team="LV", quarter=1, clock_before=2800, event="run", yards=4),
        dict(team="LV", quarter=2, clock_before=2690, event="complete", yards=6),
        dict(team="LV", quarter=2, clock_before=2650, event="punt", yards=40),
        dict(team="SF", quarter=2, clock_before=2640, event="run", yards=2),
        dict(team="SF", quarter=3, clock_before=1800, event="run", yards=3)]
    cards = drive_summaries(plays)
    assert cards[0] == dict(end_play_index=2, team="LV", plays=3,
                            yards=10, elapsed_seconds=160, outcome="Punt")
    assert cards[1]["outcome"] == "End of half"
    assert cards[2]["outcome"] == "End of game"

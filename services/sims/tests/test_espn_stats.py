"""ESPN box scores fill the gap until nflverse posts; they never decide voids."""
from contextlib import nullcontext
from src import espn_stats

SCOREBOARD = {"events": [
    {"id": "401", "competitions": [{"status": {"type": {"completed": True}}, "competitors": [
        {"homeAway": "home", "team": {"abbreviation": "WSH"}}, {"homeAway": "away", "team": {"abbreviation": "NYG"}}]}]},
    {"id": "402", "competitions": [{"status": {"type": {"completed": False}}, "competitors": [
        {"homeAway": "home", "team": {"abbreviation": "BAL"}}, {"homeAway": "away", "team": {"abbreviation": "LAC"}}]}]},
]}
SUMMARY = {"boxscore": {"players": [{"team": {"abbreviation": "NYG"}, "statistics": [
    {"name": "passing", "keys": ["completions/passingAttempts", "passingYards", "yardsPerPassAttempt",
                                 "passingTouchdowns", "interceptions", "sacks-sackYardsLost"],
     "athletes": [{"athlete": {"id": "1", "displayName": "Jaxson Dart"}, "stats": ["21/33", "1,012", "7.4", "2", "1", "3-20"]}]},
    {"name": "rushing", "keys": ["rushingAttempts", "rushingYards", "yardsPerRushAttempt", "rushingTouchdowns", "longRushing"],
     "athletes": [{"athlete": {"id": "4696981", "displayName": "Cam Skattebo"}, "stats": ["18", "77", "4.3", "1", "14"]},
                  {"athlete": {"id": "1", "displayName": "Jaxson Dart"}, "stats": ["5", "-3", "-0.6", "0", "4"]}]},
    {"name": "receiving", "keys": ["receptions", "receivingYards", "yardsPerReception", "receivingTouchdowns",
                                   "longReception", "receivingTargets"],
     "athletes": [{"athlete": {"id": "4696981", "displayName": "Cam Skattebo"}, "stats": ["4", "44", "11.0", "0", "20", "5"]},
                  {"athlete": {"id": "77", "displayName": "Odell Beckham Jr."}, "stats": ["0", "0", "0.0", "0", "0", "2"]}]},
    {"name": "defensive", "keys": ["totalTackles", "defensiveTouchdowns"], "athletes": [{"athlete": {"id": "9", "displayName": "A Linebacker"}, "stats": ["7", "1"]}]},
]}]}, "scoringPlays": [
    {"type": {"text": "Rushing Touchdown", "abbreviation": "TD"}, "text": "Cam Skattebo 3 Yd Run (Graham Gano Kick)"},
    {"type": {"text": "Fumble Recovery (Own)", "abbreviation": "TD"}, "text": "Odell Beckham Jr. 0 Yd Fumble Recovery (Graham Gano Kick)"},
    {"type": {"text": "Field Goal Good", "abbreviation": "FG"}, "text": "Graham Gano 40 Yd Field Goal"},
]}


def test_only_completed_games_and_team_codes_match_ours():
    assert espn_stats.completed_events(SCOREBOARD) == {("NYG", "WAS"): "401"}


def test_box_score_lines():
    people = {p["name"]: p for p in espn_stats.box_score(SUMMARY)}
    back = people["Cam Skattebo"]
    assert (back["rushing_attempts"], back["rushing_yards"], back["receptions"], back["receiving_yards"]) == (18, 77, 4, 44)
    assert back["rush_rec_yards"] == 121 and back["passing_yards"] == 0
    passer = people["Jaxson Dart"]
    assert (passer["completions"], passer["passing_attempts"], passer["passing_yards"]) == (21, 33, 1012)
    assert (passer["passing_tds"], passer["interceptions"], passer["pass_rush_yards"]) == (2, 1, 1009)
    assert people["Odell Beckham Jr."]["receptions"] == 0   # targeted, no catch: a real zero
    assert people["A Linebacker"]["receptions"] == 0         # played, so zero rather than missing


def test_touchdowns_are_the_players_own_scores():
    people = {p["name"]: p for p in espn_stats.box_score(SUMMARY)}
    assert people["Cam Skattebo"]["touchdowns"] == 1       # one rushing, also in the scoring summary: counted once
    assert people["Jaxson Dart"]["touchdowns"] == 0        # two thrown, none scored
    assert people["A Linebacker"]["touchdowns"] == 1       # defensive score
    assert people["Odell Beckham Jr."]["touchdowns"] == 1  # only the scoring summary has a fumble recovery


def test_names_match_across_suffixes_and_punctuation():
    assert espn_stats.name_key("Kenneth Walker III") == espn_stats.name_key("Kenneth Walker")
    assert espn_stats.name_key("Amon-Ra St. Brown") == "amon ra st brown"
    assert espn_stats.name_key("Odell Beckham Jr.") == "odell beckham"


def test_ingest_saves_matched_players_without_a_team_and_never_over_nflverse(monkeypatch):
    saved = []
    class Conn:
        def execute(self, sql, params):
            saved.append((sql, params))
            return type("R", (), {"rowcount": 1})()
    monkeypatch.setattr(espn_stats.store, "connect", lambda: nullcontext(Conn()))
    monkeypatch.setattr(espn_stats, "roster_ids", lambda season: ({"4696981": "00-0040715"}, {}))
    monkeypatch.setattr(espn_stats, "_get", lambda path, params: SCOREBOARD if path == "scoreboard" else SUMMARY)
    wanted = [dict(game_id="2026_10_NYG_WAS", week=10, player_id="00-1", player_name="Odell Beckham", team="NYG"),
              dict(game_id="2026_10_LAC_BAL", week=10, player_id="00-2", player_name="Someone", team="BAL")]
    assert espn_stats.ingest(2026, wanted) == 2      # Skattebo by ESPN id, Beckham by name; unfinished game skipped
    assert {p[2] for _, p in saved} == {"00-0040715", "00-1"}
    for sql, params in saved:
        assert "payload->>'source'='espn'" in sql    # an nflverse row is never replaced
        assert params[3].obj["team"] is None and params[3].obj["source"] == "espn"

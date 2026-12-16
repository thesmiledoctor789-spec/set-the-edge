"""Custom recap: any graded plays of a week on one card, with an honest count."""
import pytest

from src import custom_recap as recap


def game(picks, props=(), listed=()):
    return dict(game_id="2026_12_CHI_DET", season=2026, week=12, kickoff="2026-11-26T18:00:00Z", home_team="DET",
                away_team="CHI", tier="Published", official=dict(eligible=True, picks=picks),
                official_prop_record=list(props), prop_record=list(listed))


def prop(name, stat, side, price, result, pid, line=.5):
    return dict(player_name=name, team="CHI", stat=stat, side=side, line=line, price=price, result=result, player_id=pid)


PUBS = [game(dict(spread=dict(pick="DET -6.5", result="W", price=-108), total=dict(pick="Over 49.5", result="L"),
                  winner=dict(pick="DET", result="", price=-290, tag="strong")),
             [prop("Kyle Monangai", "rushing_yards", "under", -117, "W", "b", 36.5)],
             [prop("Rome Odunze", "two_plus_td", "over", 1300, "W", "c"), prop("Rome Odunze", "first_td", "over", 900, "W", "c"),
              prop("Kyle Monangai", "rushing_yards", "under", -117, "W", "b", 36.5), prop("DJ Moore", "anytime_td", "over", 250, "", "h")])]


def test_only_graded_plays_are_offered_and_first_td_never_is():
    plays = recap.candidates(2026, 12, publications=PUBS)
    assert [p["text"] for p in plays] == ["DET -6.5", "Over 49.5", "Kyle Monangai Under 36.5 rush yds", "Rome Odunze 2+ TDs"]
    assert plays[1]["teams"] == ["CHI", "DET"] and plays[0]["team"] == "DET"
    assert plays[1]["units"] == -1 and plays[3]["units"] == 13          # total at an assumed -110; TD at its price


def test_card_counts_what_it_shows_against_everything_graded():
    plays = recap.candidates(2026, 12, publications=PUBS)
    card = recap.payload(2026, 12, [plays[0]["id"], plays[3]["id"]], "  TD day ", publications=PUBS)
    assert (card["title"], card["shown"], card["graded"]) == ("TD day", 2, 4)
    assert card["record"]["text"] == "2-0" and card["record"]["units"] == pytest.approx(13.93, abs=.01)
    assert [s["title"] for s in card["sections"]] == ["Game picks", "TD scorers"]
    assert recap.payload(2026, 12, [plays[1]["id"]], None, publications=PUBS)["title"] == "Week 12 recap"


def test_nothing_ticked_or_too_many_is_a_plain_message():
    with pytest.raises(ValueError, match="Tick at least one"):
        recap.payload(2026, 12, ["nope"], publications=PUBS)

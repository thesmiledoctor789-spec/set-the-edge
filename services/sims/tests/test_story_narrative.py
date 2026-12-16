"""The kit thread is told from the play log; every post fits a tweet."""
from scripts.broadcast_stats import add_running_stats, drive_summaries
from src.pbp_sim import story_narrative as narrative


def play(step, quarter, clock, team, event, yards=0, home=0, away=0, down=1, distance=10, yardline=50,
         wp=None, **ids):
    stats = ids.pop("stats", [])
    return dict(step=step, quarter=quarter, clock_before=clock, team=team, event=event, yards=yards,
                home_score=home, away_score=away, down=down, distance=distance, yardline=yardline,
                home_wp_before=(wp or (.5, .5))[0], home_wp_after=(wp or (.5, .5))[1],
                player_stats=stats, **ids)


def game():
    s = lambda pid, team, stat, value: dict(team=team, player_id=pid, stat=stat, value=value)
    plays = [
        play(1, 1, 3300, "DEN", "touchdown", 14, away=7, yardline=14, receiver_id="sut", passer_id="nix",
             wp=(.54, .40), stats=[s("sut", "DEN", "receiving_yards", 14), s("sut", "DEN", "receptions", 1),
                                   s("nix", "DEN", "passing_yards", 14)]),
        play(2, 2, 2400, "DEN", "field_goal_made", 0, away=10, yardline=31, wp=(.40, .33)),
        play(3, 2, 1900, "PIT", "touchdown", 2, home=7, away=10, yardline=2, rusher_id="war", wp=(.33, .44),
             stats=[s("war", "PIT", "rushing_yards", 62), s("war", "PIT", "carries", 14)]),
        play(4, 3, 1500, "DEN", "touchdown", 31, home=7, away=17, yardline=31, rusher_id="har", wp=(.44, .22),
             stats=[s("har", "DEN", "rushing_yards", 70), s("har", "DEN", "carries", 12)]),
        play(5, 3, 1200, "DEN", "interception", 0, home=7, away=17, yardline=31, down=2, distance=7, wp=(.18, .36)),
        play(6, 3, 1000, "PIT", "touchdown", 22, home=14, away=17, yardline=22, receiver_id="met", passer_id="rud",
             wp=(.36, .47), stats=[s("met", "PIT", "receiving_yards", 88), s("met", "PIT", "receptions", 6),
                                   s("rud", "PIT", "passing_yards", 231)]),
        play(7, 4, 400, "PIT", "field_goal_made", 0, home=17, away=17, yardline=24, wp=(.47, .55)),
        play(8, 4, 42, "PIT", "field_goal_made", 0, home=20, away=17, yardline=27, wp=(.55, .93)),
        play(9, 4, 5, "DEN", "incomplete", 0, home=20, away=17, down=4, distance=10, wp=(.93, 1.)),
    ]
    data = dict(game_id="2026_12_DEN_PIT", home="PIT", away="DEN", plays=plays,
                players=[dict(player_id=i, player_name=n, team=t, position=p) for i, n, t, p in (
                    ("nix", "Bo Nix", "DEN", "QB"), ("rud", "Mason Rudolph", "PIT", "QB"),
                    ("sut", "Courtland Sutton", "DEN", "WR"), ("war", "Jaylen Warren", "PIT", "RB"),
                    ("har", "RJ Harvey", "DEN", "RB"), ("met", "DK Metcalf", "PIT", "WR"))],
                panel_players=[dict(team="DEN", player_id="nix", stat="passing_yards"),
                               dict(team="PIT", player_id="rud", stat="passing_yards")])
    add_running_stats(data)
    data["drive_summaries"] = drive_summaries(plays)
    dist = dict(values=[-7, -3, 3, 7], counts=[2000, 2500, 3000, 2500])
    story = dict(home="PIT", away="DEN", official_sims=10000, official=dict(
        summary=dict(win_probability_home=.54, projected_margin=1.2, projected_total=40.1,
                     home_points_median=20, away_points_median=19, consensus_spread=-2.5, consensus_total=41.5),
        lean_distributions=dict(spread=dist, total=dict(values=[34, 38, 44, 48], counts=[2500] * 4))))
    return data, story


def test_thread_tells_the_game_and_every_post_fits():
    data, story = game()
    posts = narrative.write(data, story, market=dict(consensus_spread=-2.5, consensus_total=41.5))
    text = {p["section"]: p["text"] for p in posts}
    assert all(len(p["text"]) <= 280 for p in posts)
    assert [p["attach"] for p in posts[:2]] == ["video", "card"]      # video on the hook, card on the first reply
    assert "Steelers 20, Broncos 17" in text["Hook"] and "by 10" in text["Hook"]
    assert "Nix hit Courtland Sutton for a 14-yard touchdown" in text["First half"]
    assert text["First half"].rstrip().endswith("10-7 at the half.")
    assert "intercepted" in text["The swing"] and "18% to 36%" in text["The swing"]
    assert "0:42 left in the fourth" in text["The finish"] and "44-yard" not in text["Second half"]
    assert "0:42 left" in text["The finish"] and "Final: Steelers 20, Broncos 17." in text["The finish"]
    assert "Rudolph" in text["Box score"] and "Warren 14 car, 62 yds, 1 TD" in text["Box score"]
    assert "PIT +2.5" in text["Model leans"] or "DEN" in text["Model leans"]
    assert "First TD" not in "".join(text.values())


def test_thread_file_marks_what_to_attach():
    data, story = game()
    posts = narrative.write(data, story, market=dict(consensus_spread=-2.5, consensus_total=41.5))
    file = narrative.text_file(posts)
    assert "--- Post 1 of" in file and "(attach the replay video)" in file and "(attach the game card)" in file


def test_scoreless_half_and_tie_do_not_break():
    data, story = game()
    data["plays"] = [p for p in data["plays"] if p["step"] in (1, 9)]
    data["plays"][-1].update(home_score=0, away_score=7)
    add_running_stats(data)
    data["drive_summaries"] = drive_summaries(data["plays"])
    posts = narrative.write(data, story, market={})
    assert all(len(p["text"]) <= 280 for p in posts) and any("Nobody scored after halftime" in p["text"] for p in posts)


def close_game():
    """Week 12 DEN @ PIT as the site told it: the underdog wins on a late touchdown, five scores before it."""
    plays = [
        play(1, 1, 3079, "DEN", "touchdown", 3, away=7, yardline=3, rusher_id="dob", wp=(.45, .36)),
        play(2, 1, 2770, "PIT", "touchdown", 1, home=7, away=7, yardline=1, rusher_id="fre", wp=(.36, .45)),
        play(3, 2, 2367, "DEN", "field_goal_made", 0, home=7, away=10, yardline=11, wp=(.45, .41)),
        play(4, 3, 1660, "PIT", "touchdown", 3, home=14, away=10, yardline=3, receiver_id="was", passer_id="rud",
             wp=(.41, .51)),
        play(5, 3, 1372, "DEN", "field_goal_made", 0, home=14, away=13, yardline=21, wp=(.51, .47)),
        play(6, 4, 288, "DEN", "touchdown", 2, home=14, away=19, yardline=2, receiver_id="adk", passer_id="nix",
             wp=(.47, .22)),
        play(7, 4, 120, "PIT", "touchdown", 1, home=20, away=19, yardline=1, receiver_id="met", passer_id="rud",
             wp=(.22, .84)),
        play(8, 4, 4, "DEN", "incomplete", 0, home=20, away=19, down=4, distance=10, wp=(.97, 1.)),
    ]
    data = dict(game_id="2026_12_DEN_PIT_b", home="PIT", away="DEN", plays=plays,
                players=[dict(player_id=i, player_name=n, team=t, position=p) for i, n, t, p in (
                    ("nix", "Bo Nix", "DEN", "QB"), ("rud", "Mason Rudolph", "PIT", "QB"),
                    ("dob", "J.K. Dobbins", "DEN", "RB"), ("fre", "Pat Freiermuth", "PIT", "TE"),
                    ("was", "Darnell Washington", "PIT", "TE"), ("adk", "Nate Adkins", "DEN", "TE"),
                    ("met", "DK Metcalf", "PIT", "WR"))],
                panel_players=[dict(team="DEN", player_id="nix", stat="passing_yards"),
                               dict(team="PIT", player_id="rud", stat="passing_yards")])
    add_running_stats(data)
    data["drive_summaries"] = drive_summaries(plays)
    _, story = game()
    story["official"]["summary"].update(win_probability_home=.45, home_points_median=20, away_points_median=21)
    return data, story


def long_drives(data):
    """Every score ends a long drive, which makes the sentences too long and puts the half in list form."""
    for drive in data["drive_summaries"]:
        drive.update(plays=11, yards=75)
    return data


def test_underdog_win_is_not_told_as_the_favorite_winning():
    data, story = close_game()
    posts = narrative.write(long_drives(data), story, market=dict(consensus_spread=4.5, consensus_total=37))
    text = {p["section"]: p["text"] for p in posts}
    order = [p["section"] for p in posts]
    assert all(len(p["text"]) <= 280 for p in posts)
    assert "won it" not in "".join(text.values())                     # no half "winner": it read as the result
    assert text["First half"].startswith("First half:\nQ1 6:19: Dobbins 3-yard TD run (7-0 Broncos)")
    assert "Q2 9:27: Broncos 28-yard field goal (10-7 Broncos)" in text["First half"]
    assert text["First half"].endswith("Halftime: 10-7 Broncos.")
    assert text["Second half"].endswith("Denver led 19-14 with 2:00 left.") and "Metcalf" not in text["Second half"]
    assert text["The finish"].startswith("The winner: 2:00 left in the fourth.")
    assert order.index("Second half") + 1 == order.index("The finish") < order.index("The swing")
    assert text["The swing"].startswith("The biggest swing before the winner: Q3, 12:40 to go.")
    assert "41% to 51%" in text["The swing"]
    assert "Denver still wins 55%" in text["The bigger picture"]       # the favorite lost this one game


def test_short_half_in_sentences_sets_up_the_finish():
    data, story = close_game()
    text = {p["section"]: p["text"] for p in narrative.write(data, story, market={})}
    assert "ran it in from 1 yard out" in text["First half"] and text["First half"].endswith("at the half.")
    assert text["Second half"].endswith("for a 19-14 Denver lead. It stayed that way until 2:00 was left.")


def test_a_crowded_half_keeps_its_closing_line():
    data, story = close_game()
    lead = [(14, 13), (17, 13), (17, 16), (20, 16), (20, 19), (20, 22)]
    extra = [play(10 + i, 3, 1600 - 40 * i, "PIT" if i % 2 and i < 5 else "DEN", "field_goal_made", 0,
                  home=h, away=a, yardline=20 + i) for i, (h, a) in enumerate(lead)]
    plays = data["plays"][:4] + extra + [
        play(30, 4, 120, "PIT", "touchdown", 1, home=26, away=22, yardline=1, receiver_id="met", passer_id="rud")]
    data["plays"] = plays
    add_running_stats(data)
    data["drive_summaries"] = drive_summaries(plays)
    second = {p["section"]: p["text"] for p in narrative.write(data, story, market={})}["Second half"]
    assert len(second) <= 280 and second.startswith("Second half, the big scores:")
    assert second.splitlines()[-1] == "Denver led 22-20 with 2:00 left." and "Washington" in second

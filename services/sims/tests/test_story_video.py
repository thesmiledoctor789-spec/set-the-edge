from PIL import Image, ImageDraw
from src.pbp_sim.story_video import field_pos, side_label, panel_text, fit_font, frame

S = dict(away="LV", home="SF", official=dict(players=[]))

def test_orientation_and_labels():
    assert field_pos(dict(team="LV", yardline=60), S) == 40   # LV own 40, moving right
    assert side_label(40, S) == "LV 40"
    assert field_pos(dict(team="SF", yardline=60), S) == 60   # SF own 40, moving left
    assert side_label(60, S) == "SF 40"
    assert side_label(50, S) == "50"

def test_panel_labels_and_median():
    p = dict(team="SF", player_id="1", player_name="Christian McCaffrey", stat="rushing_yards", official_median=74.6)
    assert panel_text(p, 88) == "Christian McCaffrey 88 rush yd · median 75"
    assert panel_text(dict(p, stat="receiving_yards"), 0) .endswith("0 rec yd · median 75")
    assert "pass yd" in panel_text(dict(p, stat="passing_yards"), 201)
    d = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    long = panel_text(dict(p, player_name="Christian McCaffrey-Longername"), 143)
    assert d.textlength(long, font=fit_font(d, long, 480)) <= 480

def test_frame_renders():
    st = dict(S, panel_players=[dict(team="SF", player_id="1", player_name="Mike Evans", stat="receiving_yards", official_median=61)])
    row = dict(quarter=2, clock_before=1500, team="SF", down=2, distance=7, yardline=60, event="complete", yards=12,
               home_score=7, away_score=3, receiver_id="1", rusher_id=None,
               player_stats=[dict(team="SF", player_id="1", stat="receiving_yards", value=43.0)])
    assert frame(st, row, .5, 10, 54).size == (1080, 1080)

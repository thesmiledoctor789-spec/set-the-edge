"""Prop sheet recap: the posted sheet is kept before kickoff and graded like the Record."""
import json
import subprocess
from datetime import datetime, timezone

import pytest

from src import prop_sheet, prop_sheet_recap as recap
from tests.test_prop_sheet import GAME, quote, result

KICKOFF = datetime(2026, 11, 26, 18, tzinfo=timezone.utc)


class Conn:
    def __init__(self):
        self.saved = {}

    def execute(self, sql, values):
        # Stands in for the upsert: a copy saved at Mark posted is only replaced by another one.
        locked = self.saved.get(values[0], {}).get("posted") and "<> 'true'" in sql
        if not locked:
            self.saved[values[0]] = values[1].obj


def sheet():
    quotes = [quote(i, "receiving_yards", "DraftKings", 50.5, over=-110 - 10 * i, under=100 + 10 * i) for i in range(1, 5)]
    parts, newest = prop_sheet.sections(GAME, result(), quotes)
    return parts, newest


def test_a_sheet_drawn_before_kickoff_is_kept_and_one_drawn_after_is_not():
    parts, newest = sheet()
    conn = Conn()
    kept = recap.keep(GAME, parts, newest, 10000, now=datetime(2026, 11, 26, 14, tzinfo=timezone.utc), conn=conn)
    assert conn.saved == {"prop-sheet:2026_12_CHI_DET": kept}
    assert [s["title"] for s in kept["sections"]] == ["Receiving"] and kept["odds_at"] == newest.isoformat()
    row = kept["sections"][0]["rows"][0]
    assert {"player_id", "stat", "side", "line", "price", "book", "edge"} <= set(row) and row["player_id"] == "1"
    late = Conn()
    assert recap.keep(GAME, parts, newest, 10000, now=KICKOFF, conn=late) is None and not late.saved
    assert recap.keep(GAME, [dict(key="passing", title="Passing", rows=[])], newest, 10000,
                      now=datetime(2026, 11, 26, 14, tzinfo=timezone.utc), conn=late) is None


def test_plays_are_graded_at_their_line_and_price():
    parts, newest = sheet()
    kept = recap.keep(GAME, parts, newest, 10000, now=datetime(2026, 11, 25, tzinfo=timezone.utc), conn=Conn())
    final = dict(GAME, home_score=27, away_score=20)
    # Every play is Over 50.5. P1 wins at -120, P2 loses, P3 has no line yet (ESPN rows carry no team), P4 did not play.
    finals = {"1": dict(receiving_yards=80, team="DET"), "2": dict(receiving_yards=12, team="CHI")}
    rows = {r["player_name"]: r for r in recap.graded(kept, finals, final)[0]["rows"]}
    assert (rows["P1"]["result"], rows["P1"]["actual"], rows["P1"]["units"]) == ("W", 80, pytest.approx(100 / 120))
    assert (rows["P2"]["result"], rows["P2"]["units"]) == ("L", -1)
    assert (rows["P3"]["result"], rows["P3"]["actual"], rows["P3"]["units"]) == ("V", None, 0)   # DET's stats are in
    assert rows["P4"]["result"] == "V"
    table = recap.graded(kept, {"1": dict(receiving_yards=80, team=None)}, final)[0]
    assert [r["result"] for r in table["rows"]] == ["W", "", "", ""]                     # nothing official yet: pending
    assert table["record"]["text"] == "1-0" and table["record"]["pending"] == 3
    assert not any(r["result"] for r in recap.graded(kept, finals, GAME)[0]["rows"][2:])  # no final score: no voids


def test_a_sheet_that_was_not_kept_is_rebuilt_from_a_pull_before_kickoff():
    early = [quote(i, "receiving_yards", "DraftKings", 50.5, over=-110 - 10 * i, under=100 + 10 * i, minutes_ago=120)
             for i in range(1, 4)]
    late = [quote(1, "receiving_yards", "DraftKings", 44.5, over=-115, under=-105)]
    after = [dict(quote(2, "receiving_yards", "DraftKings", 20.5), timestamp="2026-11-26T19:00:00+00:00")]
    quotes = early + late + after
    times = recap.pulls(quotes, KICKOFF)
    assert [t.isoformat() for t in times] == ["2026-11-24T20:59:00+00:00", "2026-11-24T18:59:00+00:00"]
    with pytest.raises(ValueError, match="choose which odds pull"):
        recap.rebuilt(GAME, result(), quotes, None)                      # never guesses a pull
    newest = recap.rebuilt(GAME, result(), quotes, "2026-11-24T20:59:00+00:00")
    lines = {r["player_name"]: r["line"] for r in newest["sections"][0]["rows"]}
    assert lines["P1"] == 44.5 and lines["P2"] == 50.5 and newest["odds_at"] == "2026-11-24T20:59:00+00:00"
    first = recap.rebuilt(GAME, result(), quotes, "2026-11-24T18:59:00+00:00")
    assert {r["line"] for r in first["sections"][0]["rows"]} == {50.5} and first["odds_at"] == "2026-11-24T18:59:00+00:00"
    with pytest.raises(ValueError, match="before kickoff"):
        recap.rebuilt(GAME, result(), after, "2026-11-26T19:00:00+00:00")


def test_template_shows_final_units_and_record(tmp_path):
    parts, newest = sheet()
    kept = recap.keep(GAME, parts, newest, 10000, now=datetime(2026, 11, 25, tzinfo=timezone.utc), conn=Conn())
    final = dict(GAME, home_score=27, away_score=20)
    tables = recap.graded(kept, {"1": dict(receiving_yards=80, team=None), "2": dict(receiving_yards=12, team=None)}, final)
    file = tmp_path/"recap.json"
    file.write_text(json.dumps(dict(game=final, sections=tables, record=recap.record(tables[0]["rows"]), odds_at=kept["odds_at"])))
    script = """
      import {readFileSync} from 'node:fs';
      import {renderPropSheetRecap} from './artifacts/sunday-ledger-public/scripts/prop-sheet-template.mjs';
      const html=renderPropSheetRecap(JSON.parse(readFileSync(process.argv[1])));
      for (const text of ['Props recap','Final · CHI 20, DET 27 · Thu, 11/26','<b>1-1</b>','Receiving<small>1-1</small>','>80<','>12<',
          'edge good">+0.83u','edge bad">−1.00u','Pending','2 still pending','<em>O</em> 50.5 <small>Rec yds</small>'])
        if (!html.includes(text)) { console.error('missing: '+text); process.exit(1); }
    """
    subprocess.run(["node", "--input-type=module", "-e", script, str(file)], check=True)


def test_marking_the_kit_posted_saves_the_lines_and_later_sheets_do_not_replace_them(monkeypatch):
    parts, newest = sheet()
    conn, name = Conn(), "prop-sheet:2026_12_CHI_DET"
    early = datetime(2026, 11, 25, tzinfo=timezone.utc)
    recap.keep(GAME, parts, newest, 10000, now=early, conn=conn)                       # a sheet download
    assert conn.saved[name]["posted"] is False
    moved = [dict(p, rows=[dict(r, line=r["line"] + 1) for r in p["rows"]]) for p in parts]
    monkeypatch.setattr(prop_sheet, "current", lambda game_id: (GAME, moved, newest, 10000))
    monkeypatch.setattr(recap, "keep", lambda *a, **k: KEEP(*a, **k, now=early, conn=conn))
    assert recap.freeze("2026_12_CHI_DET")["posted"] is True                            # Mark posted
    assert conn.saved[name]["sections"][0]["rows"][0]["line"] == 51.5
    KEEP(GAME, parts, newest, 10000, now=early, conn=conn)                              # a later download
    assert conn.saved[name]["posted"] is True and conn.saved[name]["sections"][0]["rows"][0]["line"] == 51.5


KEEP = recap.keep

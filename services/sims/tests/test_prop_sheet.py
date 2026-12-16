"""Prop sheet: each line at its best side and book, no player stacked on overlapping lines, top five by edge."""
import json
import subprocess

import pytest

from src import prop_sheet

GAME = dict(game_id="2026_12_CHI_DET", season=2026, week=12, home_team="DET", away_team="CHI",
            kickoff="2026-11-26T18:00:00+00:00")


def quote(pid, stat, book, line, over=-110, under=-110, minutes_ago=0):
    return dict(player_id=pid, stat=stat, book=book, line=line, over_price=over, under_price=under,
                timestamp=f"2026-11-24T{20 - minutes_ago // 60:02d}:{59 - minutes_ago % 60:02d}:00+00:00")


def result():
    # Every player's stat is 60 in 70% of sims and 40 in the rest.
    spread = dict(values=[40, 60], counts=[3000, 7000])
    players = [dict(player_id=i, player_name=f"P{i}", team="DET" if i % 2 else "CHI", position="WR") for i in range(1, 9)]
    stats = ("receiving_yards", "receptions", "rushing_yards", "passing_yards", "anytime_td")
    return dict(players=players, summary=dict(draws=10000),
                lean_distributions=dict(players={str(p["player_id"]): {s: spread for s in stats} for p in players}))


def test_sections_pick_the_best_side_and_book_and_rank_by_edge():
    quotes = [quote(i, "receiving_yards", "DraftKings", 50.5, over=-110 - 10 * i, under=100 + 10 * i) for i in range(1, 8)]
    quotes += [quote(1, "receiving_yards", "FanDuel", 50.5, over=120, under=-150),      # better over price wins
               quote(2, "receiving_yards", "BetMGM", 30.5, minutes_ago=600),             # stale: ignored
               quote(3, "receptions", "DraftKings", 65.5),                               # edge too big to trust: dropped
               quote(5, "receptions", "DraftKings", 50.5, over=100, under=-125),         # model is over here
               quote(1, "rushing_yards", "DraftKings", 50.5), quote(1, "passing_yards", "DraftKings", 50.5),
               quote(1, "anytime_td", "DraftKings", .5),                                 # TDs live on the TD card
               quote(4, "receiving_yards", "Caesars", 50.5, over=-50, under=-110),       # impossible price: dropped
               quote(99, "receiving_yards", "DraftKings", 50.5)]                         # not in the sim
    parts, newest = prop_sheet.sections(GAME, result(), quotes)
    passing, rushing, receiving = parts
    assert [p["title"] for p in parts] == ["Passing", "Rushing", "Receiving"]
    assert len(passing["rows"]) == 1 and len(rushing["rows"]) == 1 and len(receiving["rows"]) == 5
    top, first = receiving["rows"][0], next(r for r in receiving["rows"] if r["player_name"] == "P1")
    # 65.5 is above everything the model draws: a 50-point "edge" carries the warning and is left off.
    assert not any(r["player_name"] == "P3" and r["stat"] == "receptions" for r in receiving["rows"])
    assert max(r["edge"] for r in receiving["rows"]) <= .30 and top["edge"] == receiving["rows"][0]["edge"]
    assert any(r["player_name"] == "P5" and r["stat"] == "receptions" and r["side"] == "over" for r in receiving["rows"])
    assert (first["side"], first["book"], first["price"], first["projection"]) == ("over", "FD", 120, 60)
    assert first["edge"] == pytest.approx(.7 - (100 / 220) / (100 / 220 + 150 / 250))
    assert [r["edge"] for r in receiving["rows"]] == sorted((r["edge"] for r in receiving["rows"]), reverse=True)
    assert all(r["line"] != 30.5 and r["book"] != "CZR" for r in receiving["rows"]) and newest.minute == 59


def test_warned_rows_are_dropped_and_the_five_are_filled_from_the_rest():
    # P1 and P2 are 20-point overs but the sim has P2 barely playing; six more clean overs follow.
    quotes = [quote(i, "receiving_yards", "DraftKings", 50.5) for i in range(1, 9)]
    quotes.append(quote(1, "receptions", "DraftKings", 65.5))                            # 50-point edge
    sim = result()
    for player in sim["players"]:
        player["projected_snap_share"] = .10 if player["player_id"] == 2 else .70
    receiving = prop_sheet.sections(GAME, sim, quotes)[0][2]["rows"]
    assert len(receiving) == 5
    assert "P2" not in {r["player_name"] for r in receiving}
    assert all(r["edge"] <= .30 for r in receiving) and all(r["stat"] == "receiving_yards" for r in receiving)


def test_a_player_is_not_stacked_on_overlapping_lines():
    sim = result()
    spread = sim["lean_distributions"]["players"]["1"]["receiving_yards"]
    for lines in sim["lean_distributions"]["players"].values():
        lines.update({s: spread for s in prop_sheet.STATS})
    price = lambda step: dict(over=-110 - 10 * step, under=100 + 10 * step)   # a bigger step is a smaller edge
    quotes = [quote(1, "passing_yards", "DraftKings", 50.5, **price(0)), quote(1, "pass_rush_yards", "DraftKings", 50.5, **price(3)),
              quote(1, "passing_attempts", "DraftKings", 50.5, **price(1)), quote(1, "completions", "DraftKings", 50.5, **price(2)),
              quote(1, "passing_tds", "DraftKings", 50.5, **price(3)), quote(1, "interceptions", "DraftKings", 50.5, **price(2)),
              quote(2, "pass_rush_yards", "DraftKings", 50.5, **price(4)),                   # only a combined line: it is his yardage
              quote(3, "completions", "DraftKings", 50.5, **price(5)),                       # attempts and completions overlap: the better one
              quote(3, "passing_attempts", "DraftKings", 50.5, **price(6))]
    for player in range(1, 7):
        quotes += [quote(player, "rushing_yards", "DraftKings", 50.5, **price(player)),
                   quote(player, "rush_rec_yards", "DraftKings", 50.5, **price(0 if player == 2 else 7)),
                   quote(player, "rushing_attempts", "DraftKings", 50.5, **price(7)),
                   quote(player, "receiving_yards", "DraftKings", 50.5, **price(player)),
                   quote(player, "receptions", "DraftKings", 50.5, **price(0 if player == 3 else 7))]
    passing, rushing, receiving = prop_sheet.sections(GAME, sim, quotes)[0]
    assert [(r["player_name"], r["stat"]) for r in passing["rows"]] == [
        ("P1", "passing_yards"), ("P1", "passing_attempts"), ("P1", "interceptions"),   # a QB can show three times
        ("P2", "pass_rush_yards"), ("P3", "completions")]
    for table, swapped in ((rushing, ("P2", "rush_rec_yards")), (receiving, ("P3", "receptions"))):
        names = [r["player_name"] for r in table["rows"]]
        assert len(names) == 5 == len(set(names))                 # five different players
        assert (table["rows"][0]["player_name"], table["rows"][0]["stat"]) == swapped   # his best line, whichever stat
    assert [r["stat"] for r in rushing["rows"][1:]] == ["rushing_yards"] * 4


def test_no_quotes_means_no_rows():
    parts, newest = prop_sheet.sections(GAME, result(), [quote(1, "anytime_td", "DraftKings", .5)])
    assert newest is None and not any(p["rows"] for p in parts)


def test_template_shows_pick_projection_price_and_edge(tmp_path):
    parts, newest = prop_sheet.sections(GAME, result(), [quote(1, "receiving_yards", "FanDuel", 50.5, over=120, under=-150)])
    file = tmp_path/"sheet.json"
    file.write_text(json.dumps(dict(game=GAME, sections=[p for p in parts if p["rows"]], simulations=10000,
                                    odds_at=newest.isoformat())))
    script = """
      import {readFileSync} from 'node:fs';
      import {renderPropSheet} from './artifacts/sunday-ledger-public/scripts/prop-sheet-template.mjs';
      const html=renderPropSheet(JSON.parse(readFileSync(process.argv[1])));
      for (const text of ['Player props','CHI at DET','Thu, 11/26','Receiving','<b>P1</b>','<em>O</em> 50.5 <small>Rec yds</small>',
          '>60.0<','+120<i>FD</i>','+26.9','10,000 sims'])
        if (!html.includes(text)) { console.error('missing: '+text); process.exit(1); }
      if (html.includes('Passing') || html.includes('class="ribbon"')) { console.error('unexpected section or theme'); process.exit(1); }
    """
    subprocess.run(["node", "--input-type=module", "-e", script, str(file)], check=True)


def test_a_card_with_fewer_plays_is_shorter():
    script = """
      import {renderPropSheet} from './artifacts/sunday-ledger-public/scripts/prop-sheet-template.mjs';
      const row={player_name:'P',team:'DET',stat:'receiving_yards',side:'over',line:50.5,projection:60,price:-110,book:'DK',edge:.1};
      const tall=(counts)=>+renderPropSheet({game:{away_team:'CHI',home_team:'DET'},sections:counts.map((n,i)=>({key:'k'+i,title:'T'+i,rows:Array(n).fill(row)}))}).match(/html,body\\{width:1080px;height:(\\d+)px/)[1];
      const full=tall([5,5,5]), some=tall([4,5,2]), one=tall([1]);
      if (full!==1350 || !(one<some && some<full) || one<500) { console.error([full,some,one].join(' ')); process.exit(1); }
    """
    subprocess.run(["node", "--input-type=module", "-e", script], check=True)


def test_a_pick_against_the_model_median_is_left_off():
    # Roush, CHI @ DET: no catch in 48% of sims, so the median is 1, yet Under 0.5 at +172 still "has an edge".
    data = result()
    data["lean_distributions"]["players"]["2"]["receptions"] = dict(values=[0, 1, 2], counts=[4800, 3200, 2000])
    quotes = [quote(2, "receptions", "FanDuel", .5, over=-230, under=172),
              quote(4, "receptions", "DraftKings", 50.5, over=100, under=-125)]
    receiving = prop_sheet.sections(GAME, data, quotes)[0][2]["rows"]
    assert [(r["player_name"], r["side"]) for r in receiving] == [("P4", "over")]

"""Special looks are picked from the kickoff alone, so they cannot reach another game or week."""
import json
import subprocess

import pytest

from src import game_theme


@pytest.mark.parametrize("kickoff,expected", [
    ("2026-11-26T01:00:00+00:00", "thanksgiving_eve"),   # Wed 8:00 PM ET, GB at LA
    ("2026-11-26T18:00:00+00:00", "thanksgiving"),       # Thu 1:00 PM ET, CHI at DET
    ("2026-11-26T21:30:00+00:00", "thanksgiving"),       # Thu 4:30 PM ET, PHI at DAL
    ("2026-11-27T01:20:00+00:00", "thanksgiving"),       # Thu 8:20 PM ET, KC at BUF: the holiday wins over TNF
    ("2026-11-27T20:00:00+00:00", "black_friday"),       # Fri 3:00 PM ET, DEN at PIT
    ("2026-11-29T18:00:00+00:00", None),                 # Sunday early window
    ("2026-11-29T21:25:00+00:00", None),                 # Sunday late window
    ("2026-11-30T01:20:00+00:00", "snf"),
    ("2026-12-01T01:15:00+00:00", "mnf"),
    ("2026-12-04T01:15:00Z", "tnf"),
    ("2026-11-20T01:15:00+00:00", "tnf"),                # the Thursday before is an ordinary TNF
    ("2026-11-19T01:00:00+00:00", None),                 # the Wednesday before is nothing
    ("2026-12-04T20:00:00+00:00", None),                 # the Friday after is nothing
    ("2026-12-19T21:30:00+00:00", None),                 # a Saturday game
    ("2026-12-25T18:00:00+00:00", None),                 # Christmas has no look of its own
    ("2026-10-04T13:30:00+00:00", None),                 # a Sunday-morning game abroad
    ("2027-11-25T17:30:00+00:00", "thanksgiving"),       # next year's holiday falls on a different date
    ("2027-11-26T18:00:00+00:00", "black_friday"),       # and the 26th is no longer Thanksgiving
    (None, None), ("", None), ("not a time", None)])
def test_theme_follows_the_kickoff(kickoff, expected):
    assert game_theme.key(kickoff) == expected
    theme = game_theme.theme(kickoff)
    assert (theme or {}).get("key") == expected


def test_every_theme_is_complete_and_self_contained():
    for name in ("thanksgiving_eve", "thanksgiving", "black_friday", "tnf", "snf", "mnf"):
        theme = game_theme._built(name)
        assert theme["label"] and theme["treatment"] in ("dusk", "harvest", "receipt", "lights")
        assert {"forest", "forest2", "cream", "cream2", "orange", "ink", "mute"} <= set(theme["video"])
        images = [theme["art"]["hero"], theme["art"]["marker"], *theme["art"].get("side", [])]
        assert all(i.startswith("data:image/svg+xml;base64,") for i in images)
        assert "__" not in json.dumps(theme)  # no unfilled colour tokens


def test_cards_draw_the_look_only_when_given_one(tmp_path):
    game = dict(game_id="2026_12_CHI_DET", home_team="DET", away_team="CHI", kickoff="2026-11-26T18:00:00+00:00",
                status=dict(state="Scheduled"), summary={}, official=dict(picks=dict(
                    total=dict(pick="Over 47.5", tag="lean", model=49, market=47.5, value=1.5))))
    row = dict(player_name="P1", team="DET", model=.4, price=200, book="DK", edge=.07)
    file = tmp_path/"data.json"
    file.write_text(json.dumps(dict(game=game, theme=game_theme.theme(game["kickoff"]),
                                    sections=[dict(key="anytime_td", title="Anytime TD", rows=[row, row])])))
    script = """
      import {readFileSync} from 'node:fs';
      import {renderGameCard} from './artifacts/sunday-ledger-public/scripts/game-card-template.mjs';
      import {renderTdCard} from './artifacts/sunday-ledger-public/scripts/td-card-template.mjs';
      const data=JSON.parse(readFileSync(process.argv[1]));
      const count=(html,text)=>html.split(text).length-1;
      for (const render of [renderGameCard, renderTdCard]) {
        const themed=render(data), plain=render({...data, theme:null});
        if (count(themed,'class="ribbon"')!==1 || !themed.includes('Thanksgiving Day') || !themed.includes('t-harvest')) { console.error('theme missing'); process.exit(1); }
        if (plain.includes('class="ribbon"') || plain.includes('Thanksgiving') || plain.includes('class="mk"')) { console.error('theme leaked'); process.exit(1); }
        if (!plain.includes('--page:#f3f5ed') || !plain.includes('--head:#1e3a2f')) { console.error('standard colours changed'); process.exit(1); }
      }
      // The top row of a table, and only the top row, carries the marker.
      if (count(renderTdCard(data),'class="mk"')!==1) { console.error('marker count'); process.exit(1); }
    """
    subprocess.run(["node", "--input-type=module", "-e", script, str(file)], check=True)

"""Game card graphic: public payload only, mirrors the site's wording."""
import json
import subprocess
import pytest
from contextlib import nullcontext
from src import game_card


def public(picks=True):
    official = dict(eligible=True, picks=dict(
        spread=dict(pick="NE +3", price=-118, tag="strong", model_label="NE -2.6", market_label="DET -2.5",
                    value=5.1, result="pending", line_note="Published NE +3 · now NE +2.5. Graded at +3."),
        total=dict(pick="Under 49.5", price=-102, tag="lean", model=47.8, market=49.5, value=1.7, result="pending"),
        winner=dict(pick="NE", price=135, tag="strong", model=.59, market=.43, result="pending"))) if picks else {}
    return dict(game_id="2026_10_NE_DET", season=2026, week=10, home_team="DET", away_team="NE",
                kickoff="2026-11-15T14:30:00+00:00", status=dict(state="Scheduled"),
                summary=dict(away_projected_score=25.2, home_projected_score=22.6), official=official,
                players=[dict(player_name="PRIVATE ROW")], conditions=dict(unit_indices="PRIVATE"))


def patch(monkeypatch, payload):
    class Conn:
        def execute(self, *a):
            return self
        def fetchone(self):
            return dict(payload=payload) if payload else None
    monkeypatch.setattr(game_card.store, "connect", lambda: nullcontext(Conn()))


def test_card_data_is_the_public_card_only(monkeypatch):
    patch(monkeypatch, public())
    data = game_card.payload("2026_10_NE_DET")
    assert set(data["logos"]) == {"NE", "DET"} and "PRIVATE" not in json.dumps(data["game"])


@pytest.mark.parametrize("payload", [None, public(picks=False)])
def test_no_card_without_published_picks(monkeypatch, payload):
    patch(monkeypatch, payload)
    with pytest.raises(ValueError, match="no (published|model) picks"):
        game_card.payload("2026_10_NE_DET")


def test_template_matches_site_wording(monkeypatch, tmp_path):
    patch(monkeypatch, public())
    file = tmp_path/"card.json"
    file.write_text(json.dumps(game_card.payload("2026_10_NE_DET")))
    script = """
      import {readFileSync} from 'node:fs';
      import {renderGameCard} from './artifacts/sunday-ledger-public/scripts/game-card-template.mjs';
      const html=renderGameCard(JSON.parse(readFileSync(process.argv[1])));
      for (const text of ['Sun, 11/15, 8:30 AM CT','Proj 25.2','Proj 22.6','NE +3 (-118)',
          'Model NE -2.6 · Market DET -2.5 · 5.1 pts of value','Published NE +3 · now NE +2.5. Graded at +3.',
          'Under 49.5 (-102)','Model 47.8 · Market 49.5 · 1.7 pts of value','NE (+135)',
          'Model 59% · Market 43% (de-vigged)','Scheduled'])
        if (!html.includes(text)) { console.error('missing: '+text); process.exit(1); }
    """
    subprocess.run(["node", "--input-type=module", "-e", script, str(file)], check=True)

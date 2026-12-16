import copy
import json
import subprocess
from pathlib import Path
import pytest
from src import recap, official_record as record


def game(week=9, eligible=True, result="W", day="2026-11-08T18:00:00Z"):
    picks = {k:dict(pick="H",result=result,tag="strong",market=.6) for k in ("winner","spread","total")}
    return dict(game_id=f"2026_{week}_A_H",season=2026,week=week,home_team="H",away_team="A",
        kickoff=day,status=dict(home_score=21,away_score=10),
        official=dict(eligible=eligible,picks=picks),official_prop_record=[])


def test_public_source_excludes_week8_private_and_retro():
    games = [game(8), game(), game(10, False), dict(game(7), tier="Retro")]
    payload = recap.data(None,2026,9,"week",publications=games)
    assert payload["season_totals"]["ats"]["w"] == 1
    assert [r["game_id"] for r in payload["games"]] == [game()["game_id"]]
    assert payload["season_totals"] == record.totals(games, [])
    assert record.rows(games) == payload["games"]


def test_scope_and_pending():
    games = [game(),dict(game(),game_id="monday",kickoff="2026-11-10T01:15:00Z"),
             dict(game(result="pending"),game_id="pending")]
    payload = recap.data(None,2026,9,"sunday",publications=games)
    assert len(payload["games"]) == 2
    assert payload["totals"]["ats"]["pending"] == 1
    assert payload["pending"] == 1


@pytest.mark.parametrize("tag,stake",[("strong",2),("lean",1),("close",.5)])
def test_winner_stakes_estimate_and_returns(tag,stake):
    p = record.accounting(dict(result="W",tag=tag,market=.6),"winner")
    assert p["accounting_price"] == pytest.approx(-150)
    assert p["units"] == pytest.approx(stake*2/3)
    assert p["risk"] == stake
    assert record.accounting(dict(result="L",tag=tag,price=120),"winner")["units"] == -stake
    assert record.accounting(dict(result="P",tag=tag,price=120),"winner")["units"] == 0


def test_spread_assumption_and_retained_price():
    assert record.accounting(dict(result="W"),"spread")["units"] == pytest.approx(100/110)
    p = record.accounting(dict(result="W",price=125),"spread")
    assert p["units"] == 1.25 and p["price_assumption"] is None
    assert record.accounting(dict(result="pending"),"spread")["risk"] is None
    assert record.accounting(dict(result="W"),"winner")["units"] is None


def test_totals_gate_rejects_mismatch():
    payload = recap.data(None,2026,9,"week",publications=[game()])
    current = copy.deepcopy(payload)
    current["season_totals"]["ats"]["w"] += 1
    with pytest.raises(ValueError,match="public Record"):
        recap.validate_public_record(payload,current)
    current = dict(payload,as_of="different")
    recap.validate_public_record(payload,current)


def test_latest_only_preserves_scope_history():
    a = dict(id="a",season=2026,week=9,scope="week",generated_at="1")
    b = dict(a,id="b",generated_at="2")
    c = dict(a,id="c",scope="sunday")
    latest = recap.latest_sets([a,b,c])
    assert len(latest) == 2
    assert latest[0]["id"] == "b"
    assert latest[0]["history"] == [a]


def test_fresh_worker_is_started_each_generation(monkeypatch):
    calls=[]
    def run(args,**kwargs):
        calls.append(args)
        return subprocess.CompletedProcess(args,0,stdout='{"id":"new"}')
    monkeypatch.setattr(subprocess,"run",run)
    assert recap.generate(None,2026,9,"week")["id"] == "new"
    assert calls[0][-4:] == ["src.recap_worker","2026","9","week"]


def prop(role, result="W"):
    return dict(player_name="A Player", team="H", opponent="A", stat="rushing_yards", side="over", line=50.5,
                price=-110, role=role, result=result, units=.909 if result == "W" else -1, risk=1,
                kickoff="2026-11-08T18:00:00Z")


def test_prop_rows_and_role_segments_feed_the_cards():
    g = dict(game(), official_prop_record=[prop("Starter"), prop("Backup", "L"),
                                           dict(prop("Starter"), stat="anytime_td")])
    payload = recap.data(None, 2026, 9, "week", publications=[g])
    # TD lottos are not part of the two prop cards.
    assert sorted(p["role"] for p in payload["prop_rows"]) == ["Backup", "Starter"]
    segments = {s["label"]: s for s in payload["season_segments"]}
    assert (segments["Starters"]["w"], segments["Backups"]["l"]) == (2, 1)


def td(result="W", price=300):
    return dict(player_name="T Scorer", team="H", opponent="A", stat="anytime_td", price=price, book="FanDuel",
                probability=.3, result=result, units=price/100 if result == "W" else -1, risk=1,
                kickoff="2026-11-08T18:00:00Z")


def test_report_card_ledger_puts_player_props_first_drops_backups_and_totals_everything():
    g = dict(game(), official_prop_record=[prop("Starter"), prop("Backup", "L"), dict(prop("Starter"), stat="anytime_td")],
             official_td_record=[td("W"), td("L")])
    payload = recap.data(None, 2026, 9, "week", publications=[g])
    rows = {r["key"]: r for r in payload["season_ledger"]["rows"]}
    assert [r["key"] for r in payload["season_ledger"]["rows"]] == ["props", "tds", "ats", "winners", "ou"]
    assert (rows["props"]["w"], rows["props"]["l"]) == (1, 0)          # the backup loss is not graded
    assert (rows["tds"]["w"], rows["tds"]["l"]) == (1, 1) and rows["tds"]["units"] == pytest.approx(2)
    total = payload["season_ledger"]["total"]
    # 1 prop + 2 TDs + spread/total at 1u + winner at 2u (strong): risked 7
    assert (total["w"], total["l"]) == (5, 1)
    won = .909 + 2 + 2*(100/110) + 2*(2/3)
    assert total["units"] == pytest.approx(won) and total["roi"] == pytest.approx(won/7)
    assert len(payload["td_rows"]) == 2 and recap.cards(payload) == 6   # games, props, TDs, backups, week, season
    assert recap.cards(dict(payload, td_rows=[], prop_rows=[])) == 4


def test_single_page_cards_without_tier_chips_and_no_empty_backup_card(tmp_path):
    payload = recap.data(None,2026,9,"week",publications=[dict(game(),game_id=str(i)) for i in range(16)])
    file = tmp_path/"data.json"
    file.write_text(json.dumps(payload))
    script = """
      import {readFileSync} from 'node:fs';
      import {renderRecap,recapPages,recapKinds,RECAP_KINDS} from './artifacts/sunday-ledger-public/scripts/recap-template.mjs';
      const p=JSON.parse(readFileSync(process.argv[1]));
      if (RECAP_KINDS.join()!=='games,starters,tds,backups,week,season') process.exit(2);
      // No backup card for a week without backup props, no TD card for a week without TD plays.
      if (recapKinds(p).join()!=='games,starters,week,season') process.exit(4);
      if (recapKinds({...p,prop_rows:[{role:'Backup'}],td_rows:[{}]}).join()!==RECAP_KINDS.join()) process.exit(5);
      if (renderRecap(p,'week').includes('Backup props') || renderRecap(p,'season').includes('Backup props')) process.exit(6);
      if (!renderRecap(p,'starters').includes('Player props') || renderRecap(p,'starters').includes('Starter props')) process.exit(7);
      if (!renderRecap(p,'season').includes('>Total<')) process.exit(8);
      for (const kind of RECAP_KINDS) {
        const html=renderRecap(p,kind);
        if (recapPages(p,kind)!==1 || html.includes('Locked') || html.includes('Unlocked')
            || html.includes('entry prices not retained')) process.exit(1);
      }
      if ((renderRecap(p,'games').match(/class="gr"/g)||[]).length!==16) process.exit(3);
    """
    subprocess.run(["node","--input-type=module","-e",script,str(file)],check=True)


def test_generation_reuses_identical_and_replaces_changed_set(monkeypatch):
    from contextlib import nullcontext
    from PIL import Image
    from src import workflow_assets
    saved, locks = [], []
    payload = recap.data(None,2026,9,"week",publications=[game()])
    class Connection:
        def execute(self, sql, params=None):
            if "advisory" in sql:
                locks.append(sql)
            if "INSERT" in sql:
                saved.append(params[1].obj)
    monkeypatch.setattr(recap.store,"connect",lambda: nullcontext(Connection()))
    monkeypatch.setattr(recap,"listed",lambda: recap.latest_sets(saved))
    monkeypatch.setattr(recap,"data",lambda *a,**k: copy.deepcopy(payload))
    def render(p,d):
        files=[Path(d)/f"{i}-{k}.png" for i,k in enumerate(("games","starters","week","season"),1)]
        for f in files:
            Image.new("RGB",(1080,1350)).save(f)
        return files
    monkeypatch.setattr(recap,"render",render)
    monkeypatch.setattr(workflow_assets,"put_file",lambda f,**k: dict(name=f.name))
    first=recap.generate_current(2026,9,"week")
    assert first["ready"] and locks
    assert recap.generate_current(2026,9,"week")["id"] == first["id"]
    assert len(saved) == 1
    payload["totals"]["ats"]["w"] = 2
    second=recap.generate_current(2026,9,"week")
    assert len(saved) == 2 and second["replaces"] == first["id"]
    assert recap.latest_sets(saved)[0]["history"][0]["id"] == first["id"]


def test_changed_totals_cannot_be_saved_ready(monkeypatch):
    from contextlib import nullcontext
    from PIL import Image
    from src import workflow_assets
    payload = recap.data(None,2026,9,"week",publications=[game()])
    calls=[]
    class Connection:
        def execute(self, sql, params=None):
            assert "INSERT" not in sql
    def current(*args,**kwargs):
        p=copy.deepcopy(payload)
        if calls:
            p["totals"]["ats"]["w"] += 1
        calls.append(True)
        return p
    monkeypatch.setattr(recap.store,"connect",lambda: nullcontext(Connection()))
    monkeypatch.setattr(recap,"listed",lambda: [])
    monkeypatch.setattr(recap,"data",current)
    def render(p,d):
        files=[Path(d)/f"{i}-{k}.png" for i,k in enumerate(("games","starters","week","season"),1)]
        for f in files:
            Image.new("RGB",(1080,1350)).save(f)
        return files
    monkeypatch.setattr(recap,"render",render)
    monkeypatch.setattr(workflow_assets,"put_file",lambda f,**k: dict(name=f.name))
    with pytest.raises(ValueError,match="public Record"):
        recap.generate_current(2026,9,"week")

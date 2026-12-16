import copy
from datetime import datetime, timezone
from types import SimpleNamespace
import pandas as pd
import pytest
from src.market_quality import quote_check, qualifying
from src.simlab_leans import build
from src.publication_policy import selections

AT = "2026-11-11T18:00:00+00:00"


def quote(line=-2.5, **changes):
    return dict(game_id="2026_10_WAS_NYG", market="spreads", side="home",
        number=line, price=-110, book="real-book", pulled_at=AT,
        source_updated_at="2026-11-11T17:55:00+00:00", **changes)


@pytest.mark.parametrize("line,ok", [(-3,True),(-2,True),(-1,False),(-3.1,False)])
def test_spread_distance(line,ok):
    assert quote_check(quote(line), -2.5, AT)[0] is ok


def test_source_age_not_pull_time(monkeypatch):
    monkeypatch.setenv("MARKET_BEST_MAX_AGE_MINUTES","10")
    q = quote()
    q["source_updated_at"] = "2026-11-11T17:49:00Z"
    assert quote_check(q,-2.5,AT)[1] == "stale"
    q["source_updated_at"] = None
    assert quote_check(q,-2.5,AT)[1] == "missing source timestamp"
    q["source_updated_at"] = "2026-11-11T18:01:00Z"
    assert quote_check(q,-2.5,AT)[1] == "future source timestamp"


def test_total_distance_and_exclusion_log(caplog):
    q = quote(47)
    q.update(market="totals", side="over")
    assert quote_check(q,46,AT)[0]
    q["number"] = 47.1
    with caplog.at_level("DEBUG"):
        assert qualifying([q],46,AT) == []
    assert "reason=outlier" in caplog.text


def test_outlier_never_becomes_nyg_minus_one_and_fallback_has_no_book():
    game = SimpleNamespace(home_team="NYG",away_team="WAS")
    rows = []
    for book, line in (("a",-2.5),("b",-2.5),("outlier",-1)):
        rows.append(dict(quote(line),book=book))
        rows.append(dict(quote(-line),book=book,side="away"))
    result = dict(simmed_at=AT,summary=dict(projected_margin=4,projected_total=45))
    before = copy.deepcopy(rows)
    lean = build(game,result,rows,timestamp=AT)[0]
    assert lean["pick"] == "NYG -2.5" and lean["book"] in ("a","b")
    assert rows == before
    for row in rows:
        row["source_updated_at"] = "2026-11-11T16:00:00Z"
    lean = build(game,result,rows,timestamp=AT)[0]
    assert lean["pick"] == "NYG -2.5"
    assert lean["book"] is None and lean["price"] is None


def test_public_entry_uses_qualified_best_else_consensus_without_mutation():
    p = dict(home_team="NYG",away_team="WAS",published_at=AT,
        summary=dict(projected_margin=4,projected_total=44,win_probability_home=.6),
        published_line=dict(spread=2.5,total=45,best_available=dict(home=dict(
            line=-2,price=-110,book="book",source_updated_at="2026-11-11T17:55:00Z",
            consensus_line=-2.5,quoted_at=AT))))
    old = copy.deepcopy(p)
    entry = selections(p)["spread"]
    assert entry["line"] == -2 and entry["book"] == "book"
    assert p == old
    p["published_line"]["best_available"]["home"]["line"] = -1
    assert selections(p)["spread"]["line"] == -2.5
    p["published_line"]["best_available"]["home"]["line"] = -2
    p["published_line"]["best_available"]["home"]["source_updated_at"] = "2026-11-11T16:00:00Z"
    assert "book" not in selections(p)["spread"]


def test_wide_preserves_market_source_timestamps():
    from src.simlab_market_data import wide
    q = dict(quote(),pull_id="pull",event_id="e")
    result = wide([q]).iloc[0]
    assert result["spread_updated"] == q["source_updated_at"]


def test_publication_runtime_retains_real_best_evidence_and_blocks_outlier():
    from unittest.mock import Mock
    from src.publication_runtime import retain_probability
    now = datetime.now(timezone.utc)
    rows = []
    for book, line in (("consensus",-2.5),("better",-2),("outlier",-1)):
        rows.append(dict(quote(line),book=book,pulled_at=now,pull_id="p",
                         source_updated_at=now))
    connection = Mock()
    connection.execute.return_value.fetchall.return_value = rows
    payload = dict(game_id="2026_10_WAS_NYG",home_team="NYG",away_team="WAS",
        kickoff=(now+pd.Timedelta(hours=4)).isoformat(),published_at=now.isoformat(),
        margin_sigma=12,summary=dict(projected_margin=4,projected_total=44,win_probability_home=.6),
        published_line=dict(spread=2.5,total=45,timestamp=now.isoformat()))
    retained = retain_probability(payload,connection)
    assert retained["published_line"]["spread"] == 2.5
    entry = selections(retained)["spread"]
    assert entry["line"] == -2 and entry["book"] == "better"
    assert entry["consensus_line"] == -2.5
    assert entry["quote_age_minutes"] >= 0

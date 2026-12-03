"""Accounting from the same retained public payloads used by the public Record."""
from src import simlab_store as store
from src.props_report import summarize


def accounting(pick, market):
    result = pick.get("result")
    price = pick.get("price")
    assumption = None
    stake = {"strong": 2., "lean": 1., "close": .5}.get(pick.get("tag"), .5) if market == "winner" else 1.
    if not price:
        if market == "winner":
            probability = pick.get("market")
            if probability is not None and 0 < probability < 1:
                price = -100 * probability / (1-probability) if probability >= .5 else 100 * (1-probability) / probability
                assumption = "Estimated moneyline from entry market probability"
        else:
            price, assumption = -110, "Assumed -110"
    settled = result in ("W", "L", "P")
    units = (stake * (price / 100 if price > 0 else 100 / -price) if result == "W"
             else -stake if result == "L" else 0.) if settled and price else None
    return dict(result=result if settled else "", units=units,
                risk=stake if settled and price else None, stake=stake,
                accounting_price=price, price_assumption=assumption)


def eligible(game):
    return (game.get("official", {}).get("eligible") is True and game.get("tier") != "Retro"
            and not (int(game.get("season", 0)) == 2026 and int(game.get("week", 0)) == 8))


def published(conn=None):
    if conn is None:
        with store.connect() as connection:
            return published(connection)
    return [r["payload"] for r in conn.execute(
        # Match the public reader's ordered, bounded projection exactly.
        "SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions ORDER BY game_id,id DESC LIMIT 1200")
        if r["payload"].get("tier") != "Retro"]


def rows(games):
    output = []
    for g in games:
        if not eligible(g):
            continue
        p = g["official"]["picks"]
        status = g.get("status", {})
        output.append(dict(game_id=g["game_id"], season=g["season"], week=g["week"],
            kickoff=g.get("kickoff"), home_team=g["home_team"], away_team=g["away_team"],
            home_score=status.get("home_score"), away_score=status.get("away_score"),
            tier="Published", winner_result=p.get("winner", {}).get("result", ""),
            ats_result=p.get("spread", {}).get("result", ""), ou_result=p.get("total", {}).get("result", ""),
            picks=p))
    return output


def totals(games, props):
    result = dict(props=summarize(props), td=summarize([p for p in props if p.get("stat") in
        ("anytime_td", "first_td", "last_td", "two_plus_td")]))
    for name, market in (("winners", "winner"), ("ats", "spread"), ("ou", "total")):
        result[name] = summarize([accounting(g["official"]["picks"][market], market)
            for g in games if eligible(g) and market in g["official"]["picks"]])
    return result

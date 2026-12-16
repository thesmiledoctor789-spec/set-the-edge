"""Every priced line for every player in a game, for the public player pages.

A publication's `props` list holds only plays with an edge of five points or
more. A player page answers a different question: "what does the model have for
this player's lines?", good edge or not. So this lists every market a book has
priced for each player, once, at the line most books use:

    yardage, receptions, attempts ...: the line, how often the sim goes over and
        under it, the best price on each side, and each side's edge against the
        no-vig market (the same maths as the props list, `props_report.rank`);
    Anytime TD and 2+ TDs: how often it happens in the sim, the best price, and
        the edge against what that price implies (vig left in, as on the TD card).

Display only: nothing here is a pick, and nothing here is graded.
"""
from collections import Counter

from src.simlab_leans import implied, number, probability

TD_STATS = ("anytime_td", "two_plus_td")


def _safe_implied(price):
    try:
        return implied(price)
    except (ValueError, TypeError):
        return None


def _better(a, b):
    """True when American price a pays more than b."""
    pay = lambda p: p / 100 if p > 0 else 100 / -p
    return b is None or pay(a) > pay(b)


def build(game, result, quotes):
    from src.official_props import MIN_SNAP_SHARE
    people = {str(p["player_id"]): p for p in result.get("players", [])}
    distributions = (result.get("lean_distributions") or {}).get("players", {})
    td = {(str(r["player_id"]), r["category"]): r["probability"]
          for r in (result.get("td_scorers") or {}).get("probabilities", [])}
    latest = {}
    for quote in sorted(quotes, key=lambda q: str(q.get("timestamp", ""))):
        latest[(str(quote.get("player_id")), quote.get("stat"), quote.get("book"))] = quote
    grouped = {}
    for (pid, stat, _), quote in latest.items():
        grouped.setdefault((pid, stat), []).append(quote)
    rows = []
    for (pid, stat), offers in grouped.items():
        person = people.get(pid)
        if not person or person.get("is_out") or stat == "first_td":
            continue
        team = person.get("team")
        snap = number(person.get("projected_snap_share"))
        base = dict(game_id=str(game["game_id"]), season=int(game["season"]), week=int(game["week"]),
                    player_id=pid, player_name=person.get("player_name"), team=team, position=person.get("position"),
                    opponent=game["away_team"] if team == game["home_team"] else game["home_team"], stat=stat,
                    # A book still listing a player the model has barely playing is a stale line, not an edge.
                    check=bool(snap is not None and snap < MIN_SNAP_SHARE))
        if stat in TD_STATS:
            chance = td.get((pid, stat))
            best = None
            for offer in offers:
                price = number(offer.get("over_price"))
                if price is not None and _safe_implied(price) is not None and (best is None or _better(price, best[0])):
                    best = (price, offer.get("book"))
            if chance is None or best is None:
                continue
            rows.append(dict(base, line=None, probability=float(chance), price=best[0], book=best[1],
                             edge=float(chance) - _safe_implied(best[0])))
            continue
        dist = distributions.get(pid, {}).get(stat)
        usable = [o for o in offers if number(o.get("line")) is not None
                  and _safe_implied(o.get("over_price")) is not None and _safe_implied(o.get("under_price")) is not None]
        if not dist or not usable:
            continue
        # The line most books hang; a tie goes to the newest quote.
        counts = Counter(float(o["line"]) for o in usable)
        top = max(counts.values())
        line = next(float(o["line"]) for o in sorted(usable, key=lambda o: str(o.get("timestamp", "")), reverse=True)
                    if counts[float(o["line"])] == top)
        at_line = [o for o in usable if float(o["line"]) == line]
        over, under = probability(dist, line, "Over"), probability(dist, line, "Under")
        if over is None or under is None:
            continue
        push = 1 - over - under
        fair = sum(implied(o["over_price"]) / (implied(o["over_price"]) + implied(o["under_price"])) for o in at_line) / len(at_line)
        best_over = best_under = None
        for offer in at_line:
            for side, key in (("over", "over_price"), ("under", "under_price")):
                price, current = float(offer[key]), best_over if side == "over" else best_under
                if current is None or _better(price, current[0]):
                    if side == "over":
                        best_over = (price, offer.get("book"))
                    else:
                        best_under = (price, offer.get("book"))
        scale = 1 - push if push < 1 else 1
        rows.append(dict(base, line=line, median=number(person.get(stat + "_median")),
                         over_probability=over, under_probability=under,
                         over_price=best_over[0], over_book=best_over[1],
                         under_price=best_under[0], under_book=best_under[1],
                         over_edge=over / scale - fair, under_edge=under / scale - (1 - fair), books=len(at_line)))
    return sorted(rows, key=lambda r: (str(r["team"]), str(r["player_name"]), str(r["stat"])))

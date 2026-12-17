"""Public-copy draft from official probabilities and privately audited facts."""
import math
import textwrap
from src.pbp_sim.story_selection import LABEL
from src.simlab_leans import probability, implied, strength

FINE_PRINT = ("One game isn't a prediction. The percentages are the signal. "
              "Probabilities come from 10,000 full-game simulations; the featured game "
              "is one representative play-by-play simulation.")


def pct(value):
    return "unavailable" if value is None else f"{value:.0%}"


def finite(value):
    try: return float(value) if math.isfinite(float(value)) else None
    except (TypeError,ValueError): return None


def public_fact(fact, players):
    """Private coverage/audit facts never become post-ready copy."""
    source = str(fact.get("source", "")).lower()
    if fact.get("private") or "owner" in source:
        return False
    if source not in {"nflverse", "pfr", "pro-football-reference", "pro football reference"}:
        return False
    pid = fact.get("player_id")
    if pid is not None:
        matches = [p for p in players if str(p["player_id"]) == str(pid)]
        if len(matches) != 1:
            return False
        player = matches[0]
        if player.get("is_out") or (player["position"] == "QB" and not player.get("is_starting_qb")):
            return False
    elif not fact.get("subject") or fact["subject"] not in {fact.get("team"), "League", "NFL"}:
        return False
    return True


def market_lines(story,market):
    s=story["official"]["summary"]; market=market or story.get("market",{})
    spread=finite(market.get("consensus_spread",s.get("consensus_spread")))
    total=finite(market.get("consensus_total",s.get("consensus_total")))
    distributions=story["official"]["lean_distributions"]
    cover=probability(distributions["spread"],spread,"Over") if spread is not None else None
    over=probability(distributions["total"],total,"Over") if total is not None else None
    # Use the board convention: half credit for pushes.
    def half_push(dist,line,p):
        if p is None:return None
        return p+.5*sum(n for v,n in zip(dist["values"],dist["counts"]) if v==line)/sum(dist["counts"])
    cover=half_push(distributions["spread"],spread,cover)
    over=half_push(distributions["total"],total,over)
    devig=None
    h,a=finite(market.get("home_moneyline")),finite(market.get("away_moneyline"))
    if h is not None and a is not None:
        hp,ap=implied(h),implied(a);devig=hp/(hp+ap)
    return spread,total,cover,over,devig


def draft(story,manual=None,scenario=None,short=False,market=None):
    manual=manual or {};s=story["official"]["summary"];home,away=story["home"],story["away"]
    posts=[]
    def add(section,text):
        if section in ("Hook","Things You'll Notice"):text+="\n"+LABEL.capitalize()+"."
        posts.append(dict(section=section,text=text))
    add("Hook",f"{away} @ {home}: {story['official_sims']:,} full-game simulations. "
        f"{home} wins {pct(s['win_probability_home'])}; {away} wins {pct(1-s['win_probability_home'])}. "
        "Here's one representative game.")
    if manual.get("news"):add("Context / News",manual["news"].strip())
    if manual.get("bet_percent") is not None:
        text=f"{manual.get('split_side','Selected side')}: bets {manual['bet_percent']:g}%"
        if manual.get("money_percent") is not None:text+=f", money {manual['money_percent']:g}%"
        add("Betting Splits",text+f". Data: {manual.get('source','manual')}.")
    players=story["official"]["players"]
    review=story.get("roster_review",{})
    for side in ("away","home"):
        team=story[side]
        lines=[f"{team} QB: {s[side+'_qb_name']}. Team medians: {s[side+'_points_median']:g} points; "
               f"{s[side+'_passing_yards_median']:g} pass / {s[side+'_rushing_yards_median']:g} rush yards."]
        backs=sorted([p for p in players if p["team"]==team and p["position"]=="RB" and not p.get("is_out")],
                     key=lambda p:p.get("rush_attempts_mean",0),reverse=True)
        total=sum(p.get("rush_attempts_mean",0) for p in backs)
        shares=[f"{p['player_name']} {p['rush_attempts_mean']/total:.0%}" for p in backs[:3]
                if total and p.get("rush_attempts_mean",0)/total>=.05]
        if shares: lines.append(f"{team} RB carry split: "+", ".join(shares)+".")
        outs=review.get("absences",{}).get(team,[])
        if outs:
            names=", ".join(p["name"] for p in outs[:2])
            more=f" +{len(outs)-2} others" if len(outs)>2 else ""
            lines.append(f"Sim absences: {names}{more}.")
        add("Who's In The Sim","\n".join(lines))
    for fact in story["suggested"]:
        if public_fact(fact, players):
            add("Matchup Fact",fact["display"])
            posts[-1]["sources"]=[dict(source=fact["source"],seasons=fact["seasons"])]
    for row in story["highlights"]:
        add("Things You'll Notice",row.get("description",row["clock"]+" - "+row["team"]+" "+row["event"].replace("_"," "))
            +f". Score: {away} {row['away_score']}, {home} {row['home_score']}.")
    c=story["conditions"]
    if story.get("retained_underdog_posts"):
        for text in story["retained_underdog_posts"]:
            add("How The Underdog Wins", text)
    else:
        add("How The Underdog Wins",f"{c['team']} baseline win rate {pct(c['baseline'])}. "+
            " ".join(f"When {r['condition']}: {pct(r['win_probability'])} (+{r['lift']*100:.1f} points; {r['count']:,} simulations)."
                     for r in c["conditions"] if r["count"]>=200 and r["lift"]>=.08))
    spread,total,cover,over,devig=market_lines(story,market)
    text=f"{home} model win {pct(s['win_probability_home'])}"
    if devig is not None:text+=f"; de-vigged market win {pct(devig)}"
    if spread is not None:text+=f". {home} {-spread:+g} covers {pct(cover)}"
    if total is not None:text+=f". Over {total:g}: {pct(over)}"
    add("Market Comparison",text+".")
    leans=[]
    if spread is not None:
        edge=s["projected_margin"]-spread
        team=home if edge>=0 else away;line=-spread if edge>=0 else spread
        leans.append(f"Spread: {team} {line:+g} - {strength(edge)} ({pct(cover if edge>=0 else 1-cover)}).")
    else:leans.append("Spread lean: unavailable - no current line.")
    if total is not None:
        edge=s["projected_total"]-total
        leans.append(f"Total: {'Over' if edge>=0 else 'Under'} {total:g} - {strength(edge)} ({pct(over if edge>=0 else 1-over)}).")
    else:leans.append("Total lean: unavailable - no current line.")
    for prop in manual.get("props",[]):
        dist=story["official"]["lean_distributions"]["players"].get(str(prop["player_id"]),{}).get(prop["stat"])
        p=probability(dist,float(prop["line"]),prop.get("direction","Over"))
        player=next((x for x in players if str(x["player_id"])==str(prop["player_id"])),None)
        if player and p is not None:
            leans.append(f"{player['player_name']} {prop.get('direction','Over')} {prop['line']:g} "
                f"{prop['stat'].replace('_',' ')}: {p:.0%}. Data: {prop['source']}.")
    add("Leans","\n".join(leans))
    if scenario:
        r=scenario["replacement"]
        text=f"With {scenario['player']} out, {home} win rate {pct(scenario['home_win_probability'])} (baseline {pct(scenario['baseline_home_win_probability'])})."
        if r:text+=f" {r['name']}: {r['median']:.1f} median {r['stat'].replace('_',' ')}; before {r['before']:.1f}."
        add("Player-Out Scenario",text)
    add("Fine Print",FINE_PRINT)
    if not short:return posts
    compact=[]
    for post in posts:
        suffix="\n"+LABEL.capitalize()+"." if post["section"] in ("Hook","Things You'll Notice") else ""
        text=post["text"].removesuffix(suffix) if suffix else post["text"]
        for chunk in textwrap.wrap(text,width=280-len(suffix),break_long_words=True,break_on_hyphens=False):
            compact.append(dict(post,text=chunk+suffix))
    return compact

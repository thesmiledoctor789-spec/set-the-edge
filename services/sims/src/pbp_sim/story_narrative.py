"""The kit thread: the featured game told as a story, ready to paste into X.

Every sentence is built from the frozen play log (who scored, from where, when,
the score after, the logged win chance) and from the official 10,000-sim
numbers. Nothing here invents a detail the log does not hold. Each post fits in
280 characters. Post 1 carries the replay video and post 2 the game card, which
is the order the threads go out in.
"""
import random

from src.pbp_sim.story_thread import market_lines

LIMIT = 280
TEAMS = dict(
    ARI=("Arizona", "Cardinals"), ATL=("Atlanta", "Falcons"), BAL=("Baltimore", "Ravens"),
    BUF=("Buffalo", "Bills"), CAR=("Carolina", "Panthers"), CHI=("Chicago", "Bears"),
    CIN=("Cincinnati", "Bengals"), CLE=("Cleveland", "Browns"), DAL=("Dallas", "Cowboys"),
    DEN=("Denver", "Broncos"), DET=("Detroit", "Lions"), GB=("Green Bay", "Packers"),
    HOU=("Houston", "Texans"), IND=("Indianapolis", "Colts"), JAX=("Jacksonville", "Jaguars"),
    KC=("Kansas City", "Chiefs"), LA=("the Rams", "Rams"), LAC=("the Chargers", "Chargers"),
    LV=("Las Vegas", "Raiders"), MIA=("Miami", "Dolphins"), MIN=("Minnesota", "Vikings"),
    NE=("New England", "Patriots"), NO=("New Orleans", "Saints"), NYG=("the Giants", "Giants"),
    NYJ=("the Jets", "Jets"), PHI=("Philadelphia", "Eagles"), PIT=("Pittsburgh", "Steelers"),
    SEA=("Seattle", "Seahawks"), SF=("San Francisco", "49ers"), TB=("Tampa Bay", "Buccaneers"),
    TEN=("Tennessee", "Titans"), WAS=("Washington", "Commanders"))
SUFFIXES = {"jr.", "jr", "sr.", "sr", "ii", "iii", "iv", "v"}


def city(team):
    return TEAMS.get(team, (team, team))[0]


def nick(team):
    return TEAMS.get(team, (team, team))[1]


def cap(text):
    return text[:1].upper() + text[1:]


def last(name):
    parts = [p for p in str(name).split() if p.lower() not in SUFFIXES]
    return parts[-1] if parts else str(name)


def clock(row):
    seconds = int(row["clock_before"] if row["quarter"] >= 5 else (row["clock_before"] - 1) % 900 + 1)
    return f"{seconds // 60}:{seconds % 60:02d}"


def period(row):
    return "OT" if row["quarter"] >= 5 else f"Q{row['quarter']}"


def pct(value):
    return f"{round(float(value) * 100):d}%"


def fit(sentences, limit=LIMIT, joiner=" "):
    """Join as many of the sentences as fit, dropping from the end; the first always stays."""
    kept = [s for s in sentences if s]
    while len(kept) > 1 and len(joiner.join(kept)) > limit:
        kept.pop()
    text = joiner.join(kept)
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


class Game:
    """The featured game's facts, read once from the broadcast data."""

    def __init__(self, data):
        self.home, self.away = data["home"], data["away"]
        self.plays = data["plays"]
        self.names = {str(p["player_id"]): p["player_name"] for p in data.get("players", [])}
        self.qb = {p["team"]: self.names.get(str(p["player_id"]), p["team"])
                   for p in data.get("panel_players", []) if p.get("stat") == "passing_yards"}
        self.drives = data.get("drive_summaries") or []
        end = self.plays[-1]
        self.final = {self.home: int(end["home_score"]), self.away: int(end["away_score"])}
        self.overtime = any(p["quarter"] >= 5 for p in self.plays)
        if self.final[self.home] == self.final[self.away]:
            self.winner = self.loser = None
        else:
            self.winner = max(self.final, key=self.final.get)
            self.loser = self.away if self.winner == self.home else self.home
        self.stats = (end.get("running_stats") or {})
        self.scores = [self._score(i, p) for i, p in enumerate(self.plays) if self._points(i)]

    def name(self, pid):
        return self.names.get(str(pid)) if pid is not None else None

    def before(self, i):
        row = self.plays[i]
        if "home_score_before" in row and "away_score_before" in row:
            return int(row["home_score_before"]), int(row["away_score_before"])
        prior = self.plays[i - 1] if i else None
        return (int(prior["home_score"]), int(prior["away_score"])) if prior else (0, 0)

    def _points(self, i):
        row = self.plays[i]
        h, a = self.before(i)
        return (int(row["home_score"]) - h, int(row["away_score"]) - a) != (0, 0)

    def _score(self, i, row):
        h, a = self.before(i)
        gained_home, gained_away = int(row["home_score"]) - h, int(row["away_score"]) - a
        team = self.home if gained_home > gained_away else self.away
        drive = next((d for d in self.drives if d["end_play_index"] == i), None)
        return dict(index=i, row=row, team=team, points=max(gained_home, gained_away),
                    home=int(row["home_score"]), away=int(row["away_score"]), drive=drive,
                    half=1 if row["quarter"] <= 2 else 2)

    def line(self, home, away, lead=None):
        """'17-10 Broncos' from the leader's side, or '10-10'."""
        if home == away:
            return f"{home}-{away}"
        team = self.home if home > away else self.away
        text = f"{max(home, away)}-{min(home, away)}"
        return f"{text} {nick(team)}" if lead is None else f"{text} {lead}"

    def play_text(self, row, short=False):
        """One logged play in words. Field position is yards from the end zone."""
        event, team, yards = row["event"], row["team"], abs(float(row.get("yards") or 0))
        receiver, rusher = self.name(row.get("receiver_id")), self.name(row.get("rusher_id"))
        qb = last(self.qb.get(team, nick(team)))
        y = f"{yards:.0f}"
        if event == "touchdown":
            if receiver:
                return (f"{last(receiver)} {y}-yard TD catch" if short else
                        f"{qb} hit {receiver} for a {y}-yard touchdown")
            if rusher:
                return (f"{last(rusher)} {y}-yard TD run" if short else
                        f"{rusher} ran it in from {y} yard{'' if y == '1' else 's'} out" if yards < 15 else
                        f"{rusher} broke a {y}-yard touchdown run")
            return f"{nick(team)} touchdown"
        if event == "field_goal_made":
            return f"{nick(team)} {float(row['yardline']) + 17:.0f}-yard field goal" if short else \
                f"the {nick(team)} hit a {float(row['yardline']) + 17:.0f}-yard field goal"
        if event == "field_goal_missed":
            return f"the {nick(team)} missed a {float(row['yardline']) + 17:.0f}-yard field goal"
        if event == "interception":
            return f"{qb} was intercepted"
        if event == "fumble":
            return f"{last(rusher or receiver or nick(team))} lost a fumble"
        if event == "safety":
            return f"the {nick(team)} gave up a safety"
        if event == "sack":
            return f"{qb} was sacked on {self.down(row)}"
        if event == "complete" and receiver:
            return f"{qb} found {receiver} for {y} yards"
        if event in ("run", "scramble") and rusher:
            return f"{rusher} ran for {y} yards"
        if event == "incomplete":
            return f"{qb} threw incomplete on {self.down(row)}"
        return f"{nick(team)} {event.replace('_', ' ')}"

    @staticmethod
    def down(row):
        ordinal = {1: "1st", 2: "2nd", 3: "3rd", 4: "4th"}.get(int(row.get("down") or 0), "")
        return f"{ordinal}-and-{float(row.get('distance') or 0):.0f}" if ordinal else "the play"

    def spot(self, row):
        y = float(row.get("yardline") or 0)
        other = self.away if row["team"] == self.home else self.home
        if y == 50:
            return "at midfield"
        return f"at the {city(other)} {y:.0f}" if y < 50 else f"at their own {100 - y:.0f}"

    def win_chance(self, row, team, which):
        value = row.get(f"home_wp_{which}")
        if value is None:
            return None
        return float(value) if team == self.home else 1 - float(value)


def shape(g):
    """What kind of game it was, from the score timeline alone."""
    if not g.winner:
        return dict(kind="tie")
    side = (lambda s: s["home"] - s["away"]) if g.winner == g.home else (lambda s: s["away"] - s["home"])
    margins = [side(s) for s in g.scores]
    deficit = -min([0, *margins])
    changes, leader = 0, 0
    for m in margins:
        now = (m > 0) - (m < 0)
        if now and leader and now != leader:
            changes += 1
        leader = now or leader
    go_ahead = None
    for s, m, prior in zip(g.scores, margins, [0, *margins]):
        if m > 0 and prior <= 0:
            go_ahead = s
    margin = g.final[g.winner] - g.final[g.loser]
    total = sum(g.final.values())
    late = go_ahead and (go_ahead["row"]["quarter"] >= 5 or
                         (go_ahead["row"]["quarter"] == 4 and (go_ahead["row"]["clock_before"] - 1) % 900 + 1 <= 300))
    if g.overtime:
        kind = "overtime"
    elif deficit >= 10:
        kind = "comeback"
    elif late:
        kind = "late"
    elif margin >= 17:
        kind = "blowout"
    elif deficit == 0:
        kind = "wire"
    elif changes >= 3:
        kind = "seesaw"
    elif total <= 33:
        kind = "slog"
    elif total >= 58:
        kind = "shootout"
    else:
        kind = "steady"
    return dict(kind=kind, deficit=deficit, changes=changes, go_ahead=go_ahead, margin=margin, total=total)


def teaser(g, info, rng):
    w, l = city(g.winner) if g.winner else "", city(g.loser) if g.loser else ""
    go = info.get("go_ahead")
    when = f"{clock(go['row'])} left in {'overtime' if go['row']['quarter'] >= 5 else 'the fourth'}" if go else ""
    options = dict(
        tie=["Nobody won it. Sixty minutes plus overtime and still level."],
        overtime=[f"It took overtime to settle it.", f"Sixty minutes wasn't enough."],
        comeback=[f"{cap(w)} was down {info.get('deficit')} and came all the way back.",
                  f"{cap(w)} trailed by {info.get('deficit')} before flipping it."],
        late=[f"{cap(w)} took the lead for good with {when}.", f"Decided with {when}."],
        blowout=[f"{cap(w)} ran away with it.", f"It was over early."],
        wire=[f"{cap(w)} never trailed.", f"{cap(w)} led from the first score on."],
        seesaw=[f"The lead changed hands {info.get('changes')} times.",
                f"Neither side could hold a lead: {info.get('changes')} lead changes."],
        slog=["Points were hard to come by all day.", "A field-position game from start to finish."],
        shootout=["Neither defense had an answer.", f"{info.get('total')} combined points."],
        steady=[f"{cap(w)} got ahead and kept {l} at arm's length.", f"{cap(w)} was the better team for most of it."])
    return rng.choice(options[info["kind"]])


def score_sentence(g, s, rng, first=False, closing=""):
    """A score and what it did to the game: took the lead, stretched it, cut it, tied it."""
    row = s["row"]
    text = g.play_text(row)
    drive = s.get("drive")
    if drive and row["event"] in ("touchdown", "field_goal_made") and (drive["plays"] >= 9 or drive["yards"] >= 70):
        text += f", the end of a {drive['plays']}-play, {drive['yards']:.0f}-yard drive,"
    h, a = g.before(s["index"])
    mine, theirs = (s["home"], s["away"]) if s["team"] == g.home else (s["away"], s["home"])
    was = (h - a) if s["team"] == g.home else (a - h)
    score = f"{max(mine, theirs)}-{min(mine, theirs)}"
    if mine == theirs:
        effect = f"to tie it at {mine}"
    elif mine > theirs and was <= 0:
        effect = rng.choice([f"for a {score} {city(s['team'])} lead", f"to put {city(s['team'])} up {score}"])
    elif mine > theirs:
        effect = f"to make it {score}"
    else:
        effect = rng.choice([f"to cut it to {score}", f"to pull within {theirs - mine}, {score}"])
    return f"{cap(text)} {effect}{closing}."


def half_post(g, half, rng, skip=None):
    """One half's scoring, in order. ``skip`` is the game-winner, which the finish post tells.

    The post never says who "won" the half: with the winner held back for the next post that
    count is wrong, and it reads as the result of the game. It ends on where the game stood."""
    scores = [s for s in g.scores if s["half"] == half and s["row"]["quarter"] < 5 and s is not skip]
    label = "First half" if half == 1 else "Second half"
    before = [s for s in g.scores if s["half"] < half]
    start = (before[-1]["home"], before[-1]["away"]) if before else (0, 0)
    end = (scores[-1]["home"], scores[-1]["away"]) if scores else start
    held = skip if half == 2 and skip and skip["row"]["quarter"] == 4 else None
    setup = ""
    if held:      # where it stood when the winning score came, so the finish post picks up from it
        h, a = g.before(held["index"])
        left = f"with {clock(held['row'])} left"
        setup = f"Tied at {h} {left}." if h == a else \
            f"{cap(city(g.home if h > a else g.away))} led {max(h, a)}-{min(h, a)} {left}."
    if not scores:
        if half == 1:
            return f"{label}: no points. Still {g.line(*end)} at the half."
        return f"{label}: no points until late. {setup}" if held else \
            f"{label}: no points. Nobody scored after halftime. It stayed {g.line(*end)}."
    sentences = [score_sentence(g, s, rng, first=(half == 1 and i == 0),
                                closing=" at the half" if half == 1 and i == len(scores) - 1 else "")
                 for i, s in enumerate(scores)]
    body = f"{label}: " + " ".join(sentences)
    if len(scores) <= 4:
        # In sentences the last score already gives the score, so only say how long it lasted.
        until = f"It stayed that way until {clock(held['row'])} was left." if held else ""
        for text in ([f"{body} {until}", body] if until else [body]):
            if len(text) <= LIMIT:
                return text
    # Too much to tell in sentences: one line per score. If they do not all fit, the smallest go first.
    tail = f"Halftime: {g.line(*end)}." if half == 1 else setup
    line = lambda s: f"{period(s['row'])} {clock(s['row'])}: {g.play_text(s['row'], short=True)} ({g.line(s['home'], s['away'])})"
    weight = lambda s: (s["row"]["event"] == "touchdown", abs(float(s["row"].get("yards") or 0)))
    kept = list(scores)
    while True:
        head = f"{label}:" if len(kept) == len(scores) else f"{label}, the big scores:"
        text = "\n".join([head, *[line(s) for s in kept], *([tail] if tail else [])])
        if len(text) <= LIMIT or len(kept) == 1:
            return text if len(text) <= LIMIT else fit([head, line(kept[0])], joiner="\n")
        kept.remove(min(kept, key=weight))


def swing_post(g, skip=None):
    """The play that moved the winner's chances the most, other than the game-winner itself."""
    if not g.winner:
        return None
    best, move = None, 0
    for row in g.plays[:-1]:
        a, b = g.win_chance(row, g.winner, "before"), g.win_chance(row, g.winner, "after")
        if a is None or b is None or row["event"] in ("kneel", "spike", "penalty_no_play") or \
                (skip and row is skip["row"]):
            continue
        if b - a > move:
            best, move = row, b - a
    if not best or move < .08:
        return None
    a, b = g.win_chance(best, g.winner, "before"), g.win_chance(best, g.winner, "after")
    i = g.plays.index(best)
    h, aw = g.before(i)
    situation = "Tied" if h == aw else \
        f"{cap(city(g.home if h > aw else g.away))} up {max(h, aw)}-{min(h, aw)}"
    failed_fourth = int(best.get("down") or 0) == 4 and best["event"] in ("run", "complete", "incomplete", "sack", "scramble") \
        and float(best.get("yards") or 0) < float(best.get("distance") or 0)
    if failed_fourth:
        what = f"the {nick(best['team'])} went for it on {g.down(best)} {g.spot(best)} and came up short"
    elif best["event"] in ("interception", "fumble", "sack", "field_goal_missed"):
        what = f"{g.play_text(best)} {g.spot(best)}"
    else:
        what = g.play_text(best)
    label = "The biggest swing before the winner" if skip else "The biggest swing"
    return fit([f"{label}: {period(best)}, {clock(best)} to go. {situation}, {what}.",
                f"{cap(city(g.winner))}'s win chance went from {pct(a)} to {pct(b)} on one play."])


def finish_post(g, info, rng):
    if not g.winner:
        return f"Final: {g.away} {g.final[g.away]}, {g.home} {g.final[g.home]}. A tie."
    go = info.get("go_ahead")
    final = f"Final: {nick(g.winner)} {g.final[g.winner]}, {nick(g.loser)} {g.final[g.loser]}."
    if not go:
        return final
    row = go["row"]
    lead = f"The winner: {clock(row)} left in {'overtime' if row['quarter'] >= 5 else 'the fourth'}. {cap(g.play_text(row))}. {g.line(go['home'], go['away'])}." \
        if (row["quarter"] >= 4) else \
        f"{cap(city(g.winner))} went ahead for good at {clock(row)} of {period(row)}: {g.play_text(row)}."
    after = [s for s in g.scores if s["index"] > go["index"]]
    answered = [s for s in after if s["team"] == g.loser]
    extra = ""
    if not after:
        extra = f"{cap(city(g.loser))} never scored again." if row["quarter"] <= 3 else ""
    elif answered and info["margin"] <= 8:
        extra = f"{cap(city(g.loser))} got back within {info['margin']} and no closer."
    return fit([lead, final, extra])


def box_post(g):
    lines = []
    for team in (g.away, g.home):
        rows = list((g.stats.get(team) or {}).values())
        passer = max(rows, key=lambda r: r.get("passing_attempts", 0), default=None)
        if passer and passer.get("passing_attempts"):
            text = (f"{last(passer['player_name'])} {passer.get('passing_completions', 0):.0f}/"
                    f"{passer['passing_attempts']:.0f}, {passer.get('passing_yards', 0):.0f} yds")
            if passer.get("passing_tds"):
                text += f", {passer['passing_tds']:.0f} TD"
            if passer.get("interceptions"):
                text += f", {passer['interceptions']:.0f} INT"
            lines.append(text)
        rusher = max(rows, key=lambda r: r.get("rushing_yards", 0), default=None)
        if rusher and rusher.get("rushing_yards", 0) >= 25:
            text = f"{last(rusher['player_name'])} {rusher.get('carries', 0):.0f} car, {rusher['rushing_yards']:.0f} yds"
            if rusher.get("rushing_tds"):
                text += f", {rusher['rushing_tds']:.0f} TD"
            lines.append(text)
        catcher = max(rows, key=lambda r: r.get("receiving_yards", 0), default=None)
        if catcher and catcher.get("receiving_yards", 0) >= 25:
            text = f"{last(catcher['player_name'])} {catcher.get('receptions', 0):.0f} rec, {catcher['receiving_yards']:.0f} yds"
            if catcher.get("receiving_tds"):
                text += f", {catcher['receiving_tds']:.0f} TD"
            lines.append(text)
    if not lines:
        return None
    return fit(["Box score from this one:", *lines], joiner="\n")


def leans_post(g, story, market):
    s = story["official"]["summary"]
    spread, total, cover, over, _ = market_lines(story, market)
    home_win = float(s["win_probability_home"])
    favorite = g.home if home_win >= .5 else g.away
    lines = [f"Where the model lands on {g.away} @ {g.home}:", ""]
    lines.append(f"Winner: {favorite} {pct(max(home_win, 1 - home_win))}")
    if spread is not None and cover is not None:
        edge = float(s["projected_margin"]) - spread
        team, line, chance = (g.home, -spread, cover) if edge >= 0 else (g.away, spread, 1 - cover)
        lines.append(f"Spread: {team} {line:+g} covers {pct(chance)}")
    if total is not None and over is not None:
        edge = float(s["projected_total"]) - total
        lines.append(f"Total: {'Over' if edge >= 0 else 'Under'} {total:g} hits {pct(over if edge >= 0 else 1 - over)}")
    return "\n".join(lines)


def write(data, story, market=None, manual=None):
    """The thread as a list of posts: dict(section, text, attach)."""
    manual = manual or {}
    g = Game(data)
    rng = random.Random(str(data.get("game_id")))
    info = shape(g)
    s = story["official"]["summary"]
    home_win = float(s["win_probability_home"])
    favorite = g.home if home_win >= .5 else g.away
    sims = int(story.get("official_sims") or 10000)
    posts = []

    def add(section, text, attach=None):
        if text:
            posts.append(dict(section=section, text=text if len(text) <= LIMIT else fit([text]), attach=attach))

    result = (f"{nick(g.winner)} {g.final[g.winner]}, {nick(g.loser)} {g.final[g.loser]}"
              + (" in overtime" if g.overtime else "")) if g.winner else \
        f"{g.away} {g.final[g.away]}, {g.home} {g.final[g.home]}"
    upset = g.winner and g.winner != favorite
    hook = [f"{g.away} @ {g.home}, simulated {sims:,} times.",
            f"{cap(city(favorite))} wins {pct(max(home_win, 1 - home_win))} of them.",
            f"This is the one game closest to the middle of all {sims:,}: {result}.",
            teaser(g, info, rng) if info["kind"] != "overtime" or not g.winner else
            f"It took overtime, and {city(g.winner)} got it done.",
            ("And yes, the featured game went to the underdog. It does about "
             f"{pct(min(home_win, 1 - home_win))} of the time.") if upset else ""]
    add("Hook", fit([hook[0] + " " + hook[1], hook[2] + " " + hook[3], hook[4]], joiner="\n\n"), attach="video")
    add("Model leans", leans_post(g, story, market), attach="card")
    if manual.get("news"):
        add("Context", manual["news"].strip())
    go = info.get("go_ahead")
    winner_score = go if go and go["row"]["quarter"] >= 4 else None   # told in the finish post
    add("First half", half_post(g, 1, rng))
    add("Second half", half_post(g, 2, rng, skip=winner_score))
    add("The finish", finish_post(g, info, rng))
    add("The swing", swing_post(g, skip=winner_score))    # after the result, so no score is told twice out of order
    add("Box score", box_post(g))
    underdog = g.away if favorite == g.home else g.home
    fav_pct, dog_pct = pct(max(home_win, 1 - home_win)), pct(min(home_win, 1 - home_win))
    if upset:
        across = f"{cap(city(favorite))} still wins {fav_pct}"
    elif g.winner:
        across = f"{cap(city(underdog))} still wins {dog_pct}"
    else:
        across = f"{cap(city(favorite))} wins {fav_pct}"
    add("The bigger picture", fit([
        f"That's one game. Across all {sims:,}, {across}.",
        f"Median score: {g.away} {float(s['away_points_median']):g}, {g.home} {float(s['home_points_median']):g}.",
        "The percentages are the signal. One game isn't a prediction."]))
    return posts


def text_file(posts):
    """thread.txt: each post under a line saying what to attach to it."""
    attach = dict(video="attach the replay video", card="attach the game card")
    blocks = []
    for i, post in enumerate(posts, 1):
        note = f" ({attach[post['attach']]})" if post.get("attach") in attach else ""
        blocks.append(f"--- Post {i} of {len(posts)}{note} ---\n{post['text']}")
    return "\n\n".join(blocks) + "\n"

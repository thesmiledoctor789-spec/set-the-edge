"""Descriptive, pre-week team/QB tables. No forecasts, training or fitted models."""
import re
import unicodedata
import numpy as np
import pandas as pd

from src.engine_intake import before_week, cached


def num(frame, col):
    return pd.to_numeric(frame[col], errors="coerce") if col in frame else pd.Series(np.nan, index=frame.index)


def rate(values, eligible=None):
    values = pd.to_numeric(values, errors="coerce")
    if eligible is not None:
        values = values.loc[eligible]
    return values.mean() if values.notna().any() else np.nan


def ratio(a, b):
    return a / b if b and pd.notna(b) else np.nan


def scrimmage(p):
    return num(p, "play_type").eq(-999) if "play_type" not in p else (
        p.play_type.isin(["pass", "run"]) & num(p, "no_play").fillna(0).ne(1)
        & num(p, "two_point_attempt").fillna(0).ne(1))


def neutral(p):
    return num(p, "qtr").le(3) & num(p, "wp").between(.2, .8)


def fourth(p):
    return (num(p, "down").eq(4) & num(p, "no_play").fillna(0).ne(1)
            & (p.play_type.isin(["pass", "run", "punt", "field_goal"])))


def decision_bins(p):
    distance = pd.cut(num(p, "ydstogo"), [-1, 1, 3, 6, 10, np.inf], labels=False)
    field = pd.cut(num(p, "yardline_100"), [-1, 20, 40, 60, 101], labels=False)
    context = neutral(p).astype(int)
    return distance.astype("Int64").astype(str) + "|" + field.astype("Int64").astype(str) + "|" + context.astype(str)


def fourth_benchmark(history):
    """Previous-season empirical decision frequency, not an optimality model."""
    if history.empty:
        return {}, np.nan
    h = history.loc[fourth(history)].copy()
    h["go"] = h.play_type.isin(["pass", "run"]).astype(float)
    h["cell"] = decision_bins(h)
    overall = h.go.mean()
    cells = h.groupby("cell").go.agg(["sum", "count"])
    return ((cells["sum"] + 50 * overall) / (cells["count"] + 50)).to_dict(), overall


def duration_minutes(value):
    try:
        mm, ss = str(value).split(":")
        return float(mm) + float(ss) / 60
    except (ValueError, TypeError):
        return np.nan


def play_clock_intervals(p):
    """Elapsed GAME clock, not wall time/play-clock duration; no halftime wrap."""
    p = p.sort_values(["game_id", "play_id"]).copy()
    groups = p.groupby(["game_id", "game_half"], dropna=False)
    p["time_between_plays_game_clock"] = (
        groups.game_seconds_remaining.shift() - num(p, "game_seconds_remaining"))
    p.loc[~p.time_between_plays_game_clock.between(0, 120), "time_between_plays_game_clock"] = np.nan
    return p


def team_tables(p, schedule, benchmark):
    offense, defense = [], []
    cells, league = benchmark
    schedule = schedule.loc[schedule.home_score.notna() & schedule.away_score.notna()]
    scores = pd.concat([
        schedule.rename(columns={"home_team": "team", "home_score": "points"})[["game_id", "team", "points"]],
        schedule.rename(columns={"away_team": "team", "away_score": "points"})[["game_id", "team", "points"]]])
    for team, all_plays in p.groupby("posteam"):
        x = all_plays.loc[scrimmage(all_plays)]
        if x.empty:
            continue
        db = num(x, "qb_dropback").eq(1)
        early = num(x, "down").le(2)
        n = neutral(x)
        fourths = all_plays.loc[fourth(all_plays)]
        expected = pd.to_numeric(decision_bins(fourths).map(cells), errors="coerce").astype(float).fillna(league)
        drives = all_plays.drop_duplicates(["game_id", "drive"])
        possession = drives.drive_time_of_possession.map(duration_minutes)
        sc = scores.loc[scores.team.eq(team)]
        row = dict(team=team, games=x.game_id.nunique(), score_games=sc.game_id.nunique(),
            points_per_game=sc.points.mean(),
            plays=len(x), plays_per_game=ratio(len(x), x.game_id.nunique()),
            possession_minutes=possession.sum(min_count=1),
            plays_per_possession_minute=ratio(len(x), possession.sum(min_count=1)),
            dropback_rate=db.mean(), neutral_plays=int(n.sum()),
            neutral_pass_rate_over_expected=rate(num(x, "pass_oe") / 100, n),
            shift_rate=np.nan, motion_rate=rate(num(x, "ftn__is_motion")),
            play_action_rate=rate(num(x, "ftn__is_play_action"), db),
            no_huddle_rate=rate(num(x, "no_huddle")),
            early_down_pass_rate=rate(db.astype(float), early),
            fourth_down_opportunities=len(fourths),
            fourth_down_go_rate=fourths.play_type.isin(["pass", "run"]).mean(),
            fourth_down_expected_go_rate=expected.mean(),
            motion_charted_plays=int(num(x, "ftn__is_motion").notna().sum()),
            play_action_charted_dropbacks=int(num(x, "ftn__is_play_action").loc[db].notna().sum()),
            time_between_plays_game_clock_mean=num(all_plays, "time_between_plays_game_clock").mean())
        row["fourth_down_go_rate_minus_expected"] = row["fourth_down_go_rate"] - row["fourth_down_expected_go_rate"]
        offense.append(row)
    for team, all_plays in p.groupby("defteam"):
        x = all_plays.loc[scrimmage(all_plays)]
        if x.empty:
            continue
        db = num(x, "qb_dropback").eq(1)
        runs = num(x, "rush_attempt").eq(1) & ~db & num(x, "qb_kneel").ne(1)
        box = num(x, "ftn__n_defense_box")
        row = dict(team=team, games=x.game_id.nunique(), plays=len(x),
            pressure_rate=np.nan, blitz_rate=np.nan,
            pass_rushers_per_dropback=rate(num(x, "ftn__n_pass_rushers"), db),
            blitz_rate_charting=rate(num(x, "ftn__n_blitzers").gt(0).where(
                num(x, "ftn__n_blitzers").notna()), db),
            box_count_mean=rate(box, runs), eight_plus_box_rate=rate(box.ge(8).where(box.notna()), runs),
            epa_per_dropback_allowed=rate(num(x, "epa"), db),
            epa_per_designed_rush_allowed=rate(num(x, "epa"), runs),
            explosive_play_rate_allowed=rate(((db & num(x, "yards_gained").ge(20)) |
                                              (runs & num(x, "yards_gained").ge(10))).astype(float)),
            rushers_charted_dropbacks=int(num(x, "ftn__n_pass_rushers").loc[db].notna().sum()),
            box_charted_runs=int(box.loc[runs].notna().sum()))
        for direction in ("left", "middle", "right"):
            mask = runs & x.run_location.eq(direction)
            row[f"yards_per_carry_{direction}"] = rate(num(x, "yards_gained"), mask)
            row[f"carries_{direction}"] = int(mask.sum())
        defense.append(row)
    return pd.DataFrame(offense), pd.DataFrame(defense)


def normalize_name(value):
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", str(value)).encode("ascii", "ignore").decode().lower())


def qb_table(p, season, week):
    stats = before_week(cached("player_stats", season), season, week)
    qbs = stats.loc[stats.position.eq("QB")] if not stats.empty else pd.DataFrame()
    ids = set(qbs.player_id) if not qbs.empty else set(p.passer_player_id.dropna())
    work = p.loc[scrimmage(p)].copy()
    work["qb_id"] = work.passer_player_id.where(work.passer_player_id.isin(ids),
                                                work.rusher_player_id.where(work.rusher_player_id.isin(ids)))
    ngs = before_week(cached("ngs_passing", season), season, week)
    if not ngs.empty:
        ngs["team_abbr"] = ngs.team_abbr.replace({"LAR":"LA", "WSH":"WAS", "JAC":"JAX",
                                               "STL":"LA", "SD":"LAC", "OAK":"LV"})
    pfr = before_week(cached("pfr_pass", season), season, week)
    roster = cached("rosters", season)
    crosswalk = {}
    if {"gsis_id", "pfr_id"}.issubset(roster):
        crosswalk = roster.dropna(subset=["gsis_id", "pfr_id"]).set_index("gsis_id").pfr_id.to_dict()
    snaps = before_week(cached("snap_counts", season), season, week)
    rows, pressure_games = [], []
    for (pid, team), x in work.dropna(subset=["qb_id"]).groupby(["qb_id", "posteam"]):
        attempts = num(x, "pass_attempt").eq(1) & num(x, "sack").ne(1)
        db = num(x, "qb_dropback").eq(1)
        designed = num(x, "rush_attempt").eq(1) & num(x, "qb_scramble").ne(1) & num(x, "qb_kneel").ne(1)
        ps = qbs.loc[qbs.player_id.eq(pid)] if not qbs.empty else qbs
        name = str(ps.player_display_name.iloc[-1]) if not ps.empty else str(x.passer_player_name.dropna().iloc[0])
        n = ngs.loc[ngs.player_gsis_id.eq(pid) & ngs.team_abbr.eq(team) & ngs.week.isin(x.week)] if not ngs.empty else ngs
        team_snaps = snaps.loc[snaps.team.eq(team) & snaps.game_id.isin(p.game_id)] if not snaps.empty else snaps
        player_snaps = (team_snaps.loc[team_snaps.pfr_player_id.eq(crosswalk.get(pid))]
                        if pid in crosswalk and not team_snaps.empty else pd.DataFrame())
        # No fuzzy name linking for snaps; missing crosswalk remains missing.
        denominator = (team_snaps.groupby("game_id").offense_snaps.max().sum()
                       if not team_snaps.empty else np.nan)
        inside = (num(p, "yardline_100").le(5) & p.posteam.eq(team)
                  & num(p, "rush_attempt").eq(1) & num(p, "qb_kneel").ne(1) & scrimmage(p))
        row = dict(player_id=pid, player_name=name, team=team, games=x.game_id.nunique(),
            snap_share=ratio(player_snaps.offense_snaps.sum(), denominator) if not player_snaps.empty else np.nan,
            attempts=int(attempts.sum()), dropbacks=int(db.sum()),
            attempts_per_game=ratio(attempts.sum(), x.game_id.nunique()),
            dropbacks_per_game=ratio(db.sum(), x.game_id.nunique()),
            adot=rate(num(x, "air_yards"), attempts),
            completion_rate=rate(num(x, "complete_pass"), attempts),
            yards_per_attempt=ratio(num(x, "passing_yards").loc[attempts].sum(), attempts.sum()),
            designed_rush_rate=ratio(designed.sum(), db.sum() + designed.sum()),
            designed_rush_attempts=int(designed.sum()),
            designed_rush_rate_denominator=int(db.sum()+designed.sum()),
            scramble_rate=ratio(num(x, "qb_scramble").eq(1).sum(), db.sum()),
            sack_rate=ratio(num(x, "sack").eq(1).sum(), db.sum()),
            inside_five_rush_share=ratio((num(x, "yardline_100").le(5) & num(x, "rush_attempt").eq(1)
                                        & num(x, "qb_kneel").ne(1)).sum(), inside.sum()),
            time_to_throw=ratio((n.avg_time_to_throw * n.attempts).sum(min_count=1), n.attempts.sum())
                          if not n.empty else np.nan,
            ngs_attempts=n.attempts.sum() if not n.empty else 0,
            pressure_rate=np.nan, ypa_under_pressure=np.nan, ypa_clean=np.nan)
        matched = pfr.loc[pfr.pfr_player_id.eq(crosswalk.get(pid)) & pfr.team.eq(team)] if not pfr.empty else pfr
        if matched.empty and not pfr.empty:
            # Only an exact normalized full name + team match, explicitly labelled.
            matched = pfr.loc[pfr.pfr_player_name.map(normalize_name).eq(normalize_name(name)) & pfr.team.eq(team)]
            match_kind = "exact normalized name + team"
        else:
            match_kind = "GSIS/PFR ID crosswalk"
        denominators, pressures = [], []
        for _, pg in matched.iterrows():
            g = x.loc[x.game_id.eq(pg.game_id)]
            count = (num(g, "pass_attempt").eq(1) & num(g, "sack").ne(1)).sum() + num(g, "sack").eq(1).sum()
            if count and pd.notna(pg.times_pressured):
                denominators.append(count)
                pressures.append(pg.times_pressured)
                pressure_games.append(dict(defteam=pg.opponent, pressures=pg.times_pressured,
                                           blitzes=pg.times_blitzed, denominator=count))
        row.update(pressure_rate=ratio(sum(pressures), sum(denominators)),
                   pfr_pressure_dropbacks=sum(denominators), pfr_identity_match=match_kind if len(matched) else "unmatched")
        rows.append(row)
    frame = pd.DataFrame(rows)
    return (frame.sort_values("dropbacks", ascending=False) if not frame.empty else frame,
            pd.DataFrame(pressure_games))

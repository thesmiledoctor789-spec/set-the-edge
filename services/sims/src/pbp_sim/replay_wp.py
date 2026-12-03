"""Private broadcast-only win probability. Never consumed by simulation or picks."""
from pathlib import Path
import json
import pickle

import numpy as np
import pandas as pd
from scipy.special import expit, logit
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from threadpoolctl import threadpool_limits

FEATURES = ["score_margin", "seconds", "possession_home", "yardline", "down", "distance",
            "home_timeouts", "away_timeouts", "spread", "overtime"]
COLUMNS = ["game_id", "posteam", "home_team", "qtr", "game_seconds_remaining",
           "yardline_100", "down", "ydstogo", "total_home_score", "total_away_score",
           "home_timeouts_remaining", "away_timeouts_remaining", "spread_line", "result"]
ROOT = Path("generated-artifacts/phase11c")


def training_rows():
    frames = []
    for year in range(2019, 2026):
        d = pd.read_parquet(f"data/raw/pbp_{year}.parquet", columns=COLUMNS)
        d = d.loc[d.posteam.notna() & d.down.notna() & d.yardline_100.notna()
                  & d.game_seconds_remaining.notna() & d.result.notna() & d.result.ne(0)].copy()
        x = pd.DataFrame(dict(
            score_margin=d.total_home_score-d.total_away_score,
            seconds=d.game_seconds_remaining.clip(lower=0),
            possession_home=d.posteam.eq(d.home_team).astype(int),
            yardline=d.yardline_100, down=d.down, distance=d.ydstogo,
            home_timeouts=d.home_timeouts_remaining, away_timeouts=d.away_timeouts_remaining,
            spread=d.spread_line, overtime=d.qtr.gt(4).astype(int)))
        x["target"] = d.result.gt(0).astype(int)
        x["year"] = year
        x["game"] = d.game_id
        frames.append(x)
    return pd.concat(frames, ignore_index=True)


def estimator():
    return HistGradientBoostingClassifier(max_iter=110, max_leaf_nodes=15, learning_rate=.08,
                                         min_samples_leaf=120, l2_regularization=8,
                                         early_stopping=False, random_state=1103)


def fit():
    """Report chronological 2025 holdout, then fit the display model on 2019–2025."""
    ROOT.mkdir(parents=True, exist_ok=True)
    data = training_rows()
    train, test = data.loc[data.year.lt(2025)], data.loc[data.year.eq(2025)]
    with threadpool_limits(limits=2):
        model = estimator().fit(train[FEATURES], train.target)
        p = model.predict_proba(test[FEATURES])[:, 1]
        calibration = []
        for lower in np.arange(0, 1, .1):
            mask = (p >= lower) & (p < lower+.1)
            if mask.any():
                calibration.append(dict(bin=f"{lower:.1f}–{lower+.1:.1f}", plays=int(mask.sum()),
                                        predicted=float(p[mask].mean()),
                                        observed=float(test.target.to_numpy()[mask].mean())))
        report = dict(training_years="2019–2024", holdout_year=2025,
                      training_games=int(train.game.nunique()), holdout_games=int(test.game.nunique()),
                      training_plays=len(train), holdout_plays=len(test),
                      brier=float(brier_score_loss(test.target, p)),
                      log_loss=float(log_loss(test.target, p)),
                      auc=float(roc_auc_score(test.target, p)), calibration=calibration,
                      features=FEATURES,
                      notes=["Play-level diagnostics; correlated plays are not independent samples.",
                             "Historical tied games excluded from binary training.",
                             "Replay timeouts are unlogged: marginalized over 2019–2025 timeout distributions by half-clock.",
                             "Official pregame probability anchors only the display's starting value; never feeds the engine."])
        final = estimator().fit(data[FEATURES], data.target)
    # Marginalize the absent replay timeout fields over historical joint counts.
    half_seconds = np.where(data.seconds > 1800, data.seconds-1800, data.seconds).clip(0, 1800)
    data["timeout_bucket"] = np.minimum(5, (half_seconds // 300).astype(int))
    timeout_priors = {}
    for bucket in range(6):
        d = data.loc[data.timeout_bucket.eq(bucket) & data.overtime.eq(0)]
        freq = d.groupby(["home_timeouts", "away_timeouts"]).size()
        timeout_priors[bucket] = [
            dict(home=float(h), away=float(a), weight=float(n/freq.sum()))
            for (h, a), n in freq.items()]
    artifact = dict(model=final, timeout_priors=timeout_priors, report=report,
                    fitted_years="2019–2025", purpose="private replay overlay only")
    (ROOT / "replay_wp.pickle").write_bytes(pickle.dumps(artifact))
    (ROOT / "replay_wp_validation.json").write_text(json.dumps(report, indent=2))
    return artifact


def replay_probabilities(artifact, plays, home, pregame_probability, spread):
    records = []
    counts = []
    prior_home = prior_away = 0
    for row in plays:
        seconds = max(0., float(row["clock_before"]))
        half_seconds = seconds-1800 if seconds > 1800 else seconds
        bucket = min(5, int(half_seconds // 300))
        priors = artifact["timeout_priors"][bucket]
        counts.append(priors)
        for prior in priors:
            records.append(dict(score_margin=prior_home-prior_away, seconds=seconds,
                                possession_home=int(row["team"] == home), yardline=row["yardline"],
                                down=row["down"], distance=row["distance"], spread=spread,
                                home_timeouts=prior["home"], away_timeouts=prior["away"],
                                overtime=int(row["quarter"] > 4)))
        prior_home, prior_away = row["home_score"], row["away_score"]
    with threadpool_limits(limits=2):
        probabilities = artifact["model"].predict_proba(pd.DataFrame(records)[FEATURES])[:, 1]
    raw, offset = [], 0
    for priors in counts:
        raw.append(sum(p["weight"] * probabilities[offset+i] for i, p in enumerate(priors)))
        offset += len(priors)
    raw = np.clip(raw, .0001, .9999)
    start_shift = logit(np.clip(pregame_probability, .0001, .9999))-logit(raw[0])
    remaining = np.array([max(0., float(p["clock_before"])) for p in plays])
    fade = np.clip(remaining/max(remaining[0], 1.), 0, 1)
    adjusted = expit(logit(raw)+start_shift*fade)
    for i, row in enumerate(plays):
        row["home_score_before"] = 0 if i == 0 else plays[i-1]["home_score"]
        row["away_score_before"] = 0 if i == 0 else plays[i-1]["away_score"]
        row["home_wp_before"] = float(adjusted[i])
        row["home_wp_after"] = float(adjusted[i+1]) if i+1 < len(plays) else (
            1. if row["home_score"] > row["away_score"] else 0. if row["home_score"] < row["away_score"] else .5)
        row["home_timeouts"] = row["away_timeouts"] = None
    return plays

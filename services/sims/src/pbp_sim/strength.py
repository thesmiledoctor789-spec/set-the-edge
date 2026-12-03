"""Independent play-efficiency regression. Never consumes model point targets."""
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from src import config

BASE_FEATURES = ["own_off_pass","opp_def_pass","own_off_rush","opp_def_rush",
            "own_qb_delta","own_qb_rating","own_success_rate","opp_success_rate",
            "own_neutral_pass_rate","own_plays_per_game"]
from src.pbp_sim.context_sources import CONTEXT_FEATURES
FEATURES=BASE_FEATURES+CONTEXT_FEATURES
OUTCOMES = ["pass_gain","rush_gain","sack_rate","int_rate","pace",
            "completion_rate","scramble_rate","pressure_rate","rz_td_residual","chain_residual"]


class OutcomeHeads:
    def __init__(self,scaler,heads):
        self.scaler,self.heads=scaler,heads

    def predict(self,frame):
        x=self.scaler.transform(frame)
        return np.column_stack([head.predict(x) for head in self.heads])


def opportunities(frame,target):
    if target=="pace":return np.ones(len(frame))
    if target=="rz_td_residual":return frame.rz_opportunities.to_numpy(float)
    if target=="chain_residual":return frame.chain_opportunities.to_numpy(float)
    key="pass_attempts" if target=="pass_gain" else "rush_attempts" if target=="rush_gain" else "observed_dropbacks"
    return frame[key].clip(lower=1).to_numpy(float)


def calibrate_units(pack):
    """Measure field-capped kernel moments; no game-score target is available."""
    import copy
    from src.pbp_sim.core import simulate
    neutral=copy.deepcopy(pack)
    for t in neutral["teams"].values():
        t.pop("strength",None);t.pop("personnel",None)
        t["pass_offset"]=0.;t["efficiency_sigma"]=.1
    names=list(neutral["teams"])
    result=simulate(neutral,names[0],names[1],sims=3000,seed=318)["draws"]
    yards=sum(result[s+"_passing_yards"].sum() for s in ("home","away"))
    attempts=sum((result[s+"_dropbacks"]-result[s+"_sacks"]-result[s+"_scrambles"]).sum()
                 for s in ("home","away"))
    pack["neutral_pass_gain"]=float(yards/attempts)
    pack["neutral_rush_gain"]=float(sum(result[s+"_designed_rush_yards"].sum() for s in ("home","away"))/
        sum(result[s+"_designed_rush_attempts"].sum() for s in ("home","away")))
    pack["neutral_pace"]=float(np.mean([result[s+"_plays"].mean() for s in ("home","away")]))
    return pack


def dataset():
    d = pd.read_parquet(config.PROCESSED_DIR/"team_stat_oof_predictions.parquet")
    # The reference OOF file can lag the completed PBP cache. Add actual
    # outcomes for missing games without manufacturing reference predictions.
    from src.engine_coverage import narrow_pbp
    year=int(d.season.max())
    p=narrow_pbp(year,["game_id","season","week","season_type","posteam","defteam","play_type",
        "qb_dropback","rush_attempt","sack","qb_scramble","interception","complete_pass","yards_gained"])
    p=p.loc[p.season_type.eq("REG")&p.play_type.isin(["pass","run"])&p.posteam.notna()].copy()
    p["attempts"]=(p.qb_dropback.eq(1)&p.sack.ne(1)&p.qb_scramble.ne(1)).astype(int)
    p["passyards"]=p.yards_gained.where(p.complete_pass.eq(1),0)
    p["rushyards"]=p.yards_gained.where(p.rush_attempt.eq(1),0)
    actual=p.groupby(["game_id","season","week","posteam","defteam"],as_index=False).agg(
        pass_attempts=("attempts","sum"),rush_attempts=("rush_attempt","sum"),
        passing_yards=("passyards","sum"),rushing_yards=("rushyards","sum"),
        sacks=("sack","sum"),interceptions=("interception","sum"),offensive_plays=("game_id","size"))
    ratings=pd.read_parquet(config.PROCESSED_DIR/"ratings_cache.parquet").set_index(["season","as_of_week","team"])
    existing=set(zip(d.game_id,d.team));extra=[]
    for r in actual.itertuples(index=False):
        if (r.game_id,r.posteam) in existing:continue
        row=r._asdict();row["team"]=r.posteam
        row["away_team"],row["home_team"]=r.game_id.split("_")[-2:]
        if (r.season,r.week,r.posteam) not in ratings.index:continue
        for prefix,teamname in (("own",r.posteam),("opp",r.defteam)):
            rating=ratings.loc[(r.season,r.week,teamname)]
            row.update({prefix+"_"+key:rating[key] for key in
                        ("off_pass","def_pass","off_rush","def_rush","success_rate","neutral_pass_rate","plays_per_game")})
        extra.append(row)
    if extra:d=pd.concat([d,pd.DataFrame(extra)],ignore_index=True)
    d["pass_gain"] = d.passing_yards/d.pass_attempts.clip(lower=1)
    d["rush_gain"] = d.rushing_yards/d.rush_attempts.clip(lower=1)
    d["sack_rate"] = d.sacks/(d.pass_attempts+d.sacks).clip(lower=1)
    d["int_rate"] = d.interceptions/d.pass_attempts.clip(lower=1)
    d["pace"] = d.offensive_plays
    # Historical OOF QB names may reflect actual starters. Replace that input
    # with the pre-week team's assumed starter, not the target-game QB.
    q = pd.read_parquet(config.PROCESSED_DIR/"qb_ratings_cache.parquet")
    team = q.loc[q.row_type.eq("team")]
    lookup = q.loc[q.row_type.eq("qb")].set_index(["season","as_of_week","qb_id"])
    deltas,absolute,identities = {},{},{}
    for r in team.itertuples():
        identities[(r.season,r.as_of_week,r.team)]=r.assumed_qb_id
        key = (r.season,r.as_of_week,r.assumed_qb_id)
        if key in lookup.index:
            deltas[(r.season,r.as_of_week,r.team)] = float(lookup.loc[key,"qb_rating"]-r.team_qb_average)
            absolute[(r.season,r.as_of_week,r.team)] = float(lookup.loc[key,"qb_rating"])
    d["own_qb_delta"] = [deltas.get((r.season,r.week,r.team),0.) for r in d.itertuples()]
    d["own_qb_rating"] = [absolute.get((r.season,r.week,r.team),0.) for r in d.itertuples()]
    d["qb_id"]=[identities.get((r.season,r.week,r.team)) for r in d.itertuples()]
    from src.pbp_sim.context_sources import enrich
    d=enrich(d)
    d["sack_rate"]=d.sacks/d.observed_dropbacks
    d["int_rate"]=d.interceptions/d.observed_dropbacks
    return d.dropna(subset=FEATURES+OUTCOMES)


def fit(d, season, week):
    prior = d.loc[(d.season<season)|((d.season==season)&(d.week<week))]
    # Separate penalties and opportunity-weighted losses: a six-attempt game
    # must not outweigh a forty-attempt game when predicting per-play outcomes.
    scores={target:{a:[] for a in (1.,10.,100.,1000.,10000.,100000.)} for target in OUTCOMES}
    for year in range(2023,min(season,2026)):
        train,valid=prior.loc[prior.season<year],prior.loc[prior.season.eq(year)]
        if train.empty or valid.empty:continue
        recency=np.power(.75,year-1-train.season)
        scaler=StandardScaler().fit(train[FEATURES],sample_weight=recency)
        x,z=scaler.transform(train[FEATURES]),scaler.transform(valid[FEATURES])
        for target in OUTCOMES:
            for alpha in scores[target]:
                head=Ridge(alpha=alpha).fit(x,train[target],
                    sample_weight=recency*opportunities(train,target))
                loss=np.average((head.predict(z)-valid[target])**2,weights=opportunities(valid,target))
                scores[target][alpha].append(float(loss))
    scores={target:{a:float(np.mean(v)) for a,v in candidates.items() if v}
            for target,candidates in scores.items()}
    if any(not values for values in scores.values()):raise ValueError("No admissible shrinkage validation folds")
    alphas={target:min(values,key=values.get) for target,values in scores.items()}
    weights = np.where(prior.season.eq(season),3.,np.power(.75,season-1-prior.season))
    scaler=StandardScaler().fit(prior[FEATURES],sample_weight=weights)
    x=scaler.transform(prior[FEATURES])
    model=OutcomeHeads(scaler,[Ridge(alpha=alphas[target]).fit(x,prior[target],
                       sample_weight=weights*opportunities(prior,target)) for target in OUTCOMES])
    model.beta_league_features_ = prior[FEATURES].mean().to_dict()
    model.beta_league_outcomes_ = prior[OUTCOMES].mean().to_dict()
    model.beta_conversion_rates_={name:float(np.average(prior[col],weights=weights*prior[denom]))
        for name,col,denom in (("redzone","rz_td_rate","rz_opportunities"),("chains","chain_rate","chain_opportunities"))}
    return model,dict(alphas=alphas,validation_losses=scores,opportunity_weighted=True,
        tuning_seasons=list(range(2023,min(season,2026))),max_week=int(prior.loc[prior.season.eq(season),"week"].max())
        if prior.season.eq(season).any() else None)


def attach(pack, model, rows):
    """Attach observed-outcome estimates, never reference-model predictions."""
    import copy
    result = copy.deepcopy(pack)
    values = model.predict(rows[FEATURES])
    for (_,row),v in zip(rows.iterrows(),values):
        result["teams"][row.team]["qb_id"]=row.get("qb_id")
        result["teams"][row.team]["strength"] = dict(zip(OUTCOMES,map(float,v)))
        result["teams"][row.team]["strength_inputs"] = {k:float(row[k]) for k in FEATURES}
        result["teams"][row.team]["league_features"] = model.beta_league_features_
        result["teams"][row.team]["league_outcomes"] = model.beta_league_outcomes_
        result["teams"][row.team]["conversion_rates"] = model.beta_conversion_rates_
    return result

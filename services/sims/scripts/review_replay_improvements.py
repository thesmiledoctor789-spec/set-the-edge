"""Offline replay input audit. Reads trusted cached bundle; never writes DB/storage."""
import json
import pickle
from pathlib import Path
from unittest.mock import patch

from src import player_usage
from src.player_project import prepare_team
from src.prediction_log import kickoff_time

OUT = Path("generated-artifacts/replay-improvements")


def main():
    bundle = pickle.loads(Path("generated-artifacts/part-b/JAX_BAL/enriched_bundle.pickle").read_bytes())
    OUT.mkdir(parents=True, exist_ok=True)
    from src import simlab
    rows = []
    for team in ("CIN", "ATL"):
        game = next(g for g in bundle["fixtures"].itertuples()
                    if team in (g.home_team, g.away_team))
        inputs = simlab.default_inputs(bundle, game.game_id)
        kwargs = dict(season=bundle["season"], week=bundle["week"], team=team,
                      opponent=game.away_team if team == game.home_team else game.home_team,
                      qb_name=inputs["qbs"][team], cutoff=kickoff_time(game))
        with patch.object(player_usage, "individual_usage",
                          lambda p: p.drop(columns=["career_carries", "career_targets"])):
            before = prepare_team(bundle["players"], bundle["efficiency"], **kwargs)[0]
        after = prepare_team(bundle["players"], bundle["efficiency"], **kwargs)[0]
        for _, p in after.iterrows():
            old = before.loc[before.player_id.eq(p.player_id)].iloc[0]
            rows.append(dict(team=team, player=p.player_name, position=p.position,
                             career_carries=float(p.career_carries), career_targets=float(p.career_targets),
                             before_carry_share=float(old.carry_share), after_carry_share=float(p.carry_share),
                             before_target_share=float(old.target_share), after_target_share=float(p.target_share),
                             is_out=bool(p.is_out)))
    report = dict(season=bundle["season"], week=bundle["week"], scope="Offline, no writes or paid calls",
                  observed_career_start=2017, near_zero_career_carries=player_usage.NEAR_ZERO_CAREER_CARRIES,
                  players=rows)
    (OUT/"usage-report.json").write_text(json.dumps(report, indent=2, allow_nan=False))
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()

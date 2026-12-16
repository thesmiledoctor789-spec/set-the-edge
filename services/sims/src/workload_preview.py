"""Read-only workload split for the admin input editor.

Runs the same share preparation the sim uses, on the unsaved draft, so the
carries and targets each player ends up with are seen while editing. Nothing
here writes, simulates or changes a forecast.
"""
import threading
from collections import OrderedDict

from src import simlab
from src.player_usage import name_key

SKILL = ("QB", "RB", "WR", "TE")
_CACHE, _LOCK = OrderedDict(), threading.Lock()


def _prepare(bundle, game, team, opponent, qb, rows):
    """One exact preparation, cached by everything that can change it."""
    key = (bundle["bundle_id"], game.game_id, team, qb, tuple(sorted(
        (name_key(r["player_name"]), r["status"], r.get("tier", ""), float(r.get("share_multiplier", 1)),
         tuple(sorted((r.get("situational_shares") or {}).items()))) for r in rows)))
    with _LOCK:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return _CACHE[key]
    from src.odds import utc_now
    from src.player_project import prepare_team
    from src.prediction_log import kickoff_time
    from src.simlab_availability import parsed_overrides
    overrides = parsed_overrides(bundle, dict(players=[{k: v for k, v in r.items() if k != "situational_shares"}
                                                        for r in rows]))
    if rows:
        overrides["situational_shares"] = [r.get("situational_shares") or {} for r in rows]
    sink, players, error = [], None, None
    with simlab.INFERENCE_LOCK:
        try:
            players, _, _ = prepare_team(bundle["players"], bundle["efficiency"], season=bundle["season"],
                week=bundle["week"], team=team, opponent=opponent, qb_name=qb,
                cutoff=min(kickoff_time(game), utc_now()), overrides=overrides, allocation_sink=sink)
        except Exception as exc:  # shown beside the editor, never raised to it
            error = str(exc)
    value = (players, sink[0] if sink else None, error)
    with _LOCK:
        _CACHE[key] = value
        while len(_CACHE) > 64:
            _CACHE.popitem(last=False)
    return value


def team_preview(bundle, game, team, opponent, qb, rows, roster):
    rows = [r for r in rows if r.get("team") == team]
    neutral = [{**{k: v for k, v in r.items() if k != "situational_shares"}, "share_multiplier": 1} for r in rows]
    model, _, model_error = _prepare(bundle, game, team, opponent, qb, neutral)
    current, _, error = _prepare(bundle, game, team, opponent, qb, rows)
    if model is None or current is None:
        return dict(ok=False, error=model_error or error, players=[], groups=[])
    keys = model.player_name.map(name_key)
    people = []
    for person in roster.itertuples(index=False):
        unit = str(getattr(person, "display_unit", person.position))
        if unit not in SKILL:
            continue
        match = model.index[keys.eq(name_key(person.player_name))]
        if len(match) != 1:
            continue
        i = match[0]
        people.append(dict(player_name=person.player_name, unit=unit, out=bool(current.loc[i, "is_out"]),
            multiplier=float(current.loc[i, "share_multiplier"]),
            model_carries=float(model.loc[i, "carry_share"]), model_targets=float(model.loc[i, "target_share"]),
            carries=float(current.loc[i, "carry_share"]), targets=float(current.loc[i, "target_share"])))
    groups = []
    for unit in SKILL:
        members = [p for p in people if p["unit"] == unit]
        if not members:
            continue
        total = lambda field: sum(p[field] for p in members)
        # An increase bigger than the group holds leaves untouched teammates with nothing.
        emptied = [p["player_name"] for p in members if not p["out"] and p["multiplier"] == 1 and (
            (p["model_carries"] >= .01 and p["carries"] < .001) or (p["model_targets"] >= .01 and p["targets"] < .001))]
        groups.append(dict(unit=unit, carries=total("carries"), targets=total("targets"),
                           model_carries=total("model_carries"), model_targets=total("model_targets"),
                           emptied=emptied))
    return dict(ok=True, error=None, players=people, groups=groups)


def preview(bundle, game_id, inputs, roster_lookup):
    game = simlab.fixture(bundle, game_id)
    rows = list(inputs.get("players") or [])
    qbs = inputs.get("qbs") or {}
    if isinstance(qbs, list):
        qbs = {q.get("team"): q.get("player_name") or q.get("name") for q in qbs}
    if not all(qbs.get(team) for team in (game.away_team, game.home_team)):
        # "Model default" in the editor: the same starter a sim would use.
        qbs = {**simlab.default_inputs(bundle, game_id)["qbs"], **{t: q for t, q in qbs.items() if q}}
    teams = {}
    for team, opponent in ((game.away_team, game.home_team), (game.home_team, game.away_team)):
        try:
            teams[team] = team_preview(bundle, game, team, opponent, qbs.get(team), rows, roster_lookup(team))
        except Exception as exc:
            teams[team] = dict(ok=False, error=str(exc), players=[], groups=[])
    return dict(teams=teams, ok=all(t["ok"] for t in teams.values()))

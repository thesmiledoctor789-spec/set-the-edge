"""Read-only TD settlement from cached official play-by-play and snap evidence."""
from functools import lru_cache
import pandas as pd
from src.data_loader import cache_path
from src.td_scorers import settle


def grade(game, lean):
    if pd.isna(game.home_score) or pd.isna(game.away_score):
        return dict(result="",units=None,settlement_note="Awaiting final")
    path = cache_path("pbp",int(game.season))
    snaps_path = cache_path("snap_counts",int(game.season))
    if not path.exists() or not snaps_path.exists():
        return dict(result="",units=None,settlement_note="Refresh PBP and snaps before TD grading")
    pbp = pd.read_parquet(path,filters=[("game_id","==",game.game_id)],
        columns=["play_id","touchdown","td_player_id","two_point_attempt","play_type"])
    # Explicit name match to actual snap participation, not an assumption that
    # a zero-touch player did not play. Ambiguity leaves settlement pending.
    from src.player_usage import name_key
    snaps = pd.read_parquet(snaps_path)
    snaps = snaps.loc[snaps.game_id.eq(game.game_id)]
    matches = snaps.loc[snaps.player.map(name_key).eq(name_key(lean["player_name"]))]
    if len(matches) != 1:
        return dict(result="",units=None,settlement_note="Participation unresolved; review book settlement")
    cols = [c for c in ("offense_snaps","defense_snaps","st_snaps") if c in matches]
    played = bool(matches[cols].fillna(0).sum(axis=1).iloc[0]>0) if cols else None
    participants = {str(lean["player_id"])} if played else set() if played is False else None
    return settle(lean,pbp,participated=participants)

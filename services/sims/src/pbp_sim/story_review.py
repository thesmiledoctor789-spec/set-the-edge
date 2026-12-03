"""Presentation-only matchup pairing and roster checks; no fitted parameters."""
import numpy as np
from src import simlab

MIN_ABSENCE_SHARE = .15


def pairings(package, official, minimum=30):
    from src.pbp_sim.story_facts import catalog
    rows, _ = catalog(package, official, minimum, False)
    all_rows = package["facts"]
    pairs = []
    teams = {official["summary"][s+"_team"] for s in ("home", "away")}
    def league(label):
        data = [r for r in all_rows if r["label"] == label and r["sample_size"] > 0]
        return float(np.average([r["value"] for r in data],
                                weights=[r["sample_size"] for r in data])) if data else None
    for row in rows:
        label = row["label"]
        opponent = next(t for t in teams if t != row["team"])
        counterpart = None
        if " vs " in label:
            look = label.rsplit(" vs ", 1)[-1]
            counterpart = {"zone": "Zone Coverage", "man": "Man Coverage"}.get(look)
        elif label.startswith("Rushing YPC "):
            counterpart = label.replace("Rushing", "Allowed")
        if not counterpart:
            continue
        other = next((r for r in rows if r["team"] == opponent and r["label"] == counterpart), None)
        avg = league(label)
        if not other or avg is None or min(row["sample_size"], other["sample_size"]) < minimum:
            continue
        if " vs " in label:
            exposure = other["value"]
            rank = 1 + sum(r["value"] > exposure for r in all_rows if r["label"] == counterpart)
            tendency = f"{opponent} plays {look} on {exposure:.0%} of dropbacks (rank {rank})."
            trait = f"{row['subject']}: {label.lower()} {row['value']:.2f} (league {avg:.2f})"
        else:
            direction = label.split()[-1]
            exposure = other["sample_size"] / max(1, sum(r["sample_size"] for r in rows
                if r["team"] == opponent and r["label"].startswith("Allowed YPC ")))
            tendency = f"{opponent} allows {other['value']:.2f} yards per carry {direction}."
            trait = f"{row['team']} gains {row['value']:.2f} running {direction} (league {avg:.2f})"
        pairs.append(dict(row, display=f"{tendency} {trait}.",
                          source="nflverse"+(", owner coverage" if " vs " in label else ""),
                          seasons=row["seasons"]+("; defense 2026" if " vs " in label else ""),
                          small_sample=False, relevance=abs(row["value"]-avg)/max(abs(avg),.01)*exposure,
                          opponent_sample=other["sample_size"], league_reference=avg))
    pairs.sort(key=lambda r: -r["relevance"])
    chosen=[]; counts={}
    for row in pairs:
        identity=row.get("player_id") or row["team"]+"_run"
        if counts.get(identity,0)>=2: continue
        chosen.append(row); counts[identity]=counts.get(identity,0)+1
        if len(chosen)==6: break
    return rows, chosen


def roster_review(bundle, official, minimum=MIN_ABSENCE_SHARE):
    issues=[]; absences={}; sources=[]; status_mismatches=[]
    simulated={(p["team"],str(p["player_id"])):p for p in official["players"]}
    overrides={(r["team"],r["player_name"]):r["status"] for r in official["inputs"].get("players",[])}
    for side in ("home","away"):
        team=official["summary"][side+"_team"]
        roster=simlab.roster(bundle,team)
        ids=set(roster.player_id.astype(str))
        for p in official["players"]:
            if p["team"]==team and str(p["player_id"]) not in ids:
                issues.append(f"{team}: {p['player_name']} is not on the available roster.")
        absences[team]=[]
        for p in roster.to_dict("records"):
            status=overrides.get((team,p["player_name"]))
            out=status=="out" if status else bool(p["is_out"])
            player=simulated.get((team,str(p["player_id"])))
            if player is not None and bool(player["is_out"])!=out:
                status_mismatches.append(f"{team} {p['player_name']}: roster report says "
                    f"{'out' if out else 'in'}, official simulation says "
                    f"{'out' if player['is_out'] else 'in'}. "
                    f"Roster source: {p.get('availability_source','Unknown')}; "
                    f"player source: {player.get('availability_source','Unknown')}.")
                out=bool(player["is_out"])  # Describe this actual simulation, not another snapshot.
            sources.append(f"{team} {p['player_name']}: {p.get('availability_source','Unknown')}")
            if out and p["expected_snap_share"]>=minimum:
                injury=p.get("injury_status") or "roster reserve"
                absences[team].append(dict(name=p["player_name"],share=p["expected_snap_share"],
                    status="scenario out" if status=="out" else injury))
    return dict(absences=absences,issues=issues,status_mismatches=status_mismatches,sources=sources,minimum=minimum)

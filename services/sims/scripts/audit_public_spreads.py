"""Read exported production publications; never connect to or mutate a database."""
import json
from pathlib import Path
from src.official_public import evaluate


def main():
    root = Path("generated-artifacts/spread-audit")
    prior = {r["game_id"]: r for r in json.loads((root/"pre.json").read_text())}
    rows = json.loads((root/"latest.json").read_text())
    table = ["| Game | Stored pick | Market | Model | Value | Final (away–home) | Old ATS | New ATS |",
             "|---|---|---|---|---|---|---|---|"]
    changes = []
    for row in rows:
        p = row["payload"]
        source = prior[row["game_id"]]["payload"]
        new = evaluate(source, p["status"])
        x = new["picks"]["spread"]
        retained = source.get("locked_pick") or source["grade"]
        assert x["pick"] == retained["ats_pick"]
        edge = source.get("grade", {}).get("ats_edge")
        if edge is not None:
            assert abs(x["value"]-abs(edge)) < 1e-8
        delta = source["summary"]["projected_margin"] - (-x["line"] if x["team"]==source["home_team"] else x["line"])
        assert (x["team"]==source["home_team"]) == (delta >= 0)
        old = p["official"]["picks"]
        score = p["status"]
        table.append(f"| {row['game_id']} | {x['pick']} | {x['market_label']} | {x['model_label']} | "
                     f"{x['value']:.2f} | {score['away_score']}–{score['home_score']} | "
                     f"{old['spread']['result']} | {x['result']} |")
        for market in ("spread", "total", "winner"):
            if old[market]["result"] != new["picks"][market]["result"]:
                changes.append(f"{row['game_id']} {market}: {old[market]['result']} → {new['picks'][market]['result']}")
    report = "\n".join(table) + "\n\nGrade changes:\n\n" + "\n".join(changes)
    (root/"audit.md").write_text(report)
    print(report)


if __name__ == "__main__":
    main()

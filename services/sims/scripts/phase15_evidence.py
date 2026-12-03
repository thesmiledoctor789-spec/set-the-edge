"""Render read-only production evidence. No publish, locking, or DB mutations."""
import csv
import json
import pickle
from pathlib import Path
from src.props_records import published_rows
from src.props_report import settle
from src.recap import data,render
from src import simlab_store as store

ROOT=Path("generated-artifacts/phase15")
def read(name):
    return list(csv.DictReader((ROOT/name).open()))


def main():
    records=[json.loads(r["payload"]) for r in read("source-1.csv")]
    published=[json.loads(r["payload"]) for r in read("source-0.csv")]
    scores={r["game_id"]:r for r in read("source-3.csv")}
    b=pickle.loads(Path("generated-artifacts/urgent-tb-chi/2026_09_TB_CHI/package.pickle").read_bytes())["bundle"]
    schedule=b["schedules"].copy()
    for gid,score in scores.items():
        for field in ("home_score","away_score"):
            schedule.loc[schedule.game_id.eq(gid),field]=float(score[field])
    props=[]
    for p in published:
        game=schedule.loc[schedule.game_id.eq(p["game_id"])].iloc[0]
        rows=settle(published_rows(p),{},game)
        p["props"]=p["prop_record"]=rows
        props.extend(rows)
    payload=data(b,2026,9,"week",records=records,props=props,schedule=schedule)
    render(payload,ROOT/"graphics")
    (ROOT/"public-ledger.json").write_text(json.dumps(store.safe_json({"games":published})))
    print(json.dumps({"games":len(payload["games"]),"pending_games":payload["pending"],
                      "props":payload["totals"]["props"],"assets":len(list((ROOT/"graphics").glob("*.png")))}))


if __name__=="__main__":
    main()

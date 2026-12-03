"""Regenerate the private LV/SF draft from the published Week 9 model."""
import json
import pickle
import subprocess
from src.publish_model import load_model, publish_model
from src.simlab_market import refresh, quotes
from src import simlab
from src.pbp_sim.story_prepare import load, ROOT
from src.pbp_sim import story_runtime, story_thread, story_video


def main():
    b=load_model()
    assert (b["season"],b["week"])==(2026,9)
    result=refresh(b,reason="manual")
    print("MARKET_REFRESH",result,flush=True)
    manifest=publish_model(2026,9)
    print("MODEL_BUNDLE",json.dumps(manifest),flush=True)
    b=load_model()
    package=load()
    package["bundle"]=b  # Never publish the private frozen-engine package.
    gid="2026_09_LV_SF"
    inputs=simlab.default_inputs(b,gid)
    story=story_runtime.generate(package,gid,inputs)
    q=quotes(b,b["fixtures"].loc[b["fixtures"].game_id.eq(gid)]).iloc[0]
    story["market"]={k:story_thread.finite(q[v]) for k,v in
        dict(home_moneyline="consensus_home_moneyline",away_moneyline="consensus_away_moneyline",
             consensus_spread="consensus_spread",consensus_total="consensus_total").items()}
    cmc=next((p for p in story["official"]["players"] if p["player_name"]=="Christian McCaffrey"),None)
    scenario=story_runtime.scenario(package,story,cmc["player_id"]) if cmc else None
    story["verified_scenario"]=scenario
    posts=story_thread.draft(story,scenario=scenario)
    (ROOT/"LV_SF_story.pickle").write_bytes(pickle.dumps(story))
    (ROOT/"LV_SF_thread.txt").write_text("\n\n".join(f"{i+1}. {p['section']}\n{p['text']}" for i,p in enumerate(posts)))
    notes=dict(bundle=manifest,selection=story["selection"],roster=story["roster_review"],
               conditions=story["conditions"],facts=story["suggested"],warnings=story["warnings"],
               trace_limits="Separate punt distance/return and interception return yards are not logged. No fake zeroes or generic play-yard substitutions.",
               public_copy_posts=len(posts))
    (ROOT/"LV_SF_admin_notes.json").write_text(json.dumps(notes,indent=2,default=str))
    print("REVIEW",json.dumps(dict(facts=len(story["suggested"]),highlights=len(story["highlights"]),
        issues=story["roster_review"]["issues"],market=story["market"],conditions=story["conditions"])),flush=True)
    video=story_video.render(story,ROOT/"LV_SF_review.mp4")
    if video.suffix!=".mp4": raise RuntimeError("MP4 encoding failed")
    for i,seconds in enumerate((12,32,51),1):
        subprocess.run(["ffmpeg","-y","-loglevel","error","-ss",str(seconds),"-i",str(video),
                        "-frames:v","1",str(ROOT/f"LV_SF_review_still_{i}.png")],check=True)
    print("DONE",str(video),flush=True)


if __name__=="__main__":
    main()

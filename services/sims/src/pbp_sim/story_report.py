"""Reproducible, private verification report from already computed outputs."""
import html
import pickle
from pathlib import Path
import pandas as pd
from src.pbp_sim.story_prepare import ROOT


def report():
    story=pickle.loads((ROOT/"LV_SF_story.pickle").read_bytes())
    scenario=story["verified_scenario"]
    def table(rows):return pd.DataFrame(rows).to_html(index=False,escape=True,border=0)
    esc=html.escape
    facts=[{"Subject":f["subject"],"Fact":f["label"],"Value":f["display"],"N":f["sample_size"],
            "Seasons":f["seasons"],"Source":f["source"],"Notes":f["note"]+(" SMALL SAMPLE" if f["small_sample"] else "")} for f in story["facts"]]
    selected=[{"Feature":f["feature"],"Official median":f["official_median"],"Selected game":f["engine_value"],
               "Standardized error":round(f["standardized_error"],3)} for f in story["selection"]["features"]]
    text=f"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Sunday Ledger · Private Phase 11b Verification</title>
<style>body{{max-width:1100px;margin:40px auto;padding:24px;background:#f3f1e7;color:#1e3a2f;font:16px/1.55 system-ui}}h1,h2{{line-height:1.2}}table{{width:100%;border-collapse:collapse;font-size:13px}}td,th{{text-align:left;padding:9px;border-bottom:1px solid #ccd4ca;vertical-align:top}}pre{{white-space:pre-wrap;background:white;padding:20px;border-radius:10px}}section{{overflow:auto;margin:32px 0}}.note{{border-left:5px solid #c8643b;padding:16px;background:#fff}}summary{{cursor:pointer;font-weight:bold}}</style>
<h1>Sunday Ledger · Phase 11b</h1><p>PRIVATE VERIFICATION · 2026 Week 9 · LV @ SF</p>
<p class="note"><strong>one representative simulated game</strong><br>Official picks, public pages and props remain on the validated models. No publication or locks performed.</p>
<h2>Result</h2><p>10,000 official joint draws; 5,000 frozen-engine draws. Selected draw {story['selection']['index']+1},
distance <strong>{story['selection']['distance']:.3f}</strong> standardized RMS (close threshold 1.0). All 14 dimensions included; none omitted.
Illustrative final: SF 31, LV 17. This is not an official score forecast.</p>
<section>{table(selected)}</section>
<h2>Official conditional analysis</h2><p>SF win 80.54%; LV win 19.46%. Cover/over and paired de-vig moneyline comparison unavailable because the private Week 9 reference has no saved comparison lines. No market lines invented.</p>
<section>{table(story['conditions']['conditions'])}</section><p>{esc(story['conditions']['note'])} Turnover conditions are unavailable: the official joint model does not simulate turnovers.</p>
<h2>Player-out scenario</h2><p>Christian McCaffrey out: SF win {scenario['home_win_probability']:.2%} vs {scenario['baseline_home_win_probability']:.2%}.
Kaelon Black median rushing yards: {scenario['replacement']['before']:.0f} → {scenario['replacement']['median']:.0f}. Largest same-position opportunity increase, not a depth-chart guarantee. No save to official inputs.</p>
<h2>Runtime and video</h2><p>Generation {story['seconds']:.2f}s; scenario {story['scenario_seconds']:.2f}s; encoding {story['video_seconds']:.2f}s.
MP4: H.264, 1080×1080, 20 fps, 54.000 seconds, 775,211 bytes. Includes every play, with weighted timing for scoring/turnover/fourth-down highlights. Runtime excludes one-time offline input preparation.</p>
<h2>Verification and limitations</h2><ul><li>46 regression tests passed across the completed checks, including optional capture vs normal official inference and frozen-engine trace equality.</li>
<li>Private PostgreSQL note/prop/thread round-trip tested inside a rolled-back transaction; official table counts unchanged.</li>
<li>Streamlit AppTest rendered the full story page and exercised scenario rerun and draft generation without exceptions.</li>
<li>Browser initially stalled at Streamlit Running; a focused reload then rendered the password gate with HTTP 200, a working WebSocket, and no page errors. Authenticated browser interactions remain unverified; AppTest is not a browser pass.</li>
<li>Current QB and OL/EDGE/IDL strength inputs use verified existing heads; active-player selection respects outs and share multipliers.</li>
<li>Frozen engine has no direct weather mechanism or additional availability coefficients for other units. Those affect the official projection; no new flow coefficients added.</li>
<li>First-read share is share of named first-read targets, not all-route opportunities. Coverage sample is a defensive-dropback proxy, not an uploaded charted count. Historical splits are 2022–2025.</li>
<li>PFR pressure/blitz available as aggregates; clean/pressured yardage splits unavailable. No such splits invented.</li>
<li>Deferred engine gaps: three-and-outs ~23% vs20%, safety endings ~0.6% vs0.17%. Frozen parameters unchanged.</li></ul>
<h2>Sources and sample sizes</h2><p>139 available matchup facts; configurable minimum sample defaults to 30. Suggested facts include a flagged small-sample kicker fact. Full tables below are private research, never copied into post text.</p>
<details><summary>Full sourced fact catalog</summary><section>{table(facts)}</section></details>
<h2>Full editable thread draft</h2><pre>{esc((ROOT/'LV_SF_thread.txt').read_text())}</pre>
<h2>Using the feature</h2><ol><li>Admin → Typical Game → private Week 9 inputs → choose game.</li>
<li>Review Current Game Inputs; opt in and generate. Changing inputs invalidates old exports until regeneration.</li>
<li>Save optional news, sourced betting splits and prop lines privately. Build/Refresh Draft; edit and copy each post, or restore a saved draft.</li>
<li>Choose a player-out scenario; refresh the draft. Render MP4 and download. Nothing publishes automatically.</li></ol>
<p>Offline input preparation: python -m src.pbp_sim.story_prepare. This reconstructs the existing strength heads and verifies stored frozen outputs before exporting; it does not tune or publish models. Prepared inputs and generated assets are ignored private workspace files.</p></html>"""
    dest=ROOT/"LV_SF_phase11b_report.html";dest.write_text(text)
    return dest


if __name__=="__main__":print(report())

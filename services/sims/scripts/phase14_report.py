"""Render the private verification JSON as a self-contained, downloadable report."""
import html
import json
from pathlib import Path


def table(rows, columns):
    def cell(value):
        if value is None:
            return "—"
        if isinstance(value,float):
            return f"{value:.4f}"
        return html.escape(str(value))
    return "<table><thead><tr>"+"".join("<th>"+html.escape(c)+"</th>" for c in columns)+"</tr></thead><tbody>"+"".join(
        "<tr>"+"".join("<td>"+cell(r.get(c))+"</td>" for c in columns)+"</tr>" for r in rows)+"</tbody></table>"


def main():
    root=Path("generated-artifacts/phase14")
    parts=["<h1>Phase 14 private verification</h1><p>Past-only 2026 Week 9 inputs. No locks, production simulations or public snapshots were changed. Official TD probabilities use 10,000 draws; ordered engine frequencies use 10,000 draws. Kit pool cap: 20,000. Replay scorers are not picks.</p>"]
    for gid in ("2026_09_BUF_MIN","2026_09_TB_CHI"):
        r=json.loads((root/(gid+".json")).read_text())
        s=r["selection"]
        parts.append(f"<h2>{gid}</h2><p>Qualified: {s['projection_qualified']}; candidates {s['total_candidates']}; sane {s['total_sanity_passed']}; distance {s['distance']:.6f}.</p>")
        people=[]
        for p in r["usage"]:
            people.append(dict(player=p["after"]["player_name"],
                carries_before=p["before"]["rush_attempts_median"],carries_after=p["after"]["rush_attempts_median"],
                targets_before=p["before"]["targets_median"],targets_after=p["after"]["targets_median"],
                snap_share_proxy=p["after"]["snap_share_proxy"],inside5_share=p["after"]["inside5_carries_share"]))
        if people:
            parts.append(table(people,list(people[0])))
        parts.append("<h3>Kit vs projection</h3>"+table(s["features"],
            ["feature","official_median","engine_value","deviation","tolerance","within_tolerance"]))
        parts.append("<h3>TD probabilities</h3>"+table(r["td_scorers"]["probabilities"],
            ["category","player_name","team","probability"]))
        parts.append("<p>Other / no TD: "+html.escape(str(r["td_scorers"]["other"]))+"</p>")
        parts.append("<h3>TD odds ranking</h3><p>BUF/MIN: live pull, 8 credits. TB/CHI: archived anytime prices only; unavailable markets are not invented. One-sided prices are not described as de-vigged.</p>"+table(r.get("td_leans",[]),
            ["category","player_name","book","price","probability","implied_probability","edge","ev","qualified","source","timestamp"]))
    sea=json.loads((root/"sea-roles.json").read_text())
    parts.append("<h2>SEA observed short-yardage roles</h2><p>Before: overall carry share (not a situational model). After: learned personal short-yardage weight, before active-lineup normalization. Availability and QB review still apply.</p>"+table(sea,list(sea[0])))
    (root/"report.html").write_text("<!doctype html><meta charset='utf-8'><title>Phase 14 verification</title><style>body{font:15px system-ui;margin:40px;color:#18363a;background:#f6f7f1}table{border-collapse:collapse;width:100%;margin:16px 0;font-size:12px}th,td{border:1px solid #ccd8d0;padding:7px;text-align:left}th{background:#dce9df}h2{margin-top:42px}p{max-width:1000px}</style>"+"".join(parts))


if __name__=="__main__":
    main()

"""Render the read-only exported production audit, without connecting to a database."""
import csv
import html
from pathlib import Path

ROOT = Path("generated-artifacts/audits")


def table(rows):
    keys = list(rows[0]) if rows else []
    def esc(value):
        return html.escape(str(value or ""))
    return "<table><thead><tr>"+"".join(f"<th>{esc(k)}</th>" for k in keys)+"</tr></thead><tbody>"+"".join(
        "<tr>"+"".join(f"<td>{esc(row[k])}</td>" for k in keys)+"</tr>" for row in rows)+"</tbody></table>"


def main():
    with (ROOT/"week9-10-quote-audit.csv").open() as file:
        rows = list(csv.DictReader(file))
    for row in rows:
        flags = []
        if row["distance"] and float(row["distance"]) > (.5 if row["market"] == "Spread" else 1):
            flags.append("OUTLIER")
        if not row["age_minutes_at_first_publication"]:
            flags.append("AGE UNKNOWN")
        elif float(row["age_minutes_at_first_publication"]) > 30:
            flags.append("STALE")
        row["audit_status"] = " / ".join(flags) or "Within new limits"
    with (ROOT/"week9-10-official-grading-lines.csv").open() as file:
        official = list(csv.DictReader(file))
    stale = sum("STALE" in r["audit_status"] for r in rows)
    outliers = sum("OUTLIER" in r["audit_status"] for r in rows)
    content = f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>Sunday Ledger — retained publication audit</title>
<style>body{{font:15px/1.5 system-ui;margin:40px;color:#20382c;max-width:1500px}}h1,h2{{font-family:Georgia}}
table{{border-collapse:collapse;width:100%;font-size:12px;margin:20px 0}}td,th{{border:1px solid #d3ddd2;padding:8px;text-align:left}}th{{background:#edf2e8}}
.scroll{{overflow:auto}}.notice{{padding:20px;background:#f7f0dc}}li{{margin:8px 0}}</style>
<h1>Week 9–10 retained publication audit</h1><p>Production read-only audit, November 11, 2026. No publication, pick, grade or record was changed.</p>
<div class="notice"><b>Scope:</b> 422 retained Week 9 versions across 15 games; no Week 10 public versions were present.
The first table deduplicates identical game/market/line/book/quote-pull evidence, rather than treating repeated versions as new bets.
It contains {len(rows)} distinct offers: {outliers} exceeds the distance limit and {stale} were older than 30 minutes when first publicly visible.
The outlier is also stale.</div>
<h2>Confirmed best-line outlier</h2><p><b>DAL @ IND: IND +5.5, DraftKings, versus IND +4.5 consensus; source age 75.47 minutes.</b>
This was a displayed best-line lean. The retained official grade also uses IND +5.5, but its separate source is a November 4 saved-consensus fallback,
not proof that the DraftKings best quote determined that grading entry. Record treatment remains the owner's decision.</p>
<h2>Method and limits</h2><ul><li>Distance limits: spreads 0.5 points, totals 1.0 point; inclusive boundaries pass.</li>
<li>Consensus is the median of retained same-side book quotes from the latest captured pull available by the first publication time.
It is not today's line and not an external reconstruction of uncaptured live market moves.</li>
<li>Quote age uses the sportsbook source-update timestamp, not pull time. First-publication timestamps are database insertion times, in UTC.</li>
<li>Previously published grading entries are distinct from displayed best-line leans. Older entries can legitimately differ after market movement.
The second table retains their exact source labels. A November 4 fallback cannot be audited as a named sportsbook quote when no book/age was retained.</li>
<li>WAS @ NYG and CAR @ NO were not found among Week 10 public versions. Their reported current-card examples are covered by the new filters,
not represented here as past public wagers.</li></ul>
<h2>All distinct published spread/total best-line offers</h2><div class="scroll">{table(rows)}</div>
<h2>Latest retained official grading lines and source labels</h2><p>Home-positive columns use the stored margin convention, not a betting handicap.
Blank book/source age is unknown, not assumed fresh. Saved-consensus fallbacks must not be called confirmed outlier sportsbook entries.</p>
<div class="scroll">{table(official)}</div>
<h2>Record review</h2><p>No automatic exclusions, line replacements or regrading have been applied.
The confirmed displayed outlier and the older saved-consensus grading fallbacks are separate issues for the owner to review.</p></html>"""
    (ROOT/"publication-audit.html").write_text(content)
    print(f"{len(rows)} offers; {outliers} outliers; {stale} stale; HTML report saved")


if __name__ == "__main__":
    main()

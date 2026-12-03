"""Fetch every page of the official in-season signing/release/waiver ledger."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin
import re
import time
import requests
import pandas as pd
from html import unescape
from src.player_usage import name_key

OUT = Path("generated-artifacts/trade-research")


def fetch(source):
    url = source
    seen, rows = set(), []
    session = requests.Session()
    while url:
        if url in seen or len(seen) >= 100:
            raise ValueError("Transaction pagination repeated or exceeded safety bound")
        seen.add(url)
        response = session.get(url, timeout=45)
        response.raise_for_status()
        start = response.text.find('class="nfl-c-transactions-report"')
        table = re.search(r"<table\b[^>]*>(.*?)</table>", response.text[start:], re.S)
        if start < 0 or table is None:
            raise ValueError("Transaction table absent: " + source)
        text = lambda value: unescape(re.sub(r"<[^>]+>", "", value)).strip()
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table[1], re.S):
            cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S)
            if not cells:
                continue
            if len(cells) != 6:
                raise ValueError("Unexpected transaction schema")
            def team(cell):
                match = re.search(r"/logos/([A-Z]+)", str(cell))
                return match[1] if match else ""
            date = "2026-" + text(cells[2]).replace("/", "-")
            if "2026-09-09" <= date <= "2026-11-10":
                rows.append(dict(date=date, player=text(cells[3]),
                    source_position=text(cells[4]), old_team=team(cells[0]),
                    new_team=team(cells[1]), transaction=text(cells[5]),
                    source=url))
        next_page = re.search(r'<a\b[^>]*class="[^"]*nfl-o-table-pagination__next[^"]*"[^>]*>', response.text)
        href = re.search(r'href="([^"]+)"', next_page[0]) if next_page else None
        url = urljoin(url, unescape(href[1])) if href else None
        time.sleep(.15)
    print(source, len(seen), "pages", len(rows), "rows", flush=True)
    return rows


def main():
    urls = [f"https://www.nfl.com/transactions/league/{kind}/2026/{month}"
            for month in (9, 10, 11) for kind in ("signings", "waivers", "terminations")]
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = [r for batch in pool.map(fetch, urls) for r in batch]
    raw = pd.DataFrame(rows).drop_duplicates(["date", "player", "old_team", "new_team", "transaction"])
    roster = pd.read_parquet("data/raw/rosters_2026.parquet")
    identities = {}
    for p in roster.dropna(subset=["gsis_id"]).to_dict("records"):
        for field in ("full_name", "football_name"):
            key = name_key(p.get(field, ""))
            identities.setdefault(key, {})[p["gsis_id"]] = p
    mapped = []
    for r in raw.to_dict("records"):
        matches = identities.get(name_key(r["player"]), {})
        p = next(iter(matches.values())) if len(matches) == 1 else {}
        position = p.get("position") or r["source_position"] or "UNRESOLVED"
        mapped.append({**r, "position": position, "player_id": p.get("gsis_id", ""),
                       "roster_team": p.get("team", ""), "roster_status": p.get("status", ""),
                       "identity_status": "matched" if p else "needs review"})
    data = pd.DataFrame(mapped)
    data.to_csv(OUT / "2026-all-transactions.csv", index=False)
    scoped = data.loc[data.position.isin(["QB", "RB", "FB", "WR", "TE", "UNRESOLVED"])]
    scoped.sort_values(["date", "player"]).to_csv(OUT / "2026-transactions.csv", index=False)
    print("Skill/QB and unresolved:", len(scoped), "unresolved:", scoped.player_id.eq("").sum())


if __name__ == "__main__":
    main()

"""Local development fakes. Active only when LEDGER_DEV_FAKES=1, never in a deployment.

Replaces the two things a laptop or cloud sandbox cannot reach: Replit Object
Storage (a local folder instead) and The Odds API (lines taken from the nflverse
schedule file). Everything else runs for real: the model, the database, the job
queue, the worker and the admin API. See scripts/dev/README.md.
"""
import os

if os.getenv("LEDGER_DEV_FAKES") == "1" and os.getenv("REPLIT_DEPLOYMENT") != "1":
    import importlib.abc
    import importlib.util
    import sys
    from pathlib import Path

    STORE = Path(os.getenv("LEDGER_DEV_STORE", "/tmp/ledger-dev-store"))

    class Client:
        """Folder-backed stand-in for replit.object_storage.Client."""
        def _path(self, key):
            path = (STORE / key).resolve()
            if STORE.resolve() not in path.parents:
                raise ValueError("Invalid object key")
            return path

        def exists(self, key):
            return self._path(key).is_file()

        def upload_from_bytes(self, key, data):
            path = self._path(key)
            path.parent.mkdir(parents=True, exist_ok=True)
            temp = path.with_name(path.name + ".tmp")
            temp.write_bytes(data)
            temp.replace(path)

        def upload_from_text(self, key, text):
            self.upload_from_bytes(key, text.encode())

        def upload_from_filename(self, key, filename):
            self.upload_from_bytes(key, Path(filename).read_bytes())

        def download_as_bytes(self, key):
            return self._path(key).read_bytes()

        def download_as_text(self, key):
            return self._path(key).read_text()

        def download_to_filename(self, key, filename):
            Path(filename).write_bytes(self._path(key).read_bytes())

    import replit.object_storage as storage
    storage.Client = Client

    def fake_odds(path, params):
        """The Odds API response shape, with lines from the nflverse schedule file."""
        import pandas as pd
        from datetime import datetime, timezone
        from src import config
        from src.data_loader import load_dataset
        from src.prediction_log import kickoff_time
        from src.simlab_market_data import TEAM_NAMES
        headers = {"x-requests-remaining": "5000", "x-requests-last": "3"}
        if path == "sports/":
            return [], headers, None
        if "/events/" in path and path.endswith("/odds/"):
            return {"id": path.split("/events/")[1].split("/")[0], "bookmakers": []}, headers, None
        if path.endswith("/events/"):
            return [], headers, None
        full = {}
        for name, code in TEAM_NAMES.items():
            full.setdefault(code, name)
        now = datetime.now(timezone.utc)
        stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        events = []
        for g in load_dataset("schedules", config.CURRENT_SEASON).to_pandas().itertuples():
            ko = kickoff_time(g)
            if ko is None or ko <= now or pd.isna(g.spread_line) or pd.isna(g.total_line):
                continue
            home = full.get(config.TEAM_ALIASES.get(g.home_team, g.home_team))
            away = full.get(config.TEAM_ALIASES.get(g.away_team, g.away_team))
            if not home or not away:
                continue
            spread, total = float(g.spread_line), float(g.total_line)  # schedule: positive = home favored
            money = lambda v, d: int(v) if pd.notna(v) else d
            books = [dict(key=book, title=book, last_update=stamp, markets=[
                dict(key="spreads", last_update=stamp, outcomes=[
                    dict(name=home, price=-110, point=-(spread + shift)), dict(name=away, price=-110, point=spread + shift)]),
                dict(key="totals", last_update=stamp, outcomes=[
                    dict(name="Over", price=-110, point=total), dict(name="Under", price=-110, point=total)]),
                dict(key="h2h", last_update=stamp, outcomes=[
                    dict(name=home, price=money(g.home_moneyline, -120)), dict(name=away, price=money(g.away_moneyline, 100))])])
                for book, shift in (("draftkings", 0.), ("fanduel", 0.))]
            events.append(dict(id="dev-" + g.game_id, sport_key="americanfootball_nfl",
                               commence_time=ko.strftime("%Y-%m-%dT%H:%M:%SZ"), home_team=home, away_team=away,
                               bookmakers=books))
        return events, headers, None

    class _PatchMarket(importlib.abc.MetaPathFinder):
        """Swap the network function in right after src.simlab_market is imported."""
        def find_spec(self, name, path=None, target=None):
            if name != "src.simlab_market":
                return None
            sys.meta_path.remove(self)
            try:
                spec = importlib.util.find_spec(name)
            finally:
                sys.meta_path.insert(0, self)
            if spec is None or spec.loader is None:
                return None
            loader = spec.loader
            original = loader.exec_module

            def exec_module(module):
                original(module)
                module._request = fake_odds
            loader.exec_module = exec_module
            return spec

    sys.meta_path.insert(0, _PatchMarket())

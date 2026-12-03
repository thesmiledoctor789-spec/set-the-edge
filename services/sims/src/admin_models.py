"""One in-memory bundle, pointer-only polling, atomic replacement on publication."""
import logging
import threading
import time

LOG = logging.getLogger(__name__)


class ModelCache:
    def __init__(self):
        self.bundle = None
        self.rosters = {}
        self.defaults = {}
        self.views = {}
        self.error = "Loading published model bundle"
        self.loaded_at = None
        self.stop = threading.Event()
        self.load_lock = threading.Lock()

    def reload(self):
        from src.publish_model import load_cached_model
        from src import simlab
        with self.load_lock:
            b = load_cached_model()
            if self.bundle and b["bundle_id"] == self.bundle["bundle_id"]:
                return False
            rosters, defaults = {}, {}
            # Weather/source I/O occurs once on bundle load, never on a page request.
            for game in b["fixtures"].itertuples():
                for team in (game.away_team, game.home_team):
                    if team not in rosters:
                        rosters[team] = simlab.roster(b, team)
                defaults[game.game_id] = simlab.default_inputs(b, game.game_id)
            self.views[b["bundle_id"]] = (rosters, defaults)
            # Publish the complete matching display view before switching bundles.
            self.rosters, self.defaults, self.bundle = rosters, defaults, b
            while len(self.views) > 3:
                self.views.pop(next(iter(self.views)))
            self.loaded_at, self.error = time.time(), None
        return True

    def start(self):
        def loop():
            while not self.stop.is_set():
                try:
                    self.reload()
                except Exception as exc:
                    self.error = "Published model unavailable; check bundle/runtime configuration."
                    LOG.warning("Admin bundle reload failed (%s)", type(exc).__name__)
                self.stop.wait(15)
        self.thread = threading.Thread(target=loop, name="admin-bundle", daemon=True)
        self.thread.start()

    def get(self):
        if self.bundle is None:
            raise ValueError(self.error or "Model bundle is loading")
        return self.bundle

    def roster(self, b, team):
        return self.views[b["bundle_id"]][0][team]

    def inputs(self, b, gid):
        return self.views[b["bundle_id"]][1][gid]

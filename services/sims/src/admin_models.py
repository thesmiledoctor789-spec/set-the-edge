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
        self.key_locks = {}

    def reload(self):
        from src.publish_model import load_cached_model
        from src import simlab
        with self.load_lock:
            b = load_cached_model()
            if self.bundle and b["bundle_id"] == self.bundle["bundle_id"]:
                return False
            if self.bundle is not None:
                # Replacing a live bundle: the old one keeps serving, so build the
                # complete matching views first and switch only if all of it works.
                rosters, defaults = {}, {}
                for game in b["fixtures"].itertuples():
                    for team in (game.away_team, game.home_team):
                        if team not in rosters:
                            rosters[team] = simlab.roster(b, team)
                    defaults[game.game_id] = simlab.default_inputs(b, game.game_id)
                self.views[b["bundle_id"]] = (rosters, defaults)
                self._publish(b)
                return True
            # First load after a restart: nothing is serving yet, and building
            # every roster and every game's default inputs first kept all admin
            # pages waiting. Go live now; views are built when a page asks, and
            # a background pass fills in the rest.
            self.views[b["bundle_id"]] = ({}, {})
            self._publish(b)
        self.warm_thread = threading.Thread(target=self.warm, args=(b,), name="admin-bundle-warm", daemon=True)
        self.warm_thread.start()
        return True

    def _publish(self, b):
        self.rosters, self.defaults = self.views[b["bundle_id"]]
        self.bundle = b
        while len(self.views) > 3:
            self.views.pop(next(iter(self.views)))
        self.loaded_at, self.error = time.time(), None

    def warm(self, b):
        for game in b["fixtures"].itertuples():
            if b["bundle_id"] not in self.views:
                return
            try:
                for team in (game.away_team, game.home_team):
                    self.roster(b, team)
                self.inputs(b, game.game_id)
            except Exception as exc:
                LOG.warning("Admin view warm-up skipped %s (%s)", game.game_id, type(exc).__name__)

    def _view(self, b, index, key, build):
        store = self.views[b["bundle_id"]][index]
        if key not in store:
            # One builder per roster or game; a second caller waits for the first.
            with self.key_locks.setdefault((b["bundle_id"], index, key), threading.Lock()):
                if key not in store:
                    store[key] = build()
        return store[key]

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
        from src import simlab
        return self._view(b, 0, team, lambda: simlab.roster(b, team))

    def inputs(self, b, gid):
        from src import simlab
        return self._view(b, 1, gid, lambda: simlab.default_inputs(b, gid))

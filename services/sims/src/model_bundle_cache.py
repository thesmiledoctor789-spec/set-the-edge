"""Single-flight latest-bundle cache for long-lived, read-only background readers.

Jobs and retained-run replay deliberately use fresh loaders, not this cache.
There is no historical model cache: in-flight readers own any old references.
"""
import threading


class ModelBundleCache:
    def __init__(self):
        self._lock = threading.Lock()
        self._bundle = None

    def get(self):
        from src.publish_model import model_manifest, _load_model_manifest
        # Read the pointer inside the lock, so a delayed caller cannot replace a
        # newer model using a pointer it fetched before another caller's reload.
        with self._lock:
            manifest = model_manifest()
            if self._bundle is None or self._bundle["bundle_id"] != manifest["sha256"]:
                bundle = _load_model_manifest(manifest)
                # Failed downloads/validation never replace a good generation.
                self._bundle = bundle
            # A kickoff moved since this generation loaded (a flex found by a
            # later lines pull) applies without waiting for a new bundle.
            from src.kickoff_corrections import apply_bundle
            return apply_bundle(self._bundle)


latest = ModelBundleCache()

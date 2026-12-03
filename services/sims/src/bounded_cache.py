"""Insertion-ordered, expiring cache for display values, not inference inputs."""
import time
import json
from collections import OrderedDict


class DisplayCache(OrderedDict):
    def __init__(self, max_entries=64, max_age=300, max_bytes=32*1024*1024):
        super().__init__()
        self.max_entries, self.max_age = max_entries, max_age
        self.max_bytes = max_bytes
        self.sizes = {}

    def __delitem__(self, key):
        super().__delitem__(key)
        self.sizes.pop(key, None)

    def clear(self):
        super().clear()
        self.sizes.clear()

    def popitem(self, last=True):
        key, value = super().popitem(last=last)
        self.sizes.pop(key, None)
        return key, value

    def prune(self):
        now = time.monotonic()
        for key, (created, _) in list(self.items()):
            if now-created > self.max_age:
                del self[key]

    def get(self, key, default=None):
        self.prune()
        return super().get(key, default)

    def __setitem__(self, key, value):
        self.prune()
        size = len(json.dumps(value, default=str).encode("utf-8"))
        if size > self.max_bytes:
            if key in self:
                del self[key]
            return  # Return the view to its caller, never retain huge draws.
        super().__setitem__(key, value)
        self.sizes[key] = size
        self.move_to_end(key)
        while len(self) > self.max_entries or sum(self.sizes.values()) > self.max_bytes:
            self.popitem(last=False)

"""Return unused Python/native heaps; never evict live models or fitted caches."""
import ctypes
import gc
import logging
import os
import sys
from src.workflow_memory import tree_rss_mib


def release_unused():
    before = tree_rss_mib(os.getpid())
    gc.collect()
    # glibc can retain freed large pandas/JSON buffers for days in a long-lived
    # threaded API. This releases only allocator-free pages, never live objects.
    if sys.platform.startswith("linux"):
        trim = getattr(ctypes.CDLL(None), "malloc_trim", None)
        if trim is not None:
            trim.argtypes, trim.restype = [ctypes.c_size_t], ctypes.c_int
            trim(0)
    after = tree_rss_mib(os.getpid())
    logging.getLogger(__name__).info("Unused heap release: %.1f -> %.1f MiB process-tree RSS", before, after)
    return dict(before_mib=round(before, 1), after_mib=round(after, 1))

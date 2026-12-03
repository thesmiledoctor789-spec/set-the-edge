"""Read-only, isolated before/after bundle reload + job-load memory benchmark.

Run each mode in a fresh process, against the same local trusted bucket download:
  python -m scripts.measure_model_memory --mode baseline --bundle-dir generated-artifacts/model-memory
  python -m scripts.measure_model_memory --mode shared --bundle-dir generated-artifacts/model-memory

No fits, inference, paid calls, database writes, publication or storage writes.
The child exercises only a job's model-load phase, not full fit/render capacity.
Baseline retains admin and publication models; excludes the optional market loop
to bound workspace pressure. Its measured memory saving is conservative.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
import os
from pathlib import Path
import pickle
import resource
import subprocess
import sys
import threading
import time


def run(args):
    from src import publish_model
    from src.model_bundle_cache import ModelBundleCache
    from src.workflow_memory import tree_rss_mib
    directory = Path(args.bundle_dir)
    manifest = json.loads((directory / "manifest.json").read_text())
    path = directory / "bundle.pkl.gz"
    initial_directory = Path(args.initial_bundle_dir) if args.initial_bundle_dir else directory
    initial_manifest = json.loads((initial_directory / "manifest.json").read_text())
    loads = 0

    def fresh():
        nonlocal loads
        loads += 1
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != manifest["sha256"]:
            raise ValueError("Local model checksum mismatch")
        b = (pickle.loads(gzip.decompress(raw)) if args.mode == "baseline"
             else publish_model._decode_bundle(raw))
        b["bundle_id"] = manifest["sha256"]
        return b

    if args.child:
        print("ready", flush=True)
        sys.stdin.readline()
        b = fresh()
        print(json.dumps({"bundle_id": b["bundle_id"],
                          "high_water_mib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024}), flush=True)
        # Keep the job model live through the parent's final sample.
        sys.stdin.readline()
        return

    # Replace bucket I/O only, keeping the actual shared reader/locking code.
    publish_model.model_manifest = lambda: dict(manifest)
    publish_model._load_model_manifest = lambda _: fresh()
    cache = ModelBundleCache()
    reader = fresh if args.mode == "baseline" else cache.get
    target_manifest, target_path = manifest, path
    manifest, path = initial_manifest, initial_directory / "bundle.pkl.gz"
    admin = reader()
    publication = reader()
    resident = tree_rss_mib(os.getpid())
    manifest, path = target_manifest, target_path
    child = subprocess.Popen([sys.executable, "-u", "-m", "scripts.measure_model_memory",
                              "--mode", args.mode, "--bundle-dir", str(directory), "--child"],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    stop = threading.Event()
    peak = [resident]

    def sample():
        while not stop.is_set():
            peak[0] = max(peak[0], tree_rss_mib(os.getpid()))
            stop.wait(.05)

    sampler = threading.Thread(target=sample, daemon=True)
    sampler.start()
    started = time.monotonic()
    try:
        if child.stdout.readline().strip() != "ready":
            raise RuntimeError("Benchmark job did not start")
        barrier = threading.Barrier(3)

        def admin_reload():
            barrier.wait(timeout=60)
            # Old admin already avoided unchanged loads; new admin shares cache.
            if args.mode == "baseline":
                return admin if admin["bundle_id"] == manifest["sha256"] else fresh()
            return cache.get()

        def publication_reload():
            barrier.wait(timeout=60)
            return reader()

        with ThreadPoolExecutor(max_workers=2) as pool:
            admin_future = pool.submit(admin_reload)
            publication_future = pool.submit(publication_reload)
            child.stdin.write("load\n")
            child.stdin.flush()
            barrier.wait(timeout=60)
            admin = admin_future.result(timeout=120)
            publication = publication_future.result(timeout=120)
            job = json.loads(child.stdout.readline())
        peak[0] = max(peak[0], tree_rss_mib(os.getpid()))
        print(json.dumps({
            "mode": args.mode, "bundle_id": manifest["sha256"],
            "initial_bundle_id": initial_manifest["sha256"],
            "compressed_bytes": path.stat().st_size, "parent_deserializations": loads,
            "warm_parent_rss_mib": round(resident, 1),
            "concurrent_service_tree_peak_mib": round(peak[0], 1),
            "parent_high_water_mib": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
            "child_high_water_mib": round(job["high_water_mib"], 1),
            "overlap_seconds": round(time.monotonic() - started, 2),
            "shared_reader_identity": admin is publication,
            "job_bundle_identity_matches": job["bundle_id"] == admin["bundle_id"],
            "sample_interval_seconds": .05,
            "workload": "Publication/admin reload concurrent with isolated job model-load phase; optional market reader excluded",
        }), flush=True)
    finally:
        stop.set()
        sampler.join(timeout=2)
        if child.poll() is None:
            child.stdin.write("exit\n")
            child.stdin.flush()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("baseline", "shared"), required=True)
    parser.add_argument("--bundle-dir", required=True)
    parser.add_argument("--initial-bundle-dir", help="Optional different trusted bundle to warm before a pointer change")
    parser.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    run(parser.parse_args())

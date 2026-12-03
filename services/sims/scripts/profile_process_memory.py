"""Bounded read-only workspace profile; no model loads or synthetic production jobs."""
import argparse
import json
import time
from pathlib import Path
from src.process_monitor import sample


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--interval", type=float, default=5)
    parser.add_argument("--output", default="generated-artifacts/process-memory.jsonl")
    args = parser.parse_args()
    if not 1 <= args.seconds <= 3600 or not 0.1 <= args.interval <= 60:
        parser.error("Use 1–3600 seconds and a 0.1–60 second interval")
    path = Path(args.output)
    path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic()+args.seconds
    with path.open("w") as file:
        while True:
            rows, point = sample()
            file.write(json.dumps(dict(**point, processes=rows))+"\n")
            file.flush()
            if time.monotonic() >= deadline:
                break
            time.sleep(min(args.interval, max(0, deadline-time.monotonic())))
    print(f"Process profile saved to {path}")


if __name__ == "__main__":
    main()

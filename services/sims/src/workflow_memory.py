"""Sample job-family resident memory without retaining application data."""
from pathlib import Path


def tree_rss_mib(pid):
    return tree_rss_mib_many([pid])[0]


def tree_rss_mib_many(pids):
    """Sample multiple roots from one /proc snapshot (each result deduplicated)."""
    # Some container kernels omit /proc/PID/task/TID/children entirely.
    # PPid in status works for children spawned by any thread and in containers.
    memory, children = {}, {}
    for process in Path("/proc").iterdir():
        if not process.name.isdigit():
            continue
        try:
            fields = {line.split(":", 1)[0]: line.split(":", 1)[1].strip()
                      for line in (process/"status").read_text().splitlines()}
            current, parent = int(process.name), int(fields["PPid"])
            memory[current] = int(fields.get("VmRSS", "0 kB").split()[0])
            children.setdefault(parent, []).append(current)
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            continue
    results = []
    for pid in pids:
        pending, seen, total = [int(pid)], set(), 0
        while pending:
            current = pending.pop()
            if current not in seen:
                seen.add(current)
                total += memory.get(current, 0)
                pending.extend(children.get(current, []))
        results.append(total/1024)
    return results

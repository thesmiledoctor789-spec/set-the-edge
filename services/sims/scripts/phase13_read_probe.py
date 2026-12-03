"""Read-only real-data contract and warm-handler timing probe. Never queues jobs."""
import json
from pathlib import Path
import time
from src.admin_models import ModelCache
from src.admin_service import AdminService, clean


def main():
    out = Path("generated-artifacts/phase13")
    out.mkdir(parents=True, exist_ok=True)
    start = time.perf_counter()
    from src.simlab_store import start_api_pool, close_api_pool
    start_api_pool()
    models = ModelCache()
    models.reload()
    service = AdminService(models)
    cold = time.perf_counter()-start
    b = models.get()
    measurements, failures = {}, {}
    methods = dict(state=service.state, record=service.record, shadow=service.shadow,
                   diagnostics=service.diagnostics, market=service.market)
    gid = next(iter(b["fixtures"].game_id))
    methods["game"] = lambda: service.game(gid)
    for name, fn in methods.items():
        try:
            start = time.perf_counter()
            data = fn()
            first = (time.perf_counter()-start)*1000
            times = []
            for _ in range(5):
                start = time.perf_counter()
                fn()
                times.append((time.perf_counter()-start)*1000)
            text = json.dumps(clean(data))
            (out/f"{name}.json").write_text(text)
            measurements[name] = dict(first_ms=round(first,1), warm_ms=[round(t,1) for t in times],
                                      json_bytes=len(text.encode()))
        except Exception as exc:
            from src.workflow_worker import redact
            failures[name] = type(exc).__name__+": "+redact(str(exc))
    report = dict(cold_bundle_and_view_seconds=round(cold,2), game_id=gid,
                  measurements=measurements, failures=failures,
                  scope="Real development DB read-only handler probe; no browser/page-load claim.")
    (out/"read-probe.json").write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2))
    close_api_pool()
    raise SystemExit(bool(failures))


if __name__ == "__main__":
    main()

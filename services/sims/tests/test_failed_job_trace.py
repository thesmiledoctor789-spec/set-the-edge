"""A failed job shows its error trace even when printed output fills the log tail."""
from src.admin_service import job_view


def test_trace_saved_on_the_job_leads_the_failure_view():
    table = [f"{n:>12}  TEAM  0.9  1.0" for n in range(40)]
    job = dict(id=5876, kind="kit", status="failed", error="cannot convert float NaN to integer",
               logs=table[-12:], result={},
               payload={"error_trace": ["Traceback (most recent call last):",
                                        '  File "src/pbp_sim/story_facts.py", line 35, in prepare_facts',
                                        "ValueError: cannot convert float NaN to integer"]})
    tail = job_view(job, brief=True)["log_tail"]
    assert tail[0].startswith("Error trace")
    assert 'File "src/pbp_sim/story_facts.py", line 35, in prepare_facts' in tail[2]
    assert tail[-12:] == table[-12:]


def test_failed_job_without_a_trace_is_unchanged():
    job = dict(id=1, kind="kit", status="failed", error="x", logs=["a", "b"], result={}, payload={})
    assert job_view(job)["log_tail"] == ["a", "b"]


def test_library_frames_are_left_out_of_the_saved_trace():
    from src.workflow_run import own_frames
    lines = ["Traceback (most recent call last):",
             '  File "/app/src/workflow_run.py", line 70, in main',
             "    result = generate(job, bundle)",
             '  File "/app/.venv/lib/python3.13/site-packages/pandas/core/series.py", line 1, in f',
             "    return int(x)",
             "           ~~~^^^",
             '  File "/app/.venv/lib/python3.13/site-packages/numpy/x.py", line 2, in g',
             "    raise ValueError",
             "ValueError: cannot convert float NaN to integer"]
    assert own_frames(lines) == [lines[0], lines[1], lines[2], "  ... 2 library steps not shown", lines[8]]

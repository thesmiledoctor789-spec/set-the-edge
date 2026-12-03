"""Plain-language failure summaries, preserving the original exception/logs."""
def reason(error):
    text = str(error or "").strip()
    low = text.lower()
    if "depth_charts" in low and ("504" in low or "timeout" in low or "timed out" in low):
        return ("The depth-chart source timed out (HTTP 504/timeout). Fresh data is required; "
                "retry the job. Saved quarterback overrides have not been changed.")
    if "exit code -9" in low or "signal 9" in low:
        return "The process was killed, possibly by the memory limit. Review the memory log before retrying."
    if "heartbeat" in low:
        return "The worker stopped reporting progress. Review the last log lines, then retry."
    return text or "The job stopped without an error message. Review the last log lines and retry."

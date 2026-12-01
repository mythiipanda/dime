import time

TRANSIENT_MARKERS = (
    "429", "500", "502", "503", "504",
    "connection reset", "connection aborted", "connection refused",
    "timed out", "timeout", "temporary failure", "proxyerror",
    "proxy error", "502 bad gateway", "service unavailable",
    "remote end closed", "chunkedencodingerror", " SSLError",
    "ssl:", "eof occurred",
)


def is_transient(text: str) -> bool:
    low = str(text or "").lower()
    if "403" in low and ("proxy" in low or "tunnel" in low):
        return True
    return any(m.lower() in low for m in TRANSIENT_MARKERS)


def retry_call(fn, what: str = "network op", attempts: int = 3,
               base_delay_s: float = 5.0):
    last = None
    for attempt in range(1, attempts + 1):
        try:
            return fn()
        except Exception as exc:
            last = exc
            transient = is_transient(str(exc))
            if not transient or attempt == attempts:
                raise
            delay = base_delay_s * attempt
            print(f"{what}: transient failure ({str(exc)[:140]}); "
                  f"retry {attempt}/{attempts - 1} in {delay:.0f}s", flush=True)
            time.sleep(delay)
    raise last

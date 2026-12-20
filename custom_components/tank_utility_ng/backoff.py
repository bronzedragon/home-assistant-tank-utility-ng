"""Conservative, runtime-local API cooldown policy."""
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from math import ceil
from time import monotonic


class TransientApiError(RuntimeError):
    """A sanitized rate-limit or transient server error."""
    def __init__(self, reason, retry_after=None):
        self.reason = reason
        self.retry_after = retry_after
        message = {
            "rate_limited": "Tank Utility rate limit reached",
            "service_unavailable": "Tank Utility service unavailable",
        }[reason]
        super().__init__(message)


def parse_retry_after(value, now):
    """Interpret an HTTP Retry-After header as a nonnegative delay in seconds."""
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        value = value.strip()
        if value.isascii() and value.isdecimal():
            seconds = int(value)
        else:
            date = parsedate_to_datetime(value)
            if date.tzinfo is None:
                return None
            seconds = max(0, ceil((date - now).total_seconds()))
        # Reject values that cannot be represented as a UTC deadline.
        now + timedelta(seconds=seconds)
    except (ValueError, TypeError, OverflowError, IndexError):
        return None
    return seconds


class ApiBackoff:
    """Keep an account poll quiet until the cooldown expires.

    The configured interval is the minimum wait. Locally generated delays
    double to 24 hours maximum; valid server delays may be longer.
    A monotonic clock prevents a wall-clock adjustment shortening the wait.
    """
    def __init__(self, base_seconds, clock=monotonic, utcnow=None):
        self.base_seconds = max(1, ceil(base_seconds))
        self._clock = clock
        self._utcnow = utcnow or (lambda: datetime.now(timezone.utc))
        self.reset()

    def reset(self):
        self.failures = 0
        self.reason = None
        self._deadline = None
        self.retry_at = None

    @property
    def remaining_seconds(self):
        if self._deadline is None:
            return 0
        return max(0, ceil(self._deadline - self._clock()))

    def defer(self, reason, server_seconds=None):
        self.failures += 1
        # Bound the exponent as well as the locally generated delay.
        local_delay = min(max(86400, self.base_seconds),
                          self.base_seconds * (2 ** min(self.failures - 1, 17)))
        delay = max(local_delay, server_seconds or 0, self.remaining_seconds)
        self.reason = reason
        self._deadline = self._clock() + delay
        try:
            self.retry_at = self._utcnow() + timedelta(seconds=delay)
        except OverflowError:
            self.retry_at = datetime.max.replace(tzinfo=timezone.utc)
        return delay



def backoff_for_entry(entries, entry_id, base_seconds):
    """Keep the cooldown through local setup retries and entry reloads.

    The cooldown remains in HA runtime memory rather than being shortened
    by creating a new coordinator (including on HA 2026.1 setup retries).
    """
    if entry_id not in entries:
        entries[entry_id] = ApiBackoff(base_seconds)
    else:
        # Apply a new normal interval to future failures, never to the
        # already granted server cooldown.
        entries[entry_id].base_seconds = max(1, ceil(base_seconds))
    return entries[entry_id]

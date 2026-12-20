"""Pure helpers for reading freshness, independent of Home Assistant."""
from .delivery import parse_timestamp


def reading_age_hours(value, now):
    """Return elapsed hours, or None for invalid or future readings."""
    timestamp = parse_timestamp(value)
    if timestamp is None or timestamp > now:
        return None
    return (now - timestamp).total_seconds() / 3600


def reading_stale(value, now, threshold_hours):
    """Return an unknown state when no valid reading timestamp exists."""
    age = reading_age_hours(value, now)
    return None if age is None else age >= threshold_hours

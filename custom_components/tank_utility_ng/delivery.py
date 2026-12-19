"""Persistent delivery and reading accounting, independent of Home Assistant."""
from datetime import datetime, timedelta, timezone
from math import isfinite

DELIVERY_WINDOW = timedelta(hours=24)
ROLLING_MAX_GAP = timedelta(hours=48)
ROLLING_MIN_COVERAGE = 0.8
ROLLING_MAX_DAYS = 30
ROLLING_MAX_INTERVALS = 4096


def parse_timestamp(value):
    """Return an aware UTC timestamp, or None for invalid timestamps."""
    if not isinstance(value, str):
        return None
    try:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if timestamp.tzinfo is None:
            return None
        return timestamp.astimezone(timezone.utc)
    except (ValueError, OverflowError):
        return None


def delivery_expiry(record):
    timestamp = parse_timestamp((record or {}).get("detected_at"))
    return timestamp + DELIVERY_WINDOW if timestamp else None


def delivery_active(record, now):
    timestamp = parse_timestamp((record or {}).get("detected_at"))
    return timestamp is not None and timestamp <= now < timestamp + DELIVERY_WINDOW


def delivery_attributes(record):
    if not record:
        return {}
    expiry = delivery_expiry(record)
    return {**record, "expires_at": expiry.isoformat() if expiry else None,
            "delivery_quantity_unit": "gal"}


def account_reading(state, device_id, timestamp, capacity, level, pct_threshold, gal_threshold):
    """Process a new reading once, retaining legacy cumulative consumption.

    A pre-upgrade baseline without a timestamp is re-established without
    inferring a delivery or consumption across an unknown reading interval.
    """
    if timestamp is None or timestamp.tzinfo is None:
        raise ValueError("Missing or invalid reading timestamp")
    if not isfinite(capacity) or capacity <= 0 or not isfinite(level) or not 0 <= level <= 100:
        raise ValueError("Invalid tank capacity or level")

    gallons_map = state.setdefault("last_gallons", {})
    totals = state.setdefault("total_used", {})
    timestamps = state.setdefault("last_reading_timestamp", {})
    deliveries = state.setdefault("last_delivery", {})
    capacities = state.setdefault("last_capacity_gal", {})
    previous_at = parse_timestamp(timestamps.get(device_id))
    total = float(totals.get(device_id, 0.0))
    gallons = capacity * level / 100.0

    if previous_at is not None and timestamp < previous_at:
        raise ValueError("Out-of-order reading timestamp")
    if previous_at == timestamp:
        return 0.0, 0.0, total, deliveries.get(device_id)

    previous = float(gallons_map.get(device_id, gallons))
    # Keep the original raw reading for adjacent-reading delivery detection
    # and compatibility with the legacy stored state. The separate low-water
    # consumption baseline prevents small upward fluctuations being counted
    # as fuel usage when they fall back to the previously observed level.
    baselines = state.setdefault("consumption_baseline_gal", {})
    accepted = float(baselines.get(device_id, previous))
    # A changed capacity configuration is not physical fuel movement.
    comparable = previous_at is not None and capacities.get(device_id, capacity) == capacity
    delta = gallons - previous if comparable else 0.0
    refill = delta > 0 and (delta / capacity * 100 >= pct_threshold or delta >= gal_threshold)
    consumed = 0.0 if refill or not comparable else max(accepted - gallons, 0.0)
    if refill:
        delivered_totals = state.setdefault("total_delivered_gal", {})
        delivered_totals[device_id] = float(delivered_totals.get(device_id, 0.0)) + delta
        deliveries[device_id] = {
            "detected_at": timestamp.isoformat(),
            "delivery_quantity": round(delta, 3),
            "tank_level_before": round(previous / capacity * 100, 3),
            "tank_level_after": round(level, 3),
        }
    # Rolling analytics are a new observation series, not a backfill.
    # A capacity change invalidates the old rate baseline.
    intervals_by_device = state.setdefault("consumption_intervals", {})
    intervals = intervals_by_device.get(device_id, []) if comparable else []
    cutoff = timestamp - timedelta(days=ROLLING_MAX_DAYS)
    intervals = [
        interval for interval in intervals
        if (start := parse_timestamp(interval.get("start"))) is not None and start >= cutoff
    ]
    if (comparable and device_id in gallons_map and isfinite(previous)
            and not refill and timedelta(0) < timestamp - previous_at <= ROLLING_MAX_GAP):
        intervals.append({
            "start": previous_at.isoformat(),
            "end": timestamp.isoformat(),
            "consumed_gal": consumed,
        })
    intervals_by_device[device_id] = intervals[-ROLLING_MAX_INTERVALS:]
    # Initialize new totals only once an actual reading has been processed.
    state.setdefault("total_delivered_gal", {}).setdefault(device_id, 0.0)

    total += consumed
    baselines[device_id] = gallons if refill or not comparable else min(accepted, gallons)
    gallons_map[device_id] = gallons
    totals[device_id] = total
    timestamps[device_id] = timestamp.isoformat()
    capacities[device_id] = capacity
    return delta, consumed, total, deliveries.get(device_id)



def rolling_consumption(intervals, now, days):
    """Compute a rate from complete, non-overlapping observed intervals.

    Refills, capacity changes, gaps over 48h and intervals spanning the
    window boundary are not estimated. Suppress the rate below 80% coverage.
    """
    window_start = now - timedelta(days=days)
    window_hours = days * 24
    observed_hours = 0.0
    consumed_gallons = 0.0
    previous_end = None
    for interval in intervals:
        start = parse_timestamp(interval.get("start"))
        end = parse_timestamp(interval.get("end"))
        amount = interval.get("consumed_gal")
        if (
            start is None or end is None or not window_start <= start < end <= now
            or end - start > ROLLING_MAX_GAP
            or (previous_end is not None and start < previous_end)
            or not isinstance(amount, (int, float)) or not isfinite(amount) or amount < 0
        ):
            continue
        observed_hours += (end - start).total_seconds() / 3600
        consumed_gallons += amount
        previous_end = end
    coverage = min(1.0, observed_hours / window_hours)
    return {
        "rate_gpd": (round(consumed_gallons * 24 / observed_hours, 3)
                     if observed_hours > 0 and coverage >= ROLLING_MIN_COVERAGE else None),
        "observed_hours": round(observed_hours, 3),
        "coverage_percent": round(coverage * 100, 1),
    }

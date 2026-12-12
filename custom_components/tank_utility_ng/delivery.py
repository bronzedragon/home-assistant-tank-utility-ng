"""Persistent delivery and reading accounting, independent of Home Assistant."""
from datetime import datetime, timedelta, timezone
from math import isfinite

DELIVERY_WINDOW = timedelta(hours=24)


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
    # A changed capacity configuration is not physical fuel movement.
    comparable = previous_at is not None and capacities.get(device_id, capacity) == capacity
    delta = gallons - previous if comparable else 0.0
    consumed = max(-delta, 0.0)
    refill = delta > 0 and (delta / capacity * 100 >= pct_threshold or delta >= gal_threshold)
    if refill:
        deliveries[device_id] = {
            "detected_at": timestamp.isoformat(),
            "delivery_quantity": round(delta, 3),
            "tank_level_before": round(previous / capacity * 100, 3),
            "tank_level_after": round(level, 3),
        }
    total += consumed
    gallons_map[device_id] = gallons
    totals[device_id] = total
    timestamps[device_id] = timestamp.isoformat()
    capacities[device_id] = capacity
    return delta, consumed, total, deliveries.get(device_id)

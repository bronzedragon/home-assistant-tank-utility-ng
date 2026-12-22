"""Opt-in, read-only discovery for the experimental native Gas view enhancement."""
from __future__ import annotations

from collections import Counter, defaultdict
import logging
from urllib.parse import quote

from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import frontend, websocket_api
from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr, entity_registry as er

from .const import DOMAIN, CONF_NATIVE_ENERGY_GAS, CONF_NATIVE_ENERGY_ANALYTICS
from .frontend import FRONTEND_URL, _installed_version

_LOGGER = logging.getLogger(__name__)

# Exact unique-ID suffixes used by the existing entity classes. Never derive
# entity IDs from names or assume old and new entities share a name prefix.
_SENSOR_KEYS = {
    "tank_level": "level_pct",
    "gallons_remaining": "gallons_remaining",
    "tank_capacity": "capacity_gal",
    "orientation": "orientation",
    "average_consumption": "avg_consumption_gpd",
    "tank_temperature": "temperature_c",
    "estimated_refill_date": "estimated_fill_date",
    "last_delivery": "last_delivery",
    "gas_consumption": "gas_consumed_ft3_total",
    "energy_consumption": "energy_consumed_kwh_total",
    "energy_remaining": "energy_remaining_kwh",
    "consumption": "propane_consumed_gal_total",
    "deliveries": "propane_delivered_gal_total",
}
_BINARY_KEYS = {
    "delivery": "delivery_detected",
    "reading_stale": "reading_stale",
    "api_connected": "api_connected",
}
_REQUIRED = ("tank_level", "gallons_remaining", "tank_capacity")
_SOURCE_KEYS = ("gas_consumption", "energy_consumption", "consumption")


def build_tank_descriptors(monitors, registry_entries, can_read, device_name, include_analytics):
    """Resolve exact registry identities, keeping all cards on one HA device."""
    by_identity = defaultdict(list)
    for entity in registry_entries:
        if (entity.platform == DOMAIN and entity.device_id
                and entity.disabled_by is None and can_read(entity.entity_id)):
            by_identity[(entity.domain, entity.unique_id)].append(entity)

    short_ids = [str(data.get("short_device_id") or dev_id)
                 for dev_id, data in monitors.items()]
    counts = Counter(short_ids)
    tanks = []
    for (dev_id, data), short_id in zip(monitors.items(), short_ids):
        if counts[short_id] != 1:
            continue

        def resolve(domain, suffix, device_id=None):
            candidates = by_identity.get((domain, f"{short_id}_{suffix}"), [])
            if len(candidates) != 1:
                return None
            entity = candidates[0]
            if device_id is not None and entity.device_id != device_id:
                return None
            return entity

        level = resolve("sensor", _SENSOR_KEYS["tank_level"])
        if level is None:
            continue
        values = {}
        for key, suffix in _SENSOR_KEYS.items():
            entity = resolve("sensor", suffix, level.device_id)
            if entity is not None:
                values[key] = entity.entity_id
        for key, suffix in _BINARY_KEYS.items():
            entity = resolve("binary_sensor", suffix, level.device_id)
            if entity is not None:
                values[key] = entity.entity_id

        if any(key not in values for key in _REQUIRED):
            continue
        source_ids = [values[key] for key in _SOURCE_KEYS if key in values]
        if not source_ids:
            continue

        name = device_name(level.device_id) or "Propane tank"
        gauge = {key: entity_id for key, entity_id in values.items()
                 if key not in ("consumption", "deliveries")}
        gauge.update(title=f"{name} — current tank level", show_energy_link=False)

        analytics = None
        if include_analytics and "consumption" in values:
            analytics = {
                "title": f"{name} — fuel history",
                "tank_level": values["tank_level"],
                "consumption": values["consumption"],
                "outdoor_temperature": values.get("tank_temperature", False),
            }
            if "deliveries" in values:
                analytics["deliveries"] = values["deliveries"]

        tanks.append({"source_ids": source_ids, "gauge": gauge, "analytics": analytics})
    return tanks


@callback
@websocket_api.websocket_command({"type": "tank_utility_ng/energy_cards"})
def websocket_energy_cards(hass, connection, msg):
    """Return only readable entity references from enabled, loaded entries."""
    registry = er.async_get(hass)
    devices = dr.async_get(hass)
    tanks = []

    def can_read(entity_id):
        return (connection.user.permissions.check_entity(entity_id, POLICY_READ)
                and hass.states.get(entity_id) is not None)

    def device_name(device_id):
        device = devices.async_get(device_id)
        return (device.name_by_user or device.name) if device else None

    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.options.get(CONF_NATIVE_ENERGY_GAS) is not True:
            continue
        coordinator = hass.data.get(DOMAIN, {}).get(entry.entry_id)
        monitors = getattr(coordinator, "data", None)
        if not isinstance(monitors, dict):
            continue
        tanks.extend(build_tank_descriptors(
            monitors, er.async_entries_for_config_entry(registry, entry.entry_id),
            can_read, device_name,
            entry.options.get(CONF_NATIVE_ENERGY_ANALYTICS) is True,
        ))
    connection.send_result(msg["id"], {"schema": 1, "tanks": tanks})


async def async_setup_energy_dashboard(hass):
    """Register discovery; load the optional global module only after opt-in."""
    websocket_api.async_register_command(hass, websocket_energy_cards)
    if not any(entry.options.get(CONF_NATIVE_ENERGY_GAS) is True
               for entry in hass.config_entries.async_entries(DOMAIN)):
        return
    try:
        version = await hass.async_add_executor_job(_installed_version)
        url = f"{FRONTEND_URL}/tank-utility-ng-energy.js?v={quote(version, safe='')}"
        frontend.add_extra_js_url(hass, url)
    except Exception:
        _LOGGER.warning("Could not register experimental Tank Utility NG Energy module")

from __future__ import annotations

from datetime import timedelta

from homeassistant.core import callback
from homeassistant.helpers.event import async_track_point_in_utc_time, async_track_time_interval
from homeassistant.util import dt as dt_util
from homeassistant.components.binary_sensor import BinarySensorEntity, BinarySensorDeviceClass
from homeassistant.helpers.entity import DeviceInfo, EntityCategory
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import slugify

from .const import DOMAIN, CONF_READING_STALE_HOURS, DEFAULT_READING_STALE_HOURS
from .diagnostics import reading_stale
from .delivery import delivery_active, delivery_attributes, delivery_expiry


async def async_setup_entry(hass, entry, async_add_entities):
    coordinator = hass.data[DOMAIN][entry.entry_id]
    entities = []
    for dev_id in coordinator.data.keys():
        entities.append(DeliveryDetected(coordinator, dev_id))
        entities.append(BatteryWarning(coordinator, dev_id))
        entities.append(BatteryCritical(coordinator, dev_id))
        entities.extend([ReadingStale(coordinator, dev_id), ApiConnected(coordinator, dev_id), ApiBackoffActive(coordinator, dev_id)])
    async_add_entities(entities)


class _Base(CoordinatorEntity, BinarySensorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator, dev_id: str):
        super().__init__(coordinator)
        self.dev_id = dev_id

    @property
    def device_info(self) -> DeviceInfo:
        data = self.coordinator.data[self.dev_id]
        return DeviceInfo(
            identifiers={(DOMAIN, self.dev_id)},
            name=data.get("short_device_id") or data.get("name") or self.dev_id,
            manufacturer="Tank Utility",
            model=(data.get("product_name") or "Tank Monitor") + (f" ({data.get('fuel_type')})" if data.get("fuel_type") else ""),
        )


class DeliveryDetected(_Base):
    _attr_device_class = BinarySensorDeviceClass.PROBLEM

    def __init__(self, coordinator, dev_id: str):
        super().__init__(coordinator, dev_id)
        short_id = coordinator.data[dev_id].get("short_device_id") or dev_id
        self._attr_unique_id = f"{short_id}_delivery_detected"
        self._attr_name = "Delivery Detected"
        self._attr_icon = "mdi:truck-delivery"
        self._attr_suggested_object_id = slugify(f"{short_id}_delivery_detected")

        self._cancel_expiry = None

    @property
    def _delivery(self):
        return (self.coordinator.data or {}).get(self.dev_id, {}).get("last_delivery")

    @property
    def available(self):
        # The locally expiring event remains known during a failed API poll.
        return self.dev_id in (self.coordinator.data or {})

    @property
    def is_on(self):
        return delivery_active(self._delivery, dt_util.utcnow())

    @property
    def extra_state_attributes(self):
        return delivery_attributes(self._delivery)

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.async_on_remove(self._clear_expiry)
        self._schedule_expiry()

    @callback
    def _clear_expiry(self):
        if self._cancel_expiry is not None:
            self._cancel_expiry()
            self._cancel_expiry = None

    @callback
    def _schedule_expiry(self):
        self._clear_expiry()
        expiry = delivery_expiry(self._delivery)
        if expiry is not None and expiry > dt_util.utcnow():
            self._cancel_expiry = async_track_point_in_utc_time(
                self.hass, self._expire, expiry
            )

    @callback
    def _expire(self, _now):
        self._cancel_expiry = None
        self.async_write_ha_state()

    @callback
    def _handle_coordinator_update(self):
        self._schedule_expiry()
        super()._handle_coordinator_update()


class BatteryWarning(_Base):
    _attr_device_class = BinarySensorDeviceClass.BATTERY
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, dev_id: str):
        super().__init__(coordinator, dev_id)
        short_id = coordinator.data[dev_id].get("short_device_id") or dev_id
        self._attr_unique_id = f"{short_id}_battery_warn"
        self._attr_name = "Battery Warning"
        self._attr_icon = "mdi:battery-alert"
        self._attr_suggested_object_id = slugify(f"{short_id}_battery_warn")

    @property
    def is_on(self):
        return bool(self.coordinator.data[self.dev_id].get("battery_warn"))


class BatteryCritical(_Base):
    _attr_device_class = BinarySensorDeviceClass.BATTERY
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, dev_id: str):
        super().__init__(coordinator, dev_id)
        short_id = coordinator.data[dev_id].get("short_device_id") or dev_id
        self._attr_unique_id = f"{short_id}_battery_crit"
        self._attr_name = "Battery Critical"
        self._attr_icon = "mdi:battery-alert-variant"
        self._attr_suggested_object_id = slugify(f"{short_id}_battery_crit")

    @property
    def is_on(self):
        return bool(self.coordinator.data[self.dev_id].get("battery_crit"))


class ReadingStale(_Base):
    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_name = "Reading Stale"
    _attr_icon = "mdi:clock-alert-outline"

    def __init__(self, coordinator, dev_id):
        super().__init__(coordinator, dev_id)
        short_id = coordinator.data[dev_id].get("short_device_id") or dev_id
        self._attr_unique_id = f"{short_id}_reading_stale"
        self._attr_suggested_object_id = slugify(f"{short_id}_reading_stale")
        self.threshold_hours = float(coordinator.entry.options.get(
            CONF_READING_STALE_HOURS, DEFAULT_READING_STALE_HOURS
        ))

    @property
    def is_on(self):
        timestamp = (self.coordinator.data or {}).get(self.dev_id, {}).get("last_updated")
        return reading_stale(timestamp, dt_util.utcnow(), self.threshold_hours)

    @property
    def available(self):
        return self.is_on is not None

    @property
    def extra_state_attributes(self):
        return {"threshold_hours": self.threshold_hours}

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.async_on_remove(async_track_time_interval(
            self.hass, self._tick, timedelta(minutes=15)
        ))

    @callback
    def _tick(self, _now):
        self.async_write_ha_state()


class ApiConnected(_Base):
    """Whether the last coordinated poll succeeded, not a live connectivity probe."""
    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_name = "API Connected"

    def __init__(self, coordinator, dev_id):
        super().__init__(coordinator, dev_id)
        short_id = coordinator.data[dev_id].get("short_device_id") or dev_id
        self._attr_unique_id = f"{short_id}_api_connected"
        self._attr_suggested_object_id = slugify(f"{short_id}_api_connected")

    @property
    def available(self):
        return self.dev_id in (self.coordinator.data or {})

    @property
    def is_on(self):
        return self.coordinator.last_update_success

class ApiBackoffActive(_Base):
    """Expose the current coordinated poll cooldown, even during failed polls."""
    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_name = "API Backoff Active"
    _attr_icon = "mdi:cloud-clock-outline"

    def __init__(self, coordinator, dev_id):
        super().__init__(coordinator, dev_id)
        short_id = coordinator.data[dev_id].get("short_device_id") or dev_id
        self._attr_unique_id = f"{short_id}_api_backoff_active"
        self._attr_suggested_object_id = slugify(f"{short_id}_api_backoff_active")

    @property
    def available(self):
        return self.dev_id in (self.coordinator.data or {})

    @property
    def is_on(self):
        return self.coordinator.api_backoff.remaining_seconds > 0

    @property
    def extra_state_attributes(self):
        backoff = self.coordinator.api_backoff
        return {"reason": backoff.reason, "consecutive_failures": backoff.failures}

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.async_on_remove(async_track_time_interval(
            self.hass, self._tick, timedelta(minutes=1)
        ))

    @callback
    def _tick(self, _now):
        self.async_write_ha_state()

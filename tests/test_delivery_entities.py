"""Offline integration-entity tests, including delivery expiration during outages."""
from datetime import datetime, timedelta, timezone
import importlib
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch


def mod(name, **attrs):
    m = ModuleType(name)
    m.__dict__.update(attrs)
    return m


class CoordinatorEntity:
    def __init__(self, coordinator):
        self.coordinator = coordinator
        self.writes = 0
        self.hass = object()

    @property
    def available(self):
        return self.coordinator.last_update_success

    def async_write_ha_state(self):
        self.writes += 1


class SensorEntity:
    pass


class BinarySensorEntity:
    pass


class Constants:
    def __getattr__(self, name):
        return name


root = Path(__file__).resolve().parents[1] / "custom_components/tank_utility_ng"
package = mod("test_ng_delivery_entities", __path__=[str(root)])
clock = SimpleNamespace(now=datetime(2026, 12, 18, 12, tzinfo=timezone.utc))
scheduled = []


def track_point(hass, callback, when):
    scheduled.append((callback, when))
    return lambda: None


with patch.dict(sys.modules, {
    package.__name__: package,
    "homeassistant": mod("homeassistant"),
    "homeassistant.core": mod("homeassistant.core", callback=lambda f: f),
    "homeassistant.helpers": mod("homeassistant.helpers"),
    "homeassistant.helpers.event": mod("homeassistant.helpers.event", async_track_point_in_utc_time=track_point, async_track_time_interval=lambda *a: None),
    "homeassistant.helpers.entity": mod("homeassistant.helpers.entity", DeviceInfo=dict, EntityCategory=Constants()),
    "homeassistant.helpers.update_coordinator": mod("homeassistant.helpers.update_coordinator", CoordinatorEntity=CoordinatorEntity),
    "homeassistant.util": mod("homeassistant.util", dt=SimpleNamespace(utcnow=lambda: clock.now), slugify=lambda s: s.lower()),
    "homeassistant.components": mod("homeassistant.components"),
    "homeassistant.components.binary_sensor": mod("homeassistant.components.binary_sensor", BinarySensorEntity=BinarySensorEntity, BinarySensorDeviceClass=Constants()),
    "homeassistant.components.sensor": mod("homeassistant.components.sensor", SensorEntity=SensorEntity, SensorDeviceClass=Constants(), SensorStateClass=Constants()),
    "homeassistant.const": mod("homeassistant.const", PERCENTAGE="%", UnitOfTemperature=Constants(), UnitOfTime=Constants(), UnitOfVolume=Constants()),
}):
    binary = importlib.import_module(f"{package.__name__}.binary_sensor")
    sensor = importlib.import_module(f"{package.__name__}.sensor")


class DeliveryEntityTests(unittest.TestCase):
    def setUp(self):
        clock.now = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
        scheduled.clear()
        self.record = {"detected_at": clock.now.isoformat(), "delivery_quantity": 75}
        self.coordinator = SimpleNamespace(last_update_success=False, data={"tank": {
            "short_device_id": "test", "last_delivery": self.record, "total_delivered_gal":75,
        }})

    def test_local_expiration_during_failed_poll(self):
        entity = binary.DeliveryDetected(self.coordinator,"tank")
        self.assertTrue(entity.available)
        self.assertTrue(entity.is_on)
        entity._schedule_expiry()
        self.assertEqual(scheduled[-1][1], clock.now + timedelta(hours=24))
        clock.now += timedelta(hours=24)
        scheduled[-1][0](clock.now)
        self.assertTrue(entity.available)
        self.assertFalse(entity.is_on)
        self.assertEqual(entity.writes,1)
        self.assertEqual(entity.extra_state_attributes["delivery_quantity"],75)

    def test_known_delivery_attributes_remain_available_on_outage(self):
        timestamp = sensor.LastDelivery(self.coordinator,"tank")
        quantity = sensor.LastDeliveryQuantity(self.coordinator,"tank")
        total = sensor.PropaneDeliveredGallonsTotal(self.coordinator,"tank")
        self.assertTrue(timestamp.available and quantity.available and total.available)
        self.assertEqual(timestamp.native_value,clock.now)
        self.assertEqual(quantity.native_value,75)
        self.assertEqual(total.native_value,75)

    def test_cache_missing_is_unavailable(self):
        entity = binary.DeliveryDetected(self.coordinator,"tank")
        self.coordinator.data = None
        self.assertFalse(entity.available)
        self.assertFalse(entity.is_on)



class ReleaseEntitySetupTests(unittest.IsolatedAsyncioTestCase):
    async def test_setup_uses_first_refresh_without_extra_network_updates(self):
        coordinator = SimpleNamespace(data={"tank": {"short_device_id": "test"}},
                                      entry=SimpleNamespace(options={}), last_update_success=True)
        hass = SimpleNamespace(data={"tank_utility_ng": {"entry": coordinator}})
        entry = SimpleNamespace(entry_id="entry")
        add_sensors, add_binary = Mock(), Mock()
        await sensor.async_setup_entry(hass, entry, add_sensors)
        await binary.async_setup_entry(hass, entry, add_binary)
        self.assertEqual(add_sensors.call_args.kwargs, {})
        self.assertEqual(add_binary.call_args.kwargs, {})
        sensors = add_sensors.call_args.args[0]
        by_id = {e._attr_unique_id: e for e in sensors}
        for key, unit, device_class in (
            ("test_propane_consumed_gal_total", "GALLONS", None),
            ("test_gas_consumed_ft3_total", "CUBIC_FEET", "GAS"),
            ("test_energy_consumed_kwh_total", "kWh", "ENERGY"),
        ):
            e = by_id[key]
            self.assertEqual(e._attr_native_unit_of_measurement, unit)
            self.assertEqual(e._attr_state_class, "TOTAL_INCREASING")
            self.assertEqual(getattr(e, "_attr_device_class", None), device_class)

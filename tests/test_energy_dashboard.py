"""Read-only native Gas discovery tests without a running HA instance."""
import importlib.util
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch


def stub(name, **attrs):
    module = ModuleType(name)
    module.__dict__.update(attrs)
    return module


path = Path(__file__).resolve().parents[1] / "custom_components/tank_utility_ng/energy_dashboard.py"
package = "test_ng_energy"
ws = stub("homeassistant.components.websocket_api",
          websocket_command=lambda _: lambda fn: fn,
          async_register_command=Mock())
frontend = stub("homeassistant.components.frontend", add_extra_js_url=Mock())
er = stub("homeassistant.helpers.entity_registry", async_get=Mock(),
          async_entries_for_config_entry=Mock())
dr = stub("homeassistant.helpers.device_registry", async_get=Mock())
with patch.dict(sys.modules, {
    package: stub(package, __path__=[]),
    package + ".const": stub(package + ".const", DOMAIN="tank_utility_ng",
                            CONF_NATIVE_ENERGY_GAS="native_energy_gas",
                            CONF_NATIVE_ENERGY_ANALYTICS="native_energy_analytics"),
    package + ".frontend": stub(package + ".frontend", FRONTEND_URL="/tank_utility_ng/frontend",
                                _installed_version=lambda: "0.7.0-a.4"),
    "homeassistant": stub("homeassistant"),
    "homeassistant.auth": stub("homeassistant.auth"),
    "homeassistant.auth.permissions": stub("homeassistant.auth.permissions"),
    "homeassistant.auth.permissions.const": stub("homeassistant.auth.permissions.const", POLICY_READ="read"),
    "homeassistant.components": stub("homeassistant.components", frontend=frontend, websocket_api=ws),
    "homeassistant.components.frontend": frontend,
    "homeassistant.components.websocket_api": ws,
    "homeassistant.core": stub("homeassistant.core", callback=lambda fn: fn),
    "homeassistant.helpers": stub("homeassistant.helpers", device_registry=dr, entity_registry=er),
    "homeassistant.helpers.device_registry": dr,
    "homeassistant.helpers.entity_registry": er,
}):
    spec = importlib.util.spec_from_file_location(package + ".energy_dashboard", path)
    energy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(energy)


def entity(short, key, eid, device="dev", domain="sensor", platform="tank_utility_ng", disabled=None):
    return SimpleNamespace(domain=domain, unique_id=f"{short}_{key}", entity_id=eid,
                           platform=platform, device_id=device, disabled_by=disabled)


def entities(short="monitor", device="dev", prefix="renamed"):
    return [
        entity(short, "level_pct", f"sensor.{prefix}_level", device),
        entity(short, "gallons_remaining", f"sensor.{prefix}_remaining", device),
        entity(short, "capacity_gal", f"sensor.{prefix}_capacity", device),
        entity(short, "gas_consumed_ft3_total", f"sensor.{prefix}_gas", device),
        entity(short, "energy_consumed_kwh_total", f"sensor.{prefix}_kwh", device),
        entity(short, "propane_consumed_gal_total", f"sensor.{prefix}_used", device),
        entity(short, "propane_delivered_gal_total", f"sensor.{prefix}_delivered", device),
        entity(short, "temperature_c", f"sensor.{prefix}_temperature", device),
        entity(short, "last_delivery", f"sensor.{prefix}_last_delivery", device),
        entity(short, "delivery_detected", f"binary_sensor.{prefix}_delivery", device, "binary_sensor"),
    ]


class DiscoveryTests(unittest.TestCase):
    def build(self, records=None, monitors=None, readable=lambda _: True, analytics=True):
        return energy.build_tank_descriptors(
            monitors if monitors is not None else {"full": {"short_device_id": "monitor"}},
            records if records is not None else entities(),
            readable, lambda _: "House Tank", analytics,
        )

    def test_renamed_entities_resolve_exact_unique_ids(self):
        tank, = self.build()
        self.assertEqual(tank["gauge"]["tank_level"], "sensor.renamed_level")
        self.assertEqual(tank["gauge"]["delivery"], "binary_sensor.renamed_delivery")
        self.assertEqual(tank["gauge"]["last_delivery"], "sensor.renamed_last_delivery")
        self.assertIn("sensor.renamed_gas", tank["source_ids"])
        self.assertIn("sensor.renamed_kwh", tank["source_ids"])
        self.assertEqual(tank["analytics"]["consumption"], "sensor.renamed_used")
        self.assertEqual(tank["analytics"]["outdoor_temperature"], "sensor.renamed_temperature")
        self.assertFalse(tank["gauge"]["show_energy_link"])
        self.assertIn("current tank level", tank["gauge"]["title"])

    def test_multiple_monitors_stay_separate(self):
        tanks = self.build(entities() + entities("second", "dev2", "other"),
                           {"full": {"short_device_id": "monitor"},
                            "full2": {"short_device_id": "second"}})
        self.assertEqual(len(tanks), 2)
        self.assertEqual(tanks[1]["gauge"]["tank_level"], "sensor.other_level")
        self.assertNotIn("sensor.renamed_gas", tanks[1]["source_ids"])
        self.assertEqual(tanks[1]["gauge"]["last_delivery"], "sensor.other_last_delivery")

    def test_permissions_and_missing_entities(self):
        self.assertEqual(self.build(readable=lambda id: not id.endswith("_remaining")), [])
        tank, = self.build(readable=lambda id: not id.endswith("_temperature"))
        self.assertNotIn("tank_temperature", tank["gauge"])
        self.assertIs(tank["analytics"]["outdoor_temperature"], False)
        tank, = self.build(analytics=False)
        self.assertIsNone(tank["analytics"])
        tank, = self.build(readable=lambda id: not id.endswith("_last_delivery"))
        self.assertNotIn("last_delivery", tank["gauge"])

    def test_wrong_device_or_ambiguous_identity_is_not_used(self):
        records = entities()
        records[1].device_id = "wrong"
        self.assertEqual(self.build(records), [])
        records = entities()
        records.append(entity("monitor", "level_pct", "sensor.duplicate"))
        self.assertEqual(self.build(records), [])
        self.assertEqual(self.build(monitors={"a": {"short_device_id": "monitor"},
                                             "b": {"short_device_id": "monitor"}}), [])

    def test_disabled_or_unrelated_entities_not_used(self):
        records = entities()
        records[1].disabled_by = "user"
        self.assertEqual(self.build(records), [])
        records = entities()
        records[1].platform = "other"
        self.assertEqual(self.build(records), [])


class RegistrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_bootstrap_is_opt_in(self):
        for enabled in (False, True):
            frontend.add_extra_js_url.reset_mock()
            hass = SimpleNamespace(
                config_entries=SimpleNamespace(async_entries=lambda _: [
                    SimpleNamespace(options={"native_energy_gas": enabled})]),
                async_add_executor_job=AsyncMock(return_value="0.7.0-a.4"),
            )
            await energy.async_setup_energy_dashboard(hass)
            if enabled:
                frontend.add_extra_js_url.assert_called_once_with(
                    hass, "/tank_utility_ng/frontend/tank-utility-ng-energy.js?v=0.7.0-a.4")
            else:
                frontend.add_extra_js_url.assert_not_called()

    async def test_websocket_uses_only_enabled_loaded_entries_and_permissions(self):
        first = SimpleNamespace(entry_id="one", options={"native_energy_gas": True})
        second = SimpleNamespace(entry_id="two", options={"native_energy_gas": False})
        coordinator = SimpleNamespace(data={"full": {"short_device_id": "monitor"}})
        hass = SimpleNamespace(
            config_entries=SimpleNamespace(async_entries=lambda _: [first, second]),
            data={"tank_utility_ng": {"one": coordinator, "two": coordinator}},
            states=SimpleNamespace(get=lambda _: object()),
        )
        er.async_entries_for_config_entry.reset_mock()
        er.async_entries_for_config_entry.return_value = entities()
        dr.async_get.return_value = SimpleNamespace(async_get=lambda _: SimpleNamespace(
            name="House", name_by_user="House Tank"))
        permission = Mock(side_effect=lambda id, policy: not id.endswith("_temperature"))
        connection = SimpleNamespace(user=SimpleNamespace(
            permissions=SimpleNamespace(check_entity=permission)), send_result=Mock())
        energy.websocket_energy_cards(hass, connection, {"id": 9})
        result = connection.send_result.call_args.args[1]
        self.assertEqual(result["schema"], 1)
        self.assertEqual(len(result["tanks"]), 1)
        self.assertNotIn("tank_temperature", result["tanks"][0]["gauge"])
        self.assertIsNone(result["tanks"][0]["analytics"])
        er.async_entries_for_config_entry.assert_called_once()
        self.assertTrue(all(call.args[1] == "read" for call in permission.call_args_list))

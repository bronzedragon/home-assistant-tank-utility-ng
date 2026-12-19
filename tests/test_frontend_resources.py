"""Bundled resource registration tests using a simulated HA instance."""
import importlib.util
from pathlib import Path
from types import ModuleType, SimpleNamespace
import sys
import unittest
from unittest.mock import AsyncMock, patch


def stub(name, **attrs):
    mod = ModuleType(name)
    mod.__dict__.update(attrs)
    return mod


path = Path(__file__).resolve().parents[1] / "custom_components/tank_utility_ng/frontend.py"
with patch.dict(sys.modules, {
    "homeassistant": stub("homeassistant"),
    "homeassistant.components": stub("homeassistant.components"),
    "homeassistant.components.http": stub("homeassistant.components.http", StaticPathConfig=lambda *args: args),
    "homeassistant.core": stub("homeassistant.core", HomeAssistant=object),
}):
    spec = importlib.util.spec_from_file_location("test_ng_frontend_resources", path)
    frontend = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(frontend)


class Resources:
    def __init__(self, urls=()):
        self.items = [{"url": url, "res_type": "module"} for url in urls]
        self.loaded = False
        self.async_create_item = AsyncMock(side_effect=self._create)
        self.async_load = AsyncMock(side_effect=self._load)

    async def _create(self, item):
        self.items.append(item)

    async def _load(self):
        self.loaded = True

    def async_items(self):
        return self.items


class FrontendResourceTests(unittest.IsolatedAsyncioTestCase):
    def make_hass(self, resources):
        return SimpleNamespace(
            data={"lovelace": SimpleNamespace(resources=resources)},
            http=SimpleNamespace(async_register_static_paths=AsyncMock()),
        )

    async def test_register_both_resources(self):
        resources = Resources()
        hass = self.make_hass(resources)
        await frontend.async_register_frontend(hass)
        self.assertEqual([item["url"] for item in resources.items], list(frontend.CARD_URLS))
        resources.async_load.assert_awaited_once()
        hass.http.async_register_static_paths.assert_awaited_once()

    async def test_existing_versioned_gauge_is_preserved(self):
        resources = Resources([frontend.CARD_URL + "?v=previous"])
        hass = self.make_hass(resources)
        await frontend.async_register_frontend(hass)
        resources.async_create_item.assert_awaited_once_with(
            {"res_type": "module", "url": frontend.ANALYTICS_CARD_URL}
        )
        self.assertEqual(resources.items[0]["url"], frontend.CARD_URL + "?v=previous")

    async def test_no_duplicate_resource(self):
        resources = Resources(frontend.CARD_URLS)
        await frontend.async_register_frontend(self.make_hass(resources))
        resources.async_create_item.assert_not_awaited()

    async def test_yaml_managed_resources(self):
        await frontend.async_register_frontend(self.make_hass(SimpleNamespace()))

    async def test_registration_error_does_not_stop_integration(self):
        resources = Resources([frontend.CARD_URL])
        resources.async_create_item.side_effect = RuntimeError("simulated issue")
        with self.assertLogs(frontend._LOGGER, level="WARNING"):
            await frontend.async_register_frontend(self.make_hass(resources))

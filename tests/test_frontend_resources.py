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
        self.items = [
            {"id": str(i), "url": url, "type": "module"}
            for i, url in enumerate(urls)
        ]
        self.loaded = False
        self.async_create_item = AsyncMock(side_effect=self._create)
        self.async_update_item = AsyncMock(side_effect=self._update)
        self.async_delete_item = AsyncMock(side_effect=self._delete)
        self.async_load = AsyncMock()

    async def _create(self, item):
        self.items.append({"id": "new-" + str(len(self.items)),
                           "url": item["url"], "type": item["res_type"]})

    async def _update(self, item_id, updates):
        item = next(i for i in self.items if i["id"] == item_id)
        item.update(url=updates["url"], type=updates["res_type"])

    async def _delete(self, item_id):
        self.items = [i for i in self.items if i["id"] != item_id]

    def async_items(self):
        return self.items


class FrontendResourceTests(unittest.IsolatedAsyncioTestCase):
    def make_hass(self, resources):
        return SimpleNamespace(
            data={"lovelace": SimpleNamespace(resources=resources)},
            http=SimpleNamespace(async_register_static_paths=AsyncMock()),
            async_add_executor_job=AsyncMock(side_effect=lambda fn: fn()),
        )

    def urls(self):
        return [url + "?v=" + frontend._installed_version() for url in frontend.CARD_URLS]

    async def test_register_both_resources(self):
        resources = Resources()
        hass = self.make_hass(resources)
        await frontend.async_register_frontend(hass)
        self.assertEqual([item["url"] for item in resources.items], self.urls())
        resources.async_load.assert_awaited_once()
        self.assertTrue(resources.loaded)
        hass.http.async_register_static_paths.assert_awaited_once()

    async def test_update_old_resource_in_place(self):
        resources = Resources([frontend.CARD_URL + "?v=previous", frontend.ANALYTICS_CARD_URL])
        await frontend.async_register_frontend(self.make_hass(resources))
        self.assertEqual([i["url"] for i in resources.items], self.urls())
        self.assertEqual([i["id"] for i in resources.items], ["0", "1"])
        resources.async_create_item.assert_not_awaited()
        self.assertEqual(resources.async_update_item.await_count, 2)

    async def test_current_resources_are_unchanged(self):
        resources = Resources(self.urls())
        await frontend.async_register_frontend(self.make_hass(resources))
        resources.async_create_item.assert_not_awaited()
        resources.async_update_item.assert_not_awaited()
        resources.async_delete_item.assert_not_awaited()

    async def test_deduplicate_only_exact_bundled_paths(self):
        legacy = "/hacsfiles/tank-utility-ng-gauge/tank-utility-ng-gauge.js"
        external = "https://example.invalid" + frontend.CARD_URL
        unrelated = "/local/another-card.js?v=7"
        resources = Resources([frontend.CARD_URL, self.urls()[0],
                               frontend.CARD_URL + "?v=old", self.urls()[1],
                               legacy, external, unrelated])
        with self.assertLogs(frontend._LOGGER, level="WARNING") as logs:
            await frontend.async_register_frontend(self.make_hass(resources))
        self.assertIn("Obsolete standalone", "\n".join(logs.output))
        self.assertEqual([i["url"] for i in resources.items],
                         self.urls() + [legacy, external, unrelated])
        self.assertEqual(resources.items[0]["id"], "1")
        self.assertEqual(resources.async_delete_item.await_count, 2)
        resources.async_update_item.assert_not_awaited()

    async def test_yaml_managed_resources(self):
        original = [{"url": frontend.CARD_URL, "type": "module"}]
        resources = SimpleNamespace(loaded=True, async_items=lambda: original)
        await frontend.async_register_frontend(self.make_hass(resources))
        self.assertEqual(original, [{"url": frontend.CARD_URL, "type": "module"}])

    async def test_registration_error_does_not_stop_integration(self):
        resources = Resources([frontend.CARD_URL])
        resources.async_create_item.side_effect = RuntimeError("simulated issue")
        with self.assertLogs(frontend._LOGGER, level="WARNING"):
            await frontend.async_register_frontend(self.make_hass(resources))

    async def test_failed_update_leaves_duplicates_intact(self):
        resources = Resources([frontend.CARD_URL, frontend.CARD_URL + "?v=old"])
        resources.async_update_item.side_effect = RuntimeError("simulated issue")
        with self.assertLogs(frontend._LOGGER, level="WARNING"):
            await frontend.async_register_frontend(self.make_hass(resources))
        resources.async_delete_item.assert_not_awaited()
        self.assertEqual(len(resources.items), 3)

    async def test_resource_inspection_error_is_nonfatal(self):
        resources = Resources()
        resources.async_load.side_effect = RuntimeError("simulated load failure")
        with self.assertLogs(frontend._LOGGER, level="WARNING"):
            await frontend.async_register_frontend(self.make_hass(resources))
        resources.async_create_item.assert_not_awaited()

    async def test_wrong_resource_type_is_corrected(self):
        resources = Resources(self.urls())
        resources.items[0]["type"] = "css"
        await frontend.async_register_frontend(self.make_hass(resources))
        self.assertEqual(resources.items[0]["type"], "module")
        resources.async_update_item.assert_awaited_once()

"""Offline tests for conservative API cooldown and coordinator integration."""
from datetime import datetime, timedelta, timezone
import importlib
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import AsyncMock, patch

root = Path(__file__).resolve().parents[1] / "custom_components/tank_utility_ng"
package = types.ModuleType("test_ng_backoff")
package.__path__ = [str(root)]


class AuthFailed(Exception):
    pass


class ClientError(Exception):
    pass


class UpdateFailed(Exception):
    def __init__(self, message, retry_after=None):
        super().__init__(message)
        self.retry_after = retry_after


class DataUpdateCoordinator:
    def __class_getitem__(cls, item):
        return cls


def module(name, **attrs):
    m = types.ModuleType(name)
    m.__dict__.update(attrs)
    return m


with patch.dict(sys.modules, {
    package.__name__: package,
    "aiohttp": module("aiohttp", ClientError=ClientError),
    "homeassistant": module("homeassistant"),
    "homeassistant.config_entries": module("homeassistant.config_entries", ConfigEntry=object),
    "homeassistant.core": module("homeassistant.core", HomeAssistant=object),
    "homeassistant.exceptions": module("homeassistant.exceptions", ConfigEntryAuthFailed=AuthFailed),
    "homeassistant.helpers": module("homeassistant.helpers"),
    "homeassistant.helpers.storage": module("homeassistant.helpers.storage", Store=object),
    "homeassistant.helpers.update_coordinator": module(
        "homeassistant.helpers.update_coordinator",
        DataUpdateCoordinator=DataUpdateCoordinator, UpdateFailed=UpdateFailed,
    ),
}):
    coordinator = importlib.import_module(f"{package.__name__}.coordinator")
    backoff = importlib.import_module(f"{package.__name__}.backoff")


class Clock:
    def __init__(self):
        self.tick = 1000
        self.wall = datetime(2026, 12, 18, 15, tzinfo=timezone.utc)

    def monotonic(self):
        return self.tick

    def utcnow(self):
        return self.wall

    def advance(self, seconds):
        self.tick += seconds
        self.wall += timedelta(seconds=seconds)


class ApiBackoffTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.policy = backoff.ApiBackoff(7200, self.clock.monotonic, self.clock.utcnow)

    def test_delta_and_http_date_retry_after(self):
        now = self.clock.wall
        self.assertEqual(backoff.parse_retry_after("14400", now), 14400)
        self.assertEqual(backoff.parse_retry_after("Fri, 18 Dec 2026 18:00:00 GMT", now), 10800)
        self.assertEqual(backoff.parse_retry_after("Fri, 18 Dec 2026 14:00:00 GMT", now), 0)

    def test_malformed_header_is_unknown(self):
        for value in (None, "", "-1", "abc", "1.5", "99999999999999999999999999999"):
            with self.subTest(value=value):
                self.assertIsNone(backoff.parse_retry_after(value, self.clock.wall))

    def test_local_wait_escalates_and_caps_at_24_hours(self):
        for expected in (7200, 14400, 28800, 57600, 86400, 86400):
            self.assertEqual(self.policy.defer("connection_error"), expected)
            self.assertEqual(self.policy.remaining_seconds, expected)
            self.clock.advance(expected)
            self.assertEqual(self.policy.remaining_seconds, 0)
        self.assertEqual(self.policy.failures, 6)

    def test_server_minimum_is_not_capped_by_local_limit(self):
        delay = 3 * 86400
        self.assertEqual(self.policy.defer("rate_limited", delay), delay)
        self.assertEqual(self.policy.retry_at, self.clock.wall + timedelta(seconds=delay))

    def test_short_server_wait_does_not_accelerate_normal_poll(self):
        self.assertEqual(self.policy.defer("rate_limited", 10), 7200)

    def test_monotonic_wait_unaffected_by_forward_wall_clock_jump(self):
        self.policy.defer("connection_error")
        self.clock.wall += timedelta(days=1)
        self.assertEqual(self.policy.remaining_seconds, 7200)

    def test_entry_cache_retains_active_cooldown_and_isolates_accounts(self):
        cache = {"a": self.policy}
        self.policy.defer("rate_limited", 20000)
        self.clock.advance(1000)
        reused = backoff.backoff_for_entry(cache, "a", 3600)
        other = backoff.backoff_for_entry(cache, "b", 3600)
        self.assertIs(reused, self.policy)
        self.assertEqual(reused.remaining_seconds, 19000)
        self.assertEqual(reused.base_seconds, 3600)
        self.assertEqual(reused.failures, 1)
        self.assertIsNot(other, reused)
        self.assertEqual(other.remaining_seconds, 0)

    def test_success_resets_streak_and_deadline(self):
        self.policy.defer("rate_limited")
        self.policy.reset()
        self.assertEqual(self.policy.remaining_seconds, 0)
        self.assertEqual(self.policy.failures, 0)
        self.assertIsNone(self.policy.retry_at)
        self.assertIsNone(self.policy.reason)
        self.assertEqual(self.policy.defer("rate_limited"), 7200)


class CoordinatorBackoffTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.clock = Clock()
        self.coordinator = object.__new__(coordinator.TankUtilityCoordinator)
        self.coordinator.api_backoff = backoff.ApiBackoff(
            7200, self.clock.monotonic, self.clock.utcnow
        )

    async def test_manual_refresh_blocked_until_deadline(self):
        poll = self.coordinator._async_poll_data = AsyncMock(
            side_effect=[backoff.TransientApiError("rate_limited", 14400), {"test": {}}]
        )
        with self.assertRaises(UpdateFailed) as caught:
            await self.coordinator._async_update_data()
        self.assertEqual(caught.exception.retry_after, 14400)
        self.clock.advance(3600)
        with self.assertRaises(UpdateFailed) as caught:
            await self.coordinator._async_update_data()
        self.assertEqual(caught.exception.retry_after, 10800)
        self.assertEqual(poll.await_count, 1)
        self.assertEqual(self.coordinator.api_backoff.failures, 1)
        self.clock.advance(10800)
        self.assertEqual(await self.coordinator._async_update_data(), {"test": {}})
        self.assertEqual(poll.await_count, 2)
        self.assertEqual(self.coordinator.api_backoff.failures, 0)
        self.assertIsNone(self.coordinator.api_backoff.retry_at)

    async def test_recreated_coordinator_does_not_bypass_setup_cooldown(self):
        cache = {"entry": self.coordinator.api_backoff}
        self.coordinator._async_poll_data = AsyncMock(
            side_effect=backoff.TransientApiError("rate_limited", 18000)
        )
        with self.assertRaises(UpdateFailed):
            await self.coordinator._async_update_data()
        self.clock.advance(120)
        recreated = object.__new__(coordinator.TankUtilityCoordinator)
        recreated.api_backoff = backoff.backoff_for_entry(cache, "entry", 7200)
        recreated._async_poll_data = AsyncMock(return_value={"test": {}})
        with self.assertRaises(UpdateFailed) as caught:
            await recreated._async_update_data()
        self.assertEqual(caught.exception.retry_after, 17880)
        recreated._async_poll_data.assert_not_awaited()
        self.clock.advance(17880)
        self.assertEqual(await recreated._async_update_data(), {"test": {}})

    async def test_transport_failures_are_sanitized_and_back_off(self):
        self.coordinator._async_poll_data = AsyncMock(
            side_effect=[ClientError("private URL sentinel"), TimeoutError("private token sentinel")]
        )
        for expected in (7200, 14400):
            with self.assertRaises(UpdateFailed) as caught:
                await self.coordinator._async_update_data()
            self.assertNotIn("sentinel", str(caught.exception))
            self.assertEqual(caught.exception.retry_after, expected)
            self.clock.advance(expected)
        self.assertEqual(self.coordinator.api_backoff.reason, "connection_error")

    async def test_authentication_failure_is_not_a_transient_retry(self):
        self.coordinator._async_poll_data = AsyncMock(side_effect=AuthFailed("reauth needed"))
        with self.assertRaises(AuthFailed):
            await self.coordinator._async_update_data()
        self.assertEqual(self.coordinator.api_backoff.failures, 0)

    async def test_successful_poll_returns_and_saves_delivery_analytics(self):
        instance = self.coordinator
        instance.devices = ["test"]
        instance.state = {"_loaded": True, "last_gallons": {}, "total_used": {}}
        instance.entry = types.SimpleNamespace(options={"capacity_unit_mode": "gal"})
        instance.store = types.SimpleNamespace(async_save=AsyncMock())
        instance.client = types.SimpleNamespace(async_get_device=AsyncMock(side_effect=[
            {"device": {"capacity": 320, "lastReading": {"tank": 25, "time_iso": "2024-12-12T07:22:28+00:00"}}},
            {"device": {"capacity": 320, "lastReading": {"tank": 75, "time_iso": "2024-12-13T07:22:28+00:00"}}},
            {"device": {"capacity": 320, "lastReading": {"tank": 70, "time_iso": "2024-12-14T07:22:28+00:00"}}},
        ]))
        self.assertEqual((await instance._async_update_data())["test"]["total_delivered_gal"], 0)
        delivery_result = (await instance._async_update_data())["test"]
        self.assertEqual(delivery_result["total_delivered_gal"], 160)
        self.assertEqual(delivery_result["total_used_gal"], 0)
        self.assertEqual(delivery_result["consumption_intervals"], [])
        consumption_result = (await instance._async_update_data())["test"]
        self.assertEqual(consumption_result["total_delivered_gal"], 160)
        self.assertEqual(consumption_result["total_used_gal"], 16)
        self.assertEqual(len(consumption_result["consumption_intervals"]), 1)
        self.assertEqual(instance.store.async_save.await_args.args[0]["total_delivered_gal"]["test"], 160)

    async def test_multi_tank_failure_does_not_save_partial_accounting(self):
        instance = self.coordinator
        instance.devices = ["test-a", "test-b"]
        instance.state = {"_loaded": True, "last_gallons": {}, "total_used": {}}
        instance.entry = types.SimpleNamespace(options={"capacity_unit_mode": "gal"})
        instance.store = types.SimpleNamespace(async_save=AsyncMock())
        instance.client = types.SimpleNamespace(async_get_device=AsyncMock(side_effect=[
            {"device": {
                "capacity": 320, "lastReading": {"tank": 60, "time_iso": "2024-12-12T07:22:28+00:00"},
            }},
            backoff.TransientApiError("rate_limited", 10800),
        ]))
        with self.assertRaises(UpdateFailed) as caught:
            await instance._async_update_data()
        self.assertEqual(caught.exception.retry_after, 10800)
        self.assertEqual(instance.state, {"_loaded": True, "last_gallons": {}, "total_used": {}})
        instance.store.async_save.assert_not_awaited()
        self.assertEqual(instance.client.async_get_device.await_count, 2)
        self.assertEqual(instance.api_backoff.failures, 1)


if __name__ == "__main__":
    unittest.main()

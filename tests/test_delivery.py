"""Regression tests for persistent reading and delivery accounting."""
import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "delivery", Path(__file__).resolve().parents[1] /
    "custom_components/tank_utility_ng/delivery.py"
)
delivery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delivery)


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 12, tzinfo=timezone.utc)
        self.state = {"last_gallons": {"tank": 80}, "total_used": {"tank": 500}}

    def read(self, level, hours=0, device="tank", capacity=320):
        return delivery.account_reading(
            self.state, device, self.now + timedelta(hours=hours),
            capacity, level, 5, 10
        )

    def test_migration_preserves_totals_and_does_not_invent_delivery(self):
        self.assertEqual(self.read(70), (0, 0, 500, None))
        self.assertEqual(self.state["last_gallons"]["tank"], 224)

    def test_delivery_and_consumption(self):
        self.read(25)
        delta, consumed, total, record = self.read(75, 2)
        self.assertEqual((delta, consumed, total), (160, 0, 500))
        self.assertEqual(record["delivery_quantity"], 160)
        self.assertEqual(record["tank_level_before"], 25)
        self.assertEqual(record["tank_level_after"], 75)
        self.assertEqual(record["detected_at"], (self.now + timedelta(hours=2)).isoformat())
        self.assertEqual(self.read(70, 4)[:3], (-16, 16, 516))
        self.assertEqual(self.state["last_delivery"]["tank"], record)

    def test_duplicate_stale_and_restart(self):
        self.read(25)
        record = self.read(75, 2)[3]
        self.state = json.loads(json.dumps(self.state))
        saved = json.dumps(self.state, sort_keys=True)
        self.assertEqual(self.read(75, 2), (0, 0, 500, record))
        with self.assertRaises(ValueError):
            self.read(10, 1)
        self.assertEqual(json.dumps(self.state, sort_keys=True), saved)

    def test_expiration_boundary_and_retained_record(self):
        self.read(25)
        record = self.read(75, 2)[3]
        self.assertFalse(delivery.delivery_active(record, self.now))
        self.assertTrue(delivery.delivery_active(record, self.now + timedelta(hours=25, minutes=59)))
        self.assertFalse(delivery.delivery_active(record, self.now + timedelta(hours=26)))
        self.assertEqual(delivery.delivery_attributes(record)["expires_at"],
                         (self.now + timedelta(hours=26)).isoformat())
        self.assertEqual(self.state["last_delivery"]["tank"], record)

    def test_invalid_readings(self):
        self.read(25)
        saved = json.dumps(self.state, sort_keys=True)
        for level in (-1, 101, float("nan")):
            with self.assertRaises(ValueError):
                self.read(level, 2)
        self.assertEqual(json.dumps(self.state, sort_keys=True), saved)
        self.assertIsNone(delivery.parse_timestamp("unknown"))
        self.assertIsNone(delivery.parse_timestamp("2026-12-12T00:00:00"))

    def test_independent_tanks_and_capacity_change(self):
        self.read(25)
        self.read(75, 2)
        self.read(30, 2, device="other")
        self.assertNotIn("other", self.state["last_delivery"])
        self.assertEqual(self.read(75, 4, capacity=500)[:3], (0, 0, 500))
        self.assertEqual(self.state["last_delivery"]["tank"]["delivery_quantity"], 160)


if __name__ == "__main__":
    unittest.main()

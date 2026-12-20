"""Offline tests for reading age and stale status."""
from datetime import datetime, timedelta, timezone
import importlib
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

root = Path(__file__).resolve().parents[1] / "custom_components/tank_utility_ng"
package = types.ModuleType("test_ng_freshness")
package.__path__ = [str(root)]
with patch.dict(sys.modules, {package.__name__: package}):
    helpers = importlib.import_module("test_ng_freshness.diagnostics")


class ReadingFreshnessTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 18, 15, tzinfo=timezone.utc)

    def test_age_in_hours_and_timezone(self):
        self.assertEqual(helpers.reading_age_hours("2026-12-18T09:30:00-05:00", self.now), 0.5)

    def test_exact_stale_threshold(self):
        timestamp = "2026-12-16T15:00:00+00:00"
        self.assertFalse(helpers.reading_stale(timestamp, self.now - timedelta(seconds=1), 48))
        self.assertTrue(helpers.reading_stale(timestamp, self.now, 48))

    def test_age_advances_without_a_new_reading(self):
        timestamp = "2026-12-16T16:00:00Z"
        self.assertEqual(helpers.reading_age_hours(timestamp, self.now), 47)
        self.assertEqual(helpers.reading_age_hours(timestamp, self.now + timedelta(minutes=15)), 47.25)
        self.assertTrue(helpers.reading_stale(timestamp, self.now + timedelta(hours=1), 48))

    def test_custom_threshold(self):
        timestamp = "2026-12-17T15:00:00Z"
        self.assertTrue(helpers.reading_stale(timestamp, self.now, 24))
        self.assertFalse(helpers.reading_stale(timestamp, self.now, 72))

    def test_missing_invalid_naive_and_future_are_unknown(self):
        for timestamp in (None, "", "not a date", "2026-12-18T13:00:00", "2026-12-19T15:00:00Z"):
            with self.subTest(timestamp=timestamp):
                self.assertIsNone(helpers.reading_age_hours(timestamp, self.now))
                self.assertIsNone(helpers.reading_stale(timestamp, self.now, 48))

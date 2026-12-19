"""Offline regression tests for estimated deliveries and observed rates."""
from datetime import datetime, timedelta, timezone
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "tank_ng_historical_accounting", Path(__file__).resolve().parents[1] /
    "custom_components/tank_utility_ng/delivery.py"
)
delivery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delivery)


class HistoricalAnalyticsTests(unittest.TestCase):
    def setUp(self):
        self.start = datetime(2026, 11, 1, 12, tzinfo=timezone.utc)
        self.state = {}

    def reading(self, gallons, hours, device="tank", capacity=320):
        return delivery.account_reading(
            self.state, device, self.start + timedelta(hours=hours),
            capacity, gallons / capacity * 100, 5, 10,
        )

    def rate(self, days, hours, device="tank"):
        return delivery.rolling_consumption(
            self.state.get("consumption_intervals", {}).get(device, []),
            self.start + timedelta(hours=hours), days
        )

    def test_deliveries_accumulate_separately_from_consumption(self):
        self.reading(100, 0)
        self.reading(180, 24)
        self.reading(175, 48)
        self.reading(225, 72)
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 130)
        self.assertEqual(self.state["total_used"]["tank"], 5)
        self.assertEqual(self.state["last_delivery"]["tank"]["delivery_quantity"], 50)

    def test_restart_duplicate_and_old_reading_do_not_double_count(self):
        self.reading(100, 0)
        self.reading(180, 24)
        self.state = json.loads(json.dumps(self.state))
        before = json.dumps(self.state, sort_keys=True)
        self.reading(180, 24)
        with self.assertRaises(ValueError):
            self.reading(190, 12)
        self.assertEqual(json.dumps(self.state, sort_keys=True), before)
        self.reading(200, 48)
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 100)

    def test_upgrade_without_counter_does_not_backfill_old_delivery(self):
        self.reading(100, 0)
        self.reading(180, 24)
        del self.state["total_delivered_gal"]
        del self.state["consumption_intervals"]
        self.reading(180, 24)
        self.assertNotIn("total_delivered_gal", self.state)
        self.reading(175, 48)
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 0)
        self.assertEqual(self.state["total_used"]["tank"], 5)
        self.assertEqual(self.state["last_delivery"]["tank"]["delivery_quantity"], 80)
        self.reading(230, 72)
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 55)

    def test_small_upward_fluctuation_does_not_count_as_delivery(self):
        self.reading(100, 0)
        self.reading(102, 24)
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 0)

    def test_small_rebound_never_counts_twice_as_consumption(self):
        self.reading(100, 0)
        self.reading(98, 24)
        self.reading(101, 48)
        self.state = json.loads(json.dumps(self.state))
        self.assertEqual(self.reading(98, 72)[1], 0)
        self.assertAlmostEqual(self.reading(97, 96)[1], 1)
        self.assertAlmostEqual(self.state["total_used"]["tank"], 3)
        self.assertAlmostEqual(self.state["last_gallons"]["tank"], 97)
        self.assertAlmostEqual(self.state["consumption_baseline_gal"]["tank"], 97)

    def test_adjacent_readings_still_control_delivery_detection(self):
        self.reading(100, 0)
        self.reading(105, 24)
        # Cumulative upward drift is not a qualifying adjacent jump.
        self.reading(110, 48)
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 0)
        self.assertEqual(self.state["consumption_baseline_gal"]["tank"], 100)
        # A real adjacent increase is counted exactly once.
        self.reading(150, 72)
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 40)
        self.assertEqual(self.state["consumption_baseline_gal"]["tank"], 150)
        self.reading(148, 96)
        self.assertEqual(self.state["total_used"]["tank"], 2)

    def test_previous_timestamped_state_migrates_baseline(self):
        self.reading(100, 0)
        self.reading(97, 24)
        del self.state["consumption_baseline_gal"]
        self.reading(95, 48)
        self.assertEqual(self.state["total_used"]["tank"], 5)
        self.assertEqual(self.state["consumption_baseline_gal"]["tank"], 95)

    def test_complete_7_day_rate(self):
        for day in range(8):
            self.reading(200 - day * 2, day * 24)
        self.assertEqual(self.rate(7, 7 * 24), {
            "rate_gpd": 2.0, "observed_hours": 168.0, "coverage_percent": 100.0
        })

    def test_complete_30_day_rate_and_retention(self):
        for day in range(36):
            self.reading(250 - day * 2, day * 24)
        self.assertEqual(self.rate(30, 35 * 24), {
            "rate_gpd": 2.0, "observed_hours": 720.0, "coverage_percent": 100.0
        })
        self.assertEqual(len(self.state["consumption_intervals"]["tank"]), 30)

    def test_delivery_interval_excluded_from_rolling_average(self):
        self.reading(100, 0)
        self.reading(180, 24)
        for day in range(2, 8):
            self.reading(180 - (day - 1) * 2, day * 24)
        rate = self.rate(7, 7 * 24)
        self.assertEqual(rate["rate_gpd"], 2.0)
        self.assertEqual(rate["observed_hours"], 144.0)
        self.assertEqual(rate["coverage_percent"], 85.7)

    def test_stale_rate_decays_without_a_new_reading(self):
        for day in range(8):
            self.reading(200 - day * 2, day * 24)
        self.assertEqual(self.rate(7, 7 * 24)["rate_gpd"], 2.0)
        self.assertIsNone(self.rate(7, 9 * 24)["rate_gpd"])

    def test_sparse_and_long_gap_readings_are_unknown_not_zero(self):
        self.reading(200, 0)
        self.reading(190, 7 * 24)
        self.assertEqual(self.state["total_used"]["tank"], 10)
        self.assertEqual(self.rate(7, 7 * 24), {
            "rate_gpd": None, "observed_hours": 0.0, "coverage_percent": 0.0
        })

    def test_partial_window_is_not_interpolated(self):
        self.reading(200, 0)
        self.reading(196, 48)
        for day in range(3, 8):
            self.reading(196 - (day - 2) * 2, day * 24)
        # Beginning of this window sits inside the first 48-hour interval.
        rate = self.rate(7, 7 * 24 + 1)
        self.assertEqual(rate["observed_hours"], 120.0)
        self.assertIsNone(rate["rate_gpd"])

    def test_exact_threshold_and_healthy_zero_consumption(self):
        self.reading(200, 0)
        for hours in range(24, 121, 24):
            self.reading(200, hours)
        self.reading(200, 134.4)
        self.assertEqual(self.rate(7, 168)["coverage_percent"], 80.0)
        self.assertEqual(self.rate(7, 168)["rate_gpd"], 0.0)

    def test_capacity_change_resets_rates_but_preserves_totals(self):
        self.reading(100, 0)
        self.reading(180, 24)
        self.reading(170, 48)
        self.assertTrue(self.state["consumption_intervals"]["tank"])
        self.reading(220, 72, capacity=500)
        self.assertEqual(self.state["consumption_intervals"]["tank"], [])
        self.assertEqual(self.state["total_delivered_gal"]["tank"], 80)
        self.assertEqual(self.state["total_used"]["tank"], 10)

    def test_tanks_remain_independent(self):
        for day in range(8):
            self.reading(200 - day, day * 24, device="a")
            self.reading(250 - day * 3, day * 24, device="b")
        self.assertEqual(self.rate(7, 168, "a")["rate_gpd"], 1.0)
        self.assertEqual(self.rate(7, 168, "b")["rate_gpd"], 3.0)
        self.reading(270, 192, device="b")
        self.assertEqual(self.state["total_delivered_gal"]["a"], 0)
        self.assertEqual(self.state["total_delivered_gal"]["b"], 41)

    def test_invalid_intervals_do_not_create_false_coverage(self):
        now = self.start + timedelta(days=7)
        overlapping = [
            {"start": self.start.isoformat(), "end": (self.start + timedelta(days=2)).isoformat(), "consumed_gal": 4},
            {"start": self.start.isoformat(), "end": (self.start + timedelta(days=2)).isoformat(), "consumed_gal": 4},
            {"start": "bad", "end": now.isoformat(), "consumed_gal": 1},
            {"start": (now - timedelta(days=1)).isoformat(), "end": now.isoformat(), "consumed_gal": float("nan")},
        ]
        result = delivery.rolling_consumption(overlapping, now, 7)
        self.assertEqual(result["observed_hours"], 48.0)
        self.assertIsNone(result["rate_gpd"])


if __name__ == "__main__":
    unittest.main()

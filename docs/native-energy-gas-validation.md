# Native Energy Gas alpha validation

Production baseline: v0.6.4. Alpha branch only. The adapter targets explicitly reviewed frontend builds 20261125.5 and 20261125.7. The relevant Gas strategy, Energy dashboard strategy, Energy panel, strategy loader, energy data, card visibility and card creation files are byte-identical across the two upstream tags. Initial reference:
- https://github.com/home-assistant/frontend/blob/20261125.5/src/panels/energy/strategies/gas-view-strategy.ts
- https://github.com/home-assistant/frontend/blob/20261125.5/src/panels/energy/strategies/energy-dashboard-strategy.ts
- https://github.com/home-assistant/core/blob/2026.1.0/homeassistant/components/frontend/__init__.py

Native placement is not a supported public Energy extension hook. The alpha wraps only the runtime Gas strategy generator, and only augments its known generated layout when invoked from the Energy panel. It does not modify source files in Home Assistant, save dashboard configuration or write Energy preferences.

## Acceptance

- Confirm installed alpha version and frontend build (browser console or HA system information).
- With both options off, restart and reload; native dashboard and existing manual cards remain unchanged.
- Configure an existing Tank Utility NG Gas Consumption statistic in Energy → Gas.
- Enable experimental gauges, restart, hard-reload Safari and open Energy → Gas.
- Exactly one gauge appears for the configured tank, even if two equivalent counters for it are configured. Gauge is labelled as current; changing historical range does not change current readings.
- Other native Gas cards remain present and usable; electricity, water, overview, unrelated dashboards unchanged.
- Add a second configured tank if available; no gauge for a tank not selected as a Gas source.
- Enable optional analytics; restart/reload; verify native date selection controls its charts. No second date selector.
- Check non-admin/entity permissions if applicable. Unreadable required sensors must not expose or produce a gauge.
- Navigate away/back, reload, change Gas preferences, then revisit; no duplicated gauge.
- Disable experimental options; restart/reload; native Gas dashboard restored.
- Check browser console for incompatibility or duplicate element errors. Unsupported versions must not inject.
- Verify cumulative sensor IDs, readings, statistics history and gas source preferences remain unchanged.

Failure/rollback: disable the experimental options, restart and reload. If needed reinstall stable v0.6.4 via HACS; do not delete the config entry or Recorder data.

CI tests simulate discovery and strategy results, not a real frontend. Publication of an alpha does not imply acceptance.

## Alpha 1 live diagnosis / Alpha 2 retest

On HA Core 2026.12.3 with frontend 20261125.7, the module was loaded, the Gas strategy wrapped, one tank discovered, the configured gas source matched, and all three required states were present. Alpha 1 returned the original view because its allowlist contained only 20261125.5. No new frontend error was reported other than the expected incompatibility warning.

Alpha 2 adds only the reviewed 20261125.7 build; other patch versions still fail closed. Source comparison reference: https://github.com/home-assistant/frontend/compare/20261125.5...20261125.7

Retest with gauge option enabled and optional analytics off. Verify the installed module URL ends in ?v=0.7.0-a.2, no unsupported-version warning appears, and exactly one gauge is actually rendered in Energy → Gas. The informational message about view preparation confirms config generation only, not DOM rendering. Navigate away/back, change the historical range, and refresh; verify gauge remains unique and current. Then test optional history independently. Do not change Energy sources or recreate the integration.

## Alpha 3: native history rendering

Alpha 2 reported successful view preparation with one tank gauge. The inserted optional custom history card displayed "Native Energy charts are unavailable in this dashboard context." Alpha 3 bypasses the nested helper dependency and generates top-level native statistics graphs (daily mean/change/change/min), sharing energy_dashboard. The native frontend 20261125.7 statistics-graph implementation supports energy_date_selection and collection_key.

Retest actual gauge rendering, four native charts when all entities are readable, date range changes, no duplicate selector or graphs after refresh/navigation, and existing manual analytics. Disabling history must retain the gauge. Native history uses separate native charts, not the standalone combined canvas chart, correlation or custom range controls. Live rendering is not proven by offline config tests.

## Alpha 4: last filled date

Alpha 3 was reported 10/10 PASS for single-tank automatic placement, all native history charts, date synchronization, current gauge independence, duplicate prevention, standalone dashboard and clean frontend. Alpha 4 adds the existing persistent delivery timestamp to the current gauge only. Verify Last filled appears beside the estimated refill metric; if no delivery is recorded it must say Not recorded. Existing manual gauges with delivery configured should show the same recorded detection date without YAML changes. Actual delivery after expiration/restart remains observational; do not simulate production refills. Verify selected historical date does not change Last filled. Multiple-tank and restricted-user live acceptance remain pending.

### Alpha 4 presentation checks

Verify average use, gas total and energy values have two decimal places with locale grouping, temperature one decimal, capacity up to two, and the existing Last filled and Estimated refill dates are readable. Test at narrow and wide card widths in light and dark themes. Check horizontal, vertical and manifold artwork remains intact and correctly filled; the delivery animation retains its full canvas. The owner's acceptable delivery detection tolerance is 24–48 hours, dependent on available readings; no guarantee of detection during an outage and no changes to the existing polling or 24-hour indicator expiry. Do not change production sensor values for testing. Native chart placement and date selection logic remain unchanged from accepted alpha 3.

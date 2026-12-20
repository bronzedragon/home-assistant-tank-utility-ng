# Native Energy Gas alpha validation

Production baseline: v0.6.4. Alpha branch only. The adapter targets frontend 20261125.5 as reviewed in the upstream tag:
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

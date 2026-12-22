# Tank Utility NG

A modern Home Assistant custom integration for Tank Utility propane tank monitors.

> **Experimental development version 0.7.0-a.4:** Native Energy Gas enhancement; stable v0.6.4 remains the production baseline. See
> [release validation](docs/release-validation.md) before upgrading a live installation.

## Features

- UI configuration and options flows
- Tank level, temperature, capacity, and orientation
- Average consumption and estimated refill date
- Gallons remaining and propane kWh equivalence
- Energy Dashboard-compatible cumulative gas and energy sensors
- Persistent delivery timestamp, estimated delivery quantity, and cumulative delivered gallons
- Native 45-day statistics charts and coverage-qualified 7/30-day consumption averages
- Battery, Wi-Fi telemetry, reading freshness, and API poll diagnostics
- Automatic session renewal and Home Assistant reauthentication
- Automatic temperature and volume-unit handling
- Configurable polling with conservative adaptive backoff for rate limits and outages
- Entity-ID migration guidance
- Local Home Assistant brand icon support
- HACS-managed installation and updates
- **Included `tank-utility-ng-analytics` card** with aligned daily history, selectable ranges, delivery markers, automatically matched tank temperature (with external sensor override) and native Energy date-selector mode
- **Included `tank-utility-ng-gauge` Lovelace card** with capacity/orientation-aware tank artwork, static fill level, gauge colors, and delivery highlighting

## Experimental native Energy → Gas (0.7.0-a.4)

This alpha is opt-in and limited to the explicitly reviewed Home Assistant frontend builds `20261125.5` and `20261125.7`. It adds a current-level gauge for each enabled Tank Utility NG tank whose actual cumulative gas/energy/propane statistic is configured as a **Gas** source. It does not add gas sources, modify energy preferences, alter statistics, or patch Home Assistant files. The native Gas view strategy is extended at runtime through a version-gated adapter; this is not an official Energy card extension API.

1. Back up Home Assistant and install the alpha.
2. Ensure the Tank Utility NG gas-consumption sensor is already selected under Settings → Dashboards → Energy → Gas.
3. Open the Tank Utility NG integration options and enable **Experimental: automatically show tank gauges on Energy → Gas**. Optionally enable native history as well.
4. Restart Home Assistant and fully reload the browser. Open Energy → Gas. If the page loaded before the experimental module, navigate away and back after reloading.

The current-level gauge is intentionally independent of the selected historical date. Optional history is rendered as built-in statistics-graph cards directly in the native Gas view and shares its existing Energy date selector. No Lovelace card helpers are required; the standalone combined analytics card is unchanged. Multiple tanks are matched by exact statistic IDs and registry identity, not name prefixes. Nonmatching, disabled, missing or unreadable tanks are skipped. A failed or unsupported adapter leaves the original Gas view unchanged; browser console warnings indicate incompatibility.

To disable, turn off the experimental options, restart and reload the browser. The ordinary bundled manual cards remain available. Other frontend builds are intentionally not enabled until reviewed. Alpha 1 live discovery and strategy installation passed on Core 2026.12.3 / frontend 20261125.7, but gauge placement was blocked by the old allowlist. Alpha 2 added that reviewed build and live diagnostics confirmed view preparation with one gauge. Optional nested analytics failed to initialize charts in the native panel. Alpha 3 creates native statistics cards directly; rendering, synchronization and duplicate prevention remain to be verified.

## HACS installation

1. In HACS, open **Custom repositories**.
2. Add `https://github.com/bronzedragon/home-assistant-tank-utility-ng`.
3. Select **Integration** as the repository type.
4. Open **Tank Utility NG** in HACS and choose **Download**.
5. Restart Home Assistant.
6. Add or manage the integration under **Settings → Devices & services**.

The integration serves and registers both bundled Lovelace cards automatically when Lovelace resources are storage-managed. On upgrade it updates the existing integration-owned resource URLs to the installed manifest version, and removes duplicates of those exact local bundled paths only. Legacy standalone copies under `/local/` or `/hacsfiles/` with matching filenames are warned about but never automatically removed. Other resources are untouched. Reload the browser after upgrading; an already-defined custom element cannot be replaced in the current page.

For YAML-managed resources, manage these modules yourself and update the version parameter when upgrading:

- `/tank_utility_ng/frontend/tank-utility-ng-gauge.js?v=0.6.4`
- `/tank_utility_ng/frontend/tank-utility-ng-analytics.js?v=0.6.4`

Replace the version parameter with the actual installed version.

### Migrating an existing manual installation

If Tank Utility NG is already installed manually, do **not** delete its Home Assistant config entry. Back up `/config/custom_components/tank_utility_ng`, then let HACS download the integration over the same component directory and restart Home Assistant. The existing config entry and entities are retained because HACS is changing the code deployment method, not the Home Assistant configuration entry.

## Energy Dashboard

All three cumulative consumption views represent the same estimated propane usage:

- **Propane Consumption** — US gallons, total increasing; useful for the analytics card.
- **Gas Consumption** — ft³, gas device class, total increasing; recommended for the native Energy Dashboard gas source.
- **Energy Consumption** — kWh propane-energy equivalent, total increasing; useful for comparisons, but do not add it as a separate electrical consumption source if Gas Consumption already represents that propane use.

Energy Remaining is a fuel inventory estimate, not a cumulative consumption meter.
Version 0.6.4 retains the existing sensor unique IDs, device classes, state classes,
units, and conversion factors to avoid disturbing Recorder statistics.

## Included Lovelace card

```yaml
type: custom:tank-utility-ng-gauge
tank_level: sensor.house_tank_tank_level
gallons_remaining: sensor.house_tank_gallons_remaining
tank_capacity: sensor.house_tank_tank_capacity
delivery: binary_sensor.house_tank_delivery_detected
```

`orientation` normally comes directly from the `orientation` attribute of the configured `tank_capacity` sensor. You can instead provide an orientation entity explicitly:

```yaml
orientation: sensor.house_tank_tank_capacity_orientation
```

The card automatically selects the nearest included tank artwork for the reported capacity. Included horizontal artwork covers 250, 320, 500, 1000, 1500, 2000, and 4000 gallon tanks. Included vertical/manifold artwork covers 50, 120, 240 (2×120), 360 (3×120), and 480 (4×120) gallon configurations.

Fill color defaults to red through 25%, amber through 50%, and green above 50%. A detected delivery is highlighted for up to 24 hours when a delivery timestamp is available, with backward-compatible behavior for the current delivery binary sensor. Missing or unavailable readings display an unknown level rather than a false 0%.

Gauge readings are displayed above the original tank artwork in theme-aware text to avoid overlap with the valve or manifold. Optional `title` sets the heading. Set `level_decimals` (default 1) or `volume_decimals` (default 2) to an integer from 0 through 3 for maximum decimal precision. `show_volume_unit: false` hides the unit; otherwise the entity's unit is used, with gallons as the fallback.

Optional gauge entities and actions:

```yaml
type: custom:tank-utility-ng-gauge
tank_level: sensor.house_tank_tank_level
gallons_remaining: sensor.house_tank_gallons_remaining
tank_capacity: sensor.house_tank_tank_capacity
delivery: binary_sensor.house_tank_delivery_detected
reading_stale: binary_sensor.house_tank_reading_stale
api_connected: binary_sensor.house_tank_api_connected
average_consumption: sensor.house_tank_average_consumption
gas_consumption: sensor.house_tank_gas_consumption
energy_consumption: sensor.house_tank_energy_consumption
energy_remaining: sensor.house_tank_energy_remaining
tank_temperature: sensor.house_tank_tank_temperature
last_delivery: sensor.yard_west_house_tank_last_delivery
estimated_refill_date: sensor.house_tank_estimated_refill_date
```

Summary values use locale-aware grouping and two decimal places (tank temperature: one; capacity: up to two). Units remain the sensor's reported units. Missing numeric values display an em dash. The responsive summary wraps long values instead of truncating them, and the original tank artwork uses the current theme text color. All fill calculations and delivery highlighting remain unchanged.

The optional `last_delivery` timestamp entity displays **Last filled** in the Home Assistant timezone. Native Gas gauges discover it automatically. Existing manual cards with `delivery` configured also display the stored `detected_at` attribute when no explicit `last_delivery` is configured, including after the delivery indicator expires. No recorded timestamp shows `Not recorded`; missing or unavailable explicit entities and invalid timestamps show `Unavailable`. This is the reading date when the delivery was detected, not necessarily the actual truck arrival date. No historical dates are inferred or backfilled.

The gauge opens native more-info on a tank tap or keyboard activation; History
uses the configured history entity, gas total, energy total, or tank level.
The optional Energy button navigates to the native Energy dashboard. Use
`show_energy_link: false` to hide it, `energy_dashboard_path` for a local dashboard
path, and `tap_action` with action `more-info`, `navigate`, `url`, or `none`.
The `url` action accepts HTTP(S) URLs only. Optional summary entities remain
user-configurable. Replace sample entity IDs with your actual ones.

## Delivery tracking

The existing Delivery Detected binary sensor remains on for 24 hours from
the monitor reading that indicates a delivery, then turns off automatically
without another API poll. Its attributes retain the last detected delivery
timestamp, expiration time, estimated gallons, and before/after levels.

Two additional sensors expose Last Delivery (timestamp) and Last Delivery
Quantity (estimated US gallons). These retain their values after expiration and
across restarts. The reading timestamp is not the exact time the delivery truck
arrived. Quantity is estimated from the change in measured tank volume.

On upgrade, existing cumulative consumption is preserved. The first valid
reading establishes a timestamped baseline without counting an unknown
pre-upgrade interval or fabricating a past delivery. Historical deliveries are
not backfilled. Duplicate and out-of-order readings cannot create additional
deliveries. The bundled card uses the existing delivery entity configuration.

A separate accepted consumption baseline prevents small upward level fluctuations
from being charged again when the level falls back. Delivery detection still uses
adjacent raw readings and resets the accepted baseline only on a qualifying
refill or a capacity change. No cumulative totals are reset or retroactively
corrected. Small real fills below the configured detection threshold can be
treated as fluctuation; the rate remains an estimate. Last Delivery, Last Delivery
Quantity, cumulative delivered gallons and the expiring delivery binary sensor
retain their cached known values during a failed poll.

## Historical analytics

Tank Utility NG uses Home Assistant's Recorder statistics rather than
inventing daily meter readings or downloading additional cloud history.

| Entity (name suffix) | Meaning |
| --- | --- |
| Propane Consumption | Existing lifetime estimated gallons consumed; unchanged |
| Propane Delivered | New cumulative estimated gallons of qualifying detected refills |
| Consumption 7 Day Average | Observed rolling consumption rate (gal/day) over the last seven days |
| Consumption 30 Day Average | Observed rolling consumption rate (gal/day) over the last thirty days |
| Last Delivery | Timestamp of most recent detected delivery |
| Last Delivery Quantity | Estimated gallons of that delivery, not an accumulating counter |

Propane Delivered is a separate `total_increasing` sensor in US gallons,
using the same refill detection criteria as the existing delivery sensor.
It starts recording new detected deliveries from installation of this feature;
it does not backfill an earlier delivery. The delivered total and rolling
observation series persist with the existing accounting state. A qualifying
delivery increments the delivered total once; duplicate readings, capacity
changes and unqualified upward fluctuations cannot increment it. Consumption,
gas volume and energy totals retain their existing behavior. Home Assistant
establishes a statistics baseline at the first recorded value, so a delivery
detected before that baseline may not appear as a daily change.

The rolling rates are intentionally conservative: a reading interval is
included only if its two observations span no more than 48 hours, it is
entirely within the rolling window, its capacity did not change, and no
delivery was detected in that interval. The rate is estimated gallons used
divided by the observed duration, expressed as gallons per 24 hours. Rates
remain unknown until at least 80% of the window is covered. The sensors expose
the coverage percentage, observed hours, and minimum coverage. They update
locally every 15 minutes from cached observations without additional API
requests. Missing intervals are not treated as zero, and consumption across
a missing interval is not interpolated. If the configured capacity changes,
the rolling observation series starts again without resetting either
cumulative total. The 48-hour analytical gap is independent of the stale
reading alert option. These new rolling rates are not additional metered
Energy Dashboard sources. The existing vendor-reported Average Consumption
sensor is unchanged.

### Native historical dashboard

The [45-day historical card](examples/history-card.yaml) uses built-in Home
Assistant statistics graphs for the tank's daily mean level, daily change
in cumulative consumption, and daily change in cumulative deliveries. The
optional [outdoor temperature card](examples/outdoor-temperature-card.yaml)
shows daily observed minimum temperature from an existing local temperature
sensor.

1. Copy the YAML into a Manual card on your dashboard.
2. Replace the example `sensor.house_tank_...` and `binary_sensor.house_tank_...`
   IDs with the actual entity IDs shown under your tank's device page. New
   entities may use the monitor's short ID instead of the existing device
   name. For the optional temperature card, choose an existing outdoor
   sensor with a numeric measurement state class.
3. Ensure Recorder includes the source entities and allow long-term statistics
   to compile.

Consumption and delivered gallons use **change**, not **sum** or **mean**, of
their cumulative statistics. The graphs group readings using the time they
are recorded in Home Assistant; if a delayed poll discovers a change, it
will appear on the poll's recorded day, not necessarily on the day the tank
was physically used or refilled. Daily bars are estimates and may span
several days of actual activity after a monitoring outage. No historical
delivery data is fabricated. Current rolling averages additionally show
coverage based on actual monitor reading times, and build up from the new
observations. An outdoor temperature chart depends on your chosen sensor's
recording coverage.

The graphs intentionally use separate native charts for percentage,
consumption, deliveries and temperature so each series has a readable
scale. No additional custom card dependency is required.

### Bundled analytics card

The [combined analytics example](examples/analytics-card.yaml) uses
`custom:tank-utility-ng-analytics` to show aligned daily series and
delivery-day markers from Home Assistant Recorder. It supports 7-, 30-,
90-, and 365-day windows (inclusive of today). Click/tap a chart day or
use the date and previous/next controls to read the actual recorded
statistics. Daily consumption and delivery bars use cumulative-statistic
changes, rather than treating unknown values as zero or displaying
lifetime totals as daily usage. The temperature series uses daily
minimum values; only configure an existing outdoor temperature sensor
that has long-term statistics. Day grouping follows Home Assistant's
configured time zone, not the browser's local time zone.

```yaml
type: custom:tank-utility-ng-analytics
title: House tank analytics
tank_level: sensor.house_tank_tank_level
consumption: sensor.house_tank_propane_consumption
deliveries: sensor.house_tank_propane_delivered_gal_total
days: 30
```

Only `tank_level` (percent measurement) and `consumption` (cumulative
US gallons) are required. Deliveries are optional. Replace the sample IDs
with the actual IDs in your installation. Select a gallons consumption
sensor, not the cumulative gas or energy equivalent.

By default the card finds the monitor's own temperature measurement using
the full device identifier and Tank Utility temperature attributes shared
with the selected tank. Renamed entities are supported, and if there are
zero or multiple matching sensors the card does not guess. It checks for
a changed source when the chart is refreshed and periodically (up to five
minutes); no additional cloud or registry API calls are made. The series
is labelled **Minimum tank temperature**. The lowest observed monitor
temperature on a Recorder day is not necessarily the ambient air minimum.

To override the source, set `outdoor_temperature: sensor.your_outdoor_temperature`.
The existing option is retained for backward compatibility; it can also
explicitly select the monitor temperature sensor. To disable temperature
comparison altogether, set `outdoor_temperature: false`.

When both a delivery counter and a resolved temperature sensor are
available, the card reports descriptive Pearson correlation between
daily minimum recorded temperature and recorded gallons consumed. It requires at least seven
matched, completed days with a known zero delivery change, excludes
today and missing data, and suppresses the result when either series has
no variability. This association uses recorded poll-day values and is not
a weather forecast, a causal estimate, or a correction of energy totals.

The combined chart uses the authenticated Home Assistant Recorder
WebSocket API for only the configured statistic IDs; it does not connect
to Tank Utility or any additional cloud service. Requests are refreshed
at most every five minutes in normal operation, with local range changes
and manual refresh on demand. Obsolete responses are discarded. The
frontend has no third-party chart-library dependency.

#### Energy date selection

For a dashboard view with Home Assistant's Energy date selection, use
[analytics-energy-card.yaml](examples/analytics-energy-card.yaml) and
set `energy_date_selection: true`. In this mode, the card deliberately
delegates to native statistics-graph cards and the native Energy date
selector, rather than relying on private frontend collection internals.
The native graphs share the selector's date range. Set
`show_date_selector: false` to use an existing selector on the same
dashboard; if using a custom collection key, match it on the selector
and card (for example `energy_propane`). The combined canvas, standalone
range controls, and descriptive correlation are only available in the
default combined mode.

## API diagnostics

Last Successful Poll records when Home Assistant finished a successful device
refresh. Last Reading continues to report when the tank monitor measured the
level. Last Successful Authentication records a successful session renewal
during the current integration runtime as observed on a successful poll, and
may initially be unknown when an existing session is reused. Both timestamps
remain visible if a later poll fails. Diagnostic timestamps do not modify consumption
totals. The integration’s application-level authentication and API debug messages
exclude response bodies, session credentials and sensitive request URLs.

Reading Age shows the elapsed hours since the last valid monitor reading.
Reading Stale is a problem binary sensor that turns on at a configurable
age threshold (48 hours by default, adjustable from 6 to 168 hours in options).
Both are refreshed locally every 15 minutes and remain usable during a failed
poll when a cached reading is available. Last Reading also retains its cached
timestamp. No additional API requests are needed for these timer updates.
API Connected indicates whether the most recent full coordinator poll succeeded;
it is not a continuous network connectivity test. A successful API poll can
still return an old monitor reading.

If a data request receives a 401, the client makes one session renewal using
the configured credentials and retries that read once. A denied request (403),
failed authentication, or repeated 401 requires reauthentication through
Home Assistant. Reauthentication preserves the configured devices and options.
Other HTTP failures are not immediately retried. These diagnostics and
renewal behavior do not change delivery or consumption accounting.

### API cooldown and outage recovery

When a coordinated refresh receives HTTP 429, a 5xx server error, or a
connection failure or timeout, Tank Utility NG postpones further refreshes.
The first wait is at least the configured normal polling interval. Consecutive
transient failures double the locally generated delay (up to 24 hours); a valid
longer server `Retry-After` delay takes precedence. Both seconds and HTTP
dates are supported. With the default two-hour interval, successive waits
are 2, 4, 8, 16, and 24 hours unless the server requires a longer wait.

An early manual entity refresh during a cooldown does not send any request
to the service. Cooling down does not trigger reauthentication or change
the consumption totals. The normal interval resumes only after a successful
complete refresh. Authentication failures continue to use the reauthentication
flow; other non-transient errors continue with normal polling.

API Backoff Active shows whether the local cooldown is in effect, with
`reason` (rate_limited, service_unavailable, or connection_error) and
`consecutive_failures` attributes. Next API Retry shows the earliest eligible
retry timestamp while cooling down, rather than a guaranteed exact poll time.
The diagnostic entities are updated locally each minute, without API requests.
They remain available during a failed poll when a device has cached data.

Cooldown and failure streak are runtime-local but retained per configuration
entry across setup retries and reloads. This also prevents older supported
Home Assistant releases from making a new request prematurely when they retry
initial setup. Restarting Home Assistant resets the local in-memory cooldown.
The adaptive policy applies to coordinator polling, not interactive configuration
or reauthentication flows. Initial platform setup reuses the first successful
coordinator refresh instead of requesting another cloud update. No new cloud
endpoints are used.

## Manual installation

Manual installation remains possible for development and recovery:

1. Copy `custom_components/tank_utility_ng` to `/config/custom_components/`.
2. Restart Home Assistant.
3. Add the integration from **Settings → Devices & services**.

For normal use, HACS is the recommended installation and update method.

## Versioning

GitHub releases use tags matching the integration version in `manifest.json`.
Release candidates have prerelease tags such as `v0.6.4-rc.3` and are explicitly
marked non-production ready when published. Enable prereleases for Tank
Utility NG in HACS to test them; stable publication follows release validation. The original consolidation branch name is retained
for the existing PR; released tags are never moved.

## Support

Use the GitHub issue tracker for bug reports and feature requests.

## Status

Beta. This is an independent community integration and is not affiliated with Tank Utility or Home Assistant.

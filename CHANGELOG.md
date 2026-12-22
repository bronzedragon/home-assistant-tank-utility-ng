# Changelog

## 0.7.0-a.4 — gauge presentation and last filled date

- Show the persistent Last Delivery timestamp as Last filled on the native and standalone gauge.
- Discover the timestamp through the existing exact registry identity and permission checks.
- Older manual gauge configurations use the persistent delivery detected_at attribute, not binary state transitions.
- Show Not recorded or Unavailable for missing history and invalid/unavailable readings; no fabricated refill dates.
- Format the date in the Home Assistant timezone and retain the existing estimated refill date separately.
- Locale-aware grouped summary numbers with two decimals, temperature with one, and capacity shown up to two decimals.
- Responsive wrapping summary, compact artwork bounds, and theme-aware outline color without altering the original SVG assets or fill coordinates.
- Preserve the full artwork canvas during the existing delivery animation.
- No new entity or accounting changes; alpha 3 native placement and history logic preserved.

## 0.7.0-a.3 — native Gas history rendering

- Generate built-in statistics-graph cards directly in the Gas view, without nested custom analytics or Lovelace card helpers.
- Retain tank-specific history headings, daily mean tank level, propane usage change, detected delivery change and minimum recorded tank temperature.
- Share the existing Energy date selector; preserve native Gas cards and gauge-only mode.
- Leave the standalone combined analytics card and backend unchanged.
- Alpha 2 view preparation passed live; optional history initialization failed. Native chart rendering and date synchronization require live verification.

## 0.7.0-a.2 — reviewed frontend compatibility

- Add Home Assistant frontend 20261125.7 to the exact allowlist, retaining 20261125.5.
- The seven relevant upstream files (Gas and dashboard strategies, panel, strategy loader, energy data, card visibility and card creation) are byte-identical between these builds.
- Report the detected version when unsupported, distinguish invalid discovery and unmatched sources, and log successful view preparation (not a rendering claim).
- Regression tests cover both reviewed versions, unreviewed patch builds, and the reported mixed-prefix single-tank configuration with analytics disabled.
- Alpha 1 live diagnostics confirmed strategy installation, tank discovery, source matching and required states; placement was stopped by the version guard.
- No backend accounting, entity metadata or Energy preference changes. Live gauge placement and duplication checks remain pending.


## 0.7.0-a.1 — experimental native Energy Gas integration

- Opt-in per integration entry; disabled by default. Restart and browser reload required.
- Read-only authenticated tank card discovery using exact registry identities and entity read permissions.
- Automatically match configured Gas source statistic IDs and add one current-level gauge per tank.
- Optional history uses the native Energy date selector without creating a second selector.
- Preserve native cards, preferences and Recorder data; fail closed on unsupported frontend or discovery failure.
- Initial compatibility target: frontend 20261125.5. The strategy adapter is private and experimental; real HAOS/Safari testing remains required.

## 0.6.4 — stable release preparation

Consolidates RC1–RC3 without additional runtime logic changes. Initial HAOS
migration, ongoing consumption accounting, Recorder history, combined analytics,
native Energy date selection, and all eight RC3 frontend acceptance checks
passed on the user's installation. Actual delivery and long-duration rolling
rate validation remain observational; no past delivery history is fabricated.
Automatic gauge placement in the native Energy Gas tab is deferred to a separate
experimental milestone. Stable publication requires final version CI and release
approval.

## 0.6.4-rc.3 — frontend upgrade and gauge readability

- Version both bundled resource URLs with the installed manifest version.
- Update existing storage-managed resource IDs in place; remove duplicates
  only for the exact integration-owned local module paths.
- Warn about obsolete standalone copies; retain unrelated and YAML-managed
  resources without modification. Reload the browser after an upgrade.
- Move tank readings into a theme-aware header above the original artwork;
  use compact artwork sizing, configurable decimal precision, and volume units.
- Add optional title, tank temperature and estimated refill date.
- No changes to consumption accounting, entity IDs or statistics metadata.
- Native Gas tab automatic placement remains a separate experimental milestone.


## 0.6.4-rc.2 — analytics temperature refinement

- Automatically select the unique Tank Utility temperature sensor matching
  the configured tank-level entity's full monitor device identifier.
- Distinguish the minimum recorded tank temperature from an external
  outdoor sensor; use the selected temperature in the existing matched-day
  consumption correlation and native Energy charts.
- Preserve the `outdoor_temperature` entity override and support
  `outdoor_temperature: false` to omit the temperature series.
- Do not guess on missing or ambiguous device associations; refresh
  source selection without additional cloud requests.
- No accounting, conversion, sensor registry, or Recorder metadata changes.

## 0.6.4-rc.1 — published prerelease

Validated by GitHub Actions run #85 and installed for initial HAOS testing. This consolidation includes the delivery, reliability,
historical analytics and bundled analytics-card work from PRs #3–#6, and the
compatible gauge UX and rebound-accounting portions of PR #2. The existing
statistics metadata and conversion factors are intentionally unchanged.

### Added

- Persistent detected-delivery timestamp, estimated quantity and cumulative
  delivered gallons, with a locally expiring delivery indicator.
- Reading age, stale-reading threshold, last successful poll/authentication,
  API connectivity, cooldown and next-eligible-retry diagnostics.
- Conservative server-requested and adaptive retry delays, bounded session
  renewal and Home Assistant reauthentication.
- Native historical graph examples, rolling observed consumption rates with
  explicit observation coverage, and optional outdoor-temperature comparison.
- Bundled Recorder analytics card with 7/30/90/365-day ranges, delivery markers,
  matched-day temperature correlation and separate native Energy-selector mode.
- Gauge History/Energy actions, keyboard activation and optional summary and
  stale-reading indicators.

### Fixed

- Prevent duplicate accounting on repeated/out-of-order readings and small
  upward level rebounds, without changing existing cumulative values.
- Expire a known delivery during an API outage; keep the last known delivery
  timestamp and quantity visible.
- Retain a cooldown across entry setup retries/reloads; do not issue redundant
  platform-startup refreshes.
- Use Home Assistant's native option-flow reload to avoid double reloads on
  reauthentication.
- Show unknown readings as unknown in the gauge instead of an apparent empty tank.
- Preserve the existing gauge resource and register the analytics resource
  without duplicating Lovelace resources.

### Compatibility and migration

- Minimum HACS Home Assistant version remains 2026.1.0.
- Existing unique IDs, stored cumulative consumption totals, measurement units,
  device classes, state classes and conversion factors are retained.
- The first valid post-upgrade reading from an old untimestamped state establishes
  a baseline, not a new consumption or delivery event. Previously recorded
  delivery history is not invented or backfilled.
- A Home Assistant restart resets the runtime-local API cooldown.
- Rolling rates need at least 80% coverage and exclude detected-delivery and
  long-gap intervals. Native daily charts use the Recorder observation day,
  not a guaranteed physical fuel-use day.
- Existing statistics-class migration proposals from PR #2 are deferred because
  changing those classes can affect existing long-term statistics.

### Validation gates

Offline regression, frontend logic, asset integrity and syntax checks precede
publication. HACS/Hassfest, real Home Assistant Recorder, and live Safari
verification are required before the stable release.

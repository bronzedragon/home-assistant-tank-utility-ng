# Tank Utility NG 0.6.4 release validation

This procedure records the release-candidate and final stable-version checks.
Do not merge or publish a stable release until CI and live validation are complete.
Candidate prereleases may be published after CI succeeds for live testing.

## 1. GitHub validation

Open the repository's Actions tab, choose **Validate**, select **Run workflow**,
and select branch `release/v0.6.4-rc.1`. Confirm that all HACS, Hassfest,
Python, frontend and asset checks complete successfully for the candidate
commit. A successful scheduled run on main is not evidence that this candidate
passed.

## 2. Before installing on HAOS

Use a test Home Assistant installation if possible. Make a full Home Assistant
backup (including existing Recorder data and configuration storage) and retain
the previous integration version. Do not remove the Tank Utility NG config
entry, change its unique IDs, delete the accounting storage, or reset Recorder.

In Developer Tools → Template, capture the following **read-only** diagnostic.
It contains entity identifiers and states, not credentials. Keep the before
and after output private unless you choose to share it for troubleshooting.

```jinja
{% for entity in integration_entities('tank_utility_ng') | sort %}
{{ entity }}
  State: {{ states(entity) }}
  Unit: {{ state_attr(entity, 'unit_of_measurement') }}
  Device class: {{ state_attr(entity, 'device_class') }}
  State class: {{ state_attr(entity, 'state_class') }}
{% endfor %}
```

In particular, record the three existing cumulative consumption counters and
confirm their entities, units, state classes, device classes and Energy
Dashboard selection after the update.

## 3. Install the draft code for testing

If the candidate is published as a GitHub prerelease, enable prereleases for
Tank Utility NG in HACS and install the candidate there. Otherwise download
the candidate branch archive and copy the code directory into the test HA
installation using your usual supported file-access method. Restart Home
Assistant, preserve your existing config entry and stored accounting data,
and confirm the candidate version in the integration details.

## 4. Acceptance checklist

- [ ] First successful refresh completes; integration does not need to be
  removed and recreated.
- [ ] All existing entity IDs and Energy Dashboard statistic metadata match the
  baseline; cumulative consumption is not reset or reduced.
- [ ] A legacy untimestamped state establishes its baseline without inventing a
  delivery. No attempt is made to reconstruct unknown past deliveries.
- [ ] Delivery timestamp and quantity remain known after the delivery binary
  sensor expires, including during a subsequent failed poll.
- [ ] Reading age/stale diagnostics make sense for the actual monitor report
  schedule, and API Connected reflects the last successful full poll.
- [ ] New options save and apply normally; a genuine reauthentication request
  preserves configured devices and options.
- [ ] Allow new delivery and rolling statistics to accumulate naturally.
  Do not intentionally request a cloud rate limit, invalidate credentials,
  fabricate delivery readings, or change production tank entity states.
- [ ] Both bundled modules appear exactly once under dashboard resources with
  the installed version query parameter; verify existing resource IDs are
  retained when possible and unrelated cards are untouched. YAML-managed
  resources require manual version updates. Review warnings about obsolete
  standalone copies and remove those manually if appropriate.
- [ ] Reload the browser after upgrade; verify no new duplicate custom-element
  registration error. Check that readings sit above the original tank art,
  are readable in light and dark themes, include volume units, and optional
  temperature/refill summary fields display correctly.
- [ ] Gauge: correct tank artwork, fill, unavailable reading handling, optional
  freshness status, History and Energy actions, and keyboard navigation.
- [ ] Analytics: 7/30/90/365-day ranges, daily statistic selection, genuine
  missing values, delivery markers, automatically associated tank temperature,
  explicit outdoor temperature override and temperature opt-out. Confirm the
  temperature is labelled correctly and uses the daily recorded minimum.
- [ ] Native Energy mode follows the configured date selector and collection.
- [ ] Check Safari on a desktop and mobile-sized dashboard for clipping,
  navigation, card registration and redraw behavior.
- [ ] Review Recorder/Statistics for actual data and no unwanted duplicate
  consumption source. Initial new history/averages may be unknown.

## 5. Stable release

After acceptance, update the manifest version to `0.6.4`, rerun validation,
and merge the consolidation PR into main. Publish the matching `v0.6.4` tag and
release only after the final stable-version checks pass. Review the original
stacked PRs after the consolidation is merged; do not merge overlapping changes
again. The remaining device-/state-class proposals in PR #2 need a separate
statistics migration review.

If validation fails, keep the release draft. Reinstall the backed-up stable
0.6.3 integration code or restore your Home Assistant backup if needed. Do not
delete the config entry or Recorder statistics as a rollback step.

## 6. Recorded live acceptance (RC1–RC3)

- RC1: initial HAOS migration retained all 20 existing entities and their three cumulative consumption totals, with 12 new entities.
- RC2: all 32 entities retained, subsequent usage accounting verified, unique tank temperature association confirmed, combined analytics ranges/date selection/Safari refresh passed. Native Energy date selection and chart synchronization passed; pre-upgrade Recorder history accessible and no new statistics repair warnings reported.
- RC3: HACS installation, obsolete standalone resource removal, automatic resource versioning, revised gauge rendering, readable labels, History/Energy actions, no new duplicate registration errors, and analytics functionality all reported passed by the installation owner.
- Still observational or not explicitly verified: real delivery detection/persistence/expiry, rolling-rate coverage after sufficient observation, general integration logs beyond the duplicate registration error, options/reauthentication, external temperature override/opt-out in a live browser, and mobile-sized/theme/keyboard checks. Automated regression coverage is not equivalent to these live checks.
- Do not induce real API faults or simulate a refill against production accounting. Final publication and any deferral of remaining live checks require a conscious release decision.

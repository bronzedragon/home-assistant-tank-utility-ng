/* Experimental native Gas strategy extension. No core or preference writes. */
// Exact upstream source comparison: Gas strategy, dashboard strategy, panel,
// strategy loader, energy data, card visibility and card creation are identical.
export const SUPPORTED_FRONTENDS = Object.freeze(["20261125.5", "20261125.7"]);
export const ENERGY_COLLECTION = "energy_dashboard";
const STRATEGY = "gas-view-strategy";
const GAUGE = "tank-utility-ng-gauge";
const WRAPPED = Symbol.for("tank_utility_ng.native_gas.v1");
const entityId = (value) => typeof value === "string" && /^(sensor|binary_sensor)\.[a-z0-9_]+$/.test(value);
const SENSOR_KEYS = [
  "tank_level", "gallons_remaining", "tank_capacity", "orientation",
  "average_consumption", "tank_temperature", "estimated_refill_date", "last_delivery",
  "gas_consumption", "energy_consumption", "energy_remaining",
];
const BINARY_KEYS = ["delivery", "reading_stale", "api_connected"];
const REQUIRED = ["tank_level", "gallons_remaining", "tank_capacity"];
const WARNED = new Set();
const REPORTED = new Set();

function warnOnce(reason) {
  if (!WARNED.has(reason)) {
    WARNED.add(reason);
    console.warn("[Tank Utility NG] Native Gas enhancement inactive: " + reason);
  }
}

export function isNativeGas(config, hass) {
  return hass?.panelUrl === "energy" &&
    config?.type === "gas" &&
    config.collection_key === ENERGY_COLLECTION;
}

function gasSection(view) {
  if (view?.type !== "sections" || view.max_columns !== 3 ||
      !Array.isArray(view.sections) ||
      view.footer?.card?.type !== "energy-date-selection" ||
      view.footer.card.collection_key !== ENERGY_COLLECTION) return -1;
  // The reviewed frontend has exactly one full-width grid. Fail closed if the
  // private strategy shape changes rather than modifying an arbitrary view.
  if (view.sections.length !== 1) return -1;
  const section = view.sections[0];
  return section?.type === "grid" && section.column_span === 3 &&
    Array.isArray(section.cards) ? 0 : -1;
}

// Let the native Energy renderer instantiate statistics cards directly.
function nativeHistoryCards(analytics, level, readable) {
  if (!analytics || analytics.tank_level !== level ||
      !readable(analytics.consumption) ||
      !analytics.consumption.startsWith("sensor.")) return [];
  const series = [
    [level, "Tank level", "mean", "line", "#0284c7", {min_y_axis: 0, max_y_axis: 100}],
    [analytics.consumption, "Propane used", "change", "bar", "#0d9488", {min_y_axis: 0}],
    [analytics.deliveries, "Detected deliveries", "change", "bar", "#d97706", {min_y_axis: 0}],
    [analytics.outdoor_temperature, "Minimum recorded tank temperature", "min", "line", "#a855f7", {}],
  ];
  const seen = new Set();
  const cards = series.filter(([id]) => {
    if (!readable(id) || !id.startsWith("sensor.") || seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map(([entity, label, statistic, chart, color, axis]) => ({
    type: "statistics-graph",
    title: label,
    entities: [{entity, name: label, color}],
    chart_type: chart,
    stat_types: [statistic],
    period: "day",
    energy_date_selection: true,
    collection_key: ENERGY_COLLECTION,
    grid_options: {columns: 18},
    ...axis,
  }));
  return [{
    type: "heading",
    heading: typeof analytics.title === "string" ? analytics.title : "Propane tank — fuel history",
    grid_options: {columns: 36},
  }, ...cards];
}

export function appendTankCards(view, discovery, prefs, states = {}) {
  const index = gasSection(view);
  if (index < 0 || discovery?.schema !== 1 || !Array.isArray(discovery.tanks) ||
      !Array.isArray(prefs?.energy_sources)) return view;
  const gasSources = new Set(prefs.energy_sources
    .filter(source => source?.type === "gas" && entityId(source.stat_energy_from))
    .map(source => source.stat_energy_from));
  if (!gasSources.size) return view;

  const section = view.sections[index];
  const nativeCards = section.cards;
  const gauges = [];
  const analytics = [];
  const seen = new Set(nativeCards
    .filter(card => card?.type === "custom:" + GAUGE)
    .map(card => card.tank_level));
  const readable = id => entityId(id) && Object.hasOwn(states, id);

  for (const tank of discovery.tanks) {
    if (!tank?.gauge || !Array.isArray(tank.source_ids)) continue;
    const source = tank.source_ids.find(id => gasSources.has(id) && readable(id));
    if (!source || REQUIRED.some(key => !readable(tank.gauge[key]))) continue;
    const level = tank.gauge.tank_level;
    if (seen.has(level)) continue;
    const gauge = {};
    for (const key of [...SENSOR_KEYS, ...BINARY_KEYS]) {
      if (readable(tank.gauge[key])) gauge[key] = tank.gauge[key];
    }
    gauges.push({
      ...gauge, type: "custom:" + GAUGE,
      title: typeof tank.gauge.title === "string" ? tank.gauge.title : "Propane tank — current tank level",
      show_energy_link: false, history_entity: source,
      grid_options: { columns: 12 },
    });
    seen.add(level);
    analytics.push(...nativeHistoryCards(tank.analytics, level, readable));
  }

  if (!gauges.length) return view;
  // Preserve the native comparison control and every original card in order.
  const afterCompare = nativeCards[0]?.type === "energy-compare" ? 1 : 0;
  const cards = [...nativeCards.slice(0, afterCompare), ...gauges,
    ...nativeCards.slice(afterCompare), ...analytics];
  return { ...view, sections: [{ ...section, cards }] };
}

function deadline(promise, milliseconds) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function loadBundledCards() {
  const source = new URL(import.meta.url);
  // Native charts are loaded by the native renderer, not Lovelace helpers.
  const url = new URL(GAUGE + ".js", source);
  url.search = source.search;
  await import(url.href);
  if (!customElements.get(GAUGE)) throw new Error("card registration missing");
}

export async function enhanceNativeGas(view, config, hass, loadCards = loadBundledCards) {
  if (!isNativeGas(config, hass)) return view;
  if (gasSection(view) < 0) {
    warnOnce("unrecognized Gas view layout");
    return view;
  }
  try {
    const result = await deadline((async () => {
      const info = await hass.callWS({ type: "frontend/get_version" });
      if (!SUPPORTED_FRONTENDS.includes(info?.version)) {
        const detected = typeof info?.version === "string" && /^\d{8}\.\d+$/.test(info.version)
          ? info.version : "unknown";
        warnOnce("unsupported Home Assistant frontend version " + detected +
          " (reviewed: " + SUPPORTED_FRONTENDS.join(", ") + ")");
        return view;
      }
      const discovery = await hass.callWS({ type: "tank_utility_ng/energy_cards" });
      if (discovery?.schema !== 1 || !Array.isArray(discovery.tanks)) {
        warnOnce("unrecognized tank discovery response");
        return view;
      }
      if (!discovery.tanks.length) {
        // Normal when the option is disabled, or no readable tank is available.
        return view;
      }
      const prefs = await hass.callWS({ type: "energy/get_prefs" });
      const next = appendTankCards(view, discovery, prefs, hass.states);
      if (next === view) {
        warnOnce("no readable discovered tank matches a configured Gas source");
        return view;
      }
      await loadCards();
      return next;
    })(), 3000);
    if (result !== view) {
      const count = result.sections[0].cards.filter(card => card.type === "custom:" + GAUGE).length;
      const message = "native Gas view prepared with " + count + " tank gauge(s)";
      if (!REPORTED.has(message)) {
        REPORTED.add(message);
        console.info("[Tank Utility NG] " + message);
      }
    }
    return result;
  } catch {
    warnOnce("discovery or bundled card loading failed");
    return view;
  }
}

export function installGasStrategy(Strategy, loadCards = loadBundledCards) {
  if (typeof Strategy?.generate !== "function") return false;
  const original = Strategy.generate;
  if (original[WRAPPED]) return true;
  const wrapped = async function(config, hass, ...args) {
    // Native failures propagate unchanged; only our optional extension is guarded.
    const view = await original.call(this, config, hass, ...args);
    return enhanceNativeGas(view, config, hass, loadCards);
  };
  Object.defineProperty(wrapped, WRAPPED, { value: true });
  try {
    Strategy.generate = wrapped;
    return Strategy.generate === wrapped;
  } catch {
    return false;
  }
}

if (typeof window !== "undefined" && window.customElements) {
  window.customElements.whenDefined(STRATEGY).then(() => {
    if (!installGasStrategy(window.customElements.get(STRATEGY))) {
      warnOnce("Gas strategy unavailable");
    }
  }).catch(() => warnOnce("Gas strategy unavailable"));
}

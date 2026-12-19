/* Read-only, dependency-free Tank Utility NG Recorder analytics card. */
const CARD_TAG = "tank-utility-ng-analytics";
const DAY_MS = 86400000;
const REFRESH_MS = 5 * 60 * 1000;
export const RANGE_DAYS = [7, 30, 90, 365];

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const nonnegative = (value) => finite(value) && value >= 0;
const sensorId = (value) => typeof value === "string" && /^sensor\.[a-z0-9_]+$/.test(value);

export function validateConfig(config) {
  if (!config || !sensorId(config.tank_level) || !sensorId(config.consumption)) {
    throw new Error("Configure tank_level and consumption sensor entity IDs");
  }
  for (const key of ["deliveries", "outdoor_temperature"]) {
    if (config[key] != null && !(key === "outdoor_temperature" && config[key] === false) && !sensorId(config[key])) {
      throw new Error("Invalid sensor ID: " + key);
    }
  }
  const configuredIds = [config.tank_level, config.consumption, config.deliveries, config.outdoor_temperature].filter(Boolean);
  if (new Set(configuredIds).size !== configuredIds.length) throw new Error("Use distinct sensor IDs for each statistic");
  if (config.collection_key != null && (typeof config.collection_key !== "string" ||
      !/^energy_[a-zA-Z0-9_]+$/.test(config.collection_key))) {
    throw new Error("collection_key must start with energy_");
  }
  const days = config.days == null ? 30 : config.days;
  if (!RANGE_DAYS.includes(days)) throw new Error("days must be 7, 30, 90, or 365");
  return {
    ...config, days,
    title: typeof config.title === "string" ? config.title : "Tank analytics",
    energy_date_selection: config.energy_date_selection === true,
    show_date_selector: config.show_date_selector !== false,
  };
}

function dayFormatter(zone) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  });
}

export function safeTimeZone(zone) {
  try {
    dayFormatter(zone).format(new Date());
    return zone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function keyFor(ms, formatter) {
  const p = {};
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type !== "literal") p[part.type] = part.value;
  }
  return [p.year, p.month, p.day].join("-");
}

export function calendarWindow(now, days, zone) {
  const formatter = dayFormatter(safeTimeZone(zone));
  const today = keyFor(now, formatter);
  const midnight = Date.parse(today + "T00:00:00Z");
  const first = midnight - (days - 1) * DAY_MS;
  const keys = Array.from({ length: days }, (_, i) => new Date(first + i * DAY_MS).toISOString().slice(0, 10));
  // Query a small overlap before the first calendar day, then filter by HA
  // timezone. This avoids local-browser timezone and DST-midnight errors.
  return { keys, today, start: new Date(first - 2 * DAY_MS).toISOString(), end: new Date(now).toISOString() };
}

// Match the vendor device identifier, not a display name or a shared prefix.
// The Tank Utility temperature sensor exposes both reported-temperature attributes.
function isTankTemperature(state, tankDeviceId) {
  const attrs = state?.attributes;
  return Boolean(tankDeviceId && attrs?.device_id === tankDeviceId &&
    attrs.device_class === "temperature" && attrs.state_class === "measurement" &&
    Object.prototype.hasOwnProperty.call(attrs, "reported_temperature") &&
    Object.prototype.hasOwnProperty.call(attrs, "reported_unit_detected"));
}

export function resolveTemperatureSource(config, states = {}) {
  if (config.outdoor_temperature === false) return null;
  const tankDeviceId = states[config.tank_level]?.attributes?.device_id;
  const source = (id, tank) => ({ id, kind: tank ? "tank" : "outdoor" });
  if (sensorId(config.outdoor_temperature)) {
    return source(config.outdoor_temperature, isTankTemperature(states[config.outdoor_temperature], tankDeviceId));
  }
  if (typeof tankDeviceId !== "string" || !tankDeviceId) return null;
  const reserved = new Set([config.tank_level, config.consumption, config.deliveries]);
  const matches = Object.entries(states).filter(([id, state]) =>
    sensorId(id) && !reserved.has(id) && isTankTemperature(state, tankDeviceId));
  // Do not guess if more than one sensor claims the same physical monitor.
  return matches.length === 1 ? source(matches[0][0], true) : null;
}

export function statisticSeries(config, temperatureUnit, temperature = resolveTemperatureSource(config)) {
  const all = [
    { id: config.tank_level, key: "level", type: "mean", label: "Tank level", unit: "%", color: "#0284c7", kind: "line" },
    { id: config.consumption, key: "used", type: "change", label: "Propane used", unit: "gal", color: "#0d9488", kind: "bar" },
    { id: config.deliveries, key: "delivered", type: "change", label: "Detected deliveries", unit: "gal", color: "#d97706", kind: "bar" },
    { id: temperature?.id, key: "temperature", type: "min", label: temperature?.kind === "tank" ? "Minimum tank temperature" : "Minimum outdoor temperature", unit: temperatureUnit, color: "#a855f7", kind: "line" },
  ];
  return all.filter((s) => s.id);
}

export function dailyRows(result, keys, zone, series) {
  const formatter = dayFormatter(safeTimeZone(zone));
  const rows = keys.map((day) => ({ day, level: null, used: null, delivered: null, temperature: null }));
  const byDay = new Map(rows.map((row) => [row.day, row]));
  for (const s of series) {
    const values = result && Array.isArray(result[s.id]) ? result[s.id] : [];
    for (const value of values) {
      if (!value || typeof value !== "object") continue;
      const ms = typeof value.start === "number" ? value.start : typeof value.start === "string" ? Date.parse(value.start) : NaN;
      if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) continue;
      const row = byDay.get(keyFor(ms, formatter));
      const v = value[s.type];
      if (!row || !finite(v)) continue;
      if (s.key === "level" && (v < 0 || v > 100)) continue;
      if (s.kind === "bar" && !nonnegative(v)) continue;
      row[s.key] = v;
    }
  }
  return rows;
}

export function temperatureCorrelation(rows, today) {
  // Use only complete calendar days with known non-delivery status.
  const pairs = rows.filter((r) => r.day !== today && r.delivered === 0 && nonnegative(r.used) && finite(r.temperature));
  const n = pairs.length;
  if (n < 7) return { n, r: null };
  const x = pairs.reduce((sum, r) => sum + r.temperature, 0) / n;
  const y = pairs.reduce((sum, r) => sum + r.used, 0) / n;
  let xx = 0, yy = 0, xy = 0;
  for (const row of pairs) {
    const dx = row.temperature - x, dy = row.used - y;
    xx += dx * dx; yy += dy * dy; xy += dx * dy;
  }
  return { n, r: xx > 0 && yy > 0 ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))) : null };
}

export function nativeCardConfigs(config, temperatureUnit, temperature = resolveTemperatureSource(config)) {
  const key = config.collection_key ? { collection_key: config.collection_key } : {};
  const cards = config.show_date_selector ? [{ type: "energy-date-selection", ...key }] : [];
  for (const series of statisticSeries(config, temperatureUnit, temperature)) {
    cards.push({
      type: "statistics-graph", title: series.label,
      entities: [{ entity: series.id, name: series.label, color: series.color }],
      chart_type: series.kind, stat_types: [series.type], period: "day",
      energy_date_selection: true, ...key,
      ...(series.key === "level" ? { min_y_axis: 0, max_y_axis: 100 } : series.kind === "bar" ? { min_y_axis: 0 } : {}),
    });
  }
  return cards;
}

function temperatureUnit(hass) {
  const unit = hass && hass.config && hass.config.unit_system && hass.config.unit_system.temperature;
  return ["°C", "°F", "K"].includes(unit) ? unit : "°C";
}

function axisBounds(s, rows) {
  const values = rows.map((r) => r[s.key]).filter(finite);
  if (s.key === "level") return [0, 100];
  if (s.kind === "bar") {
    const max = Math.max(0, ...values);
    if (max === 0) return [0, 1];
    const step = Math.pow(10, Math.floor(Math.log10(max)));
    return [0, Math.ceil(max / step) * step];
  }
  if (!values.length) return [0, 1];
  const lo = Math.min(...values), hi = Math.max(...values);
  const pad = Math.max(1, (hi - lo) * 0.1);
  return [Math.floor(lo - pad), Math.ceil(hi + pad)];
}

if (typeof HTMLElement !== "undefined" && typeof window !== "undefined") {
  class TankUtilityNGAnalytics extends HTMLElement {
    static getStubConfig() {
      return { tank_level: "sensor.house_tank_tank_level", consumption: "sensor.house_tank_propane_consumption", days: 30 };
    }

    setConfig(config) {
      this._config = validateConfig(config);
      this._days = this._config.days;
      this._selected = null;
      this._rows = [];
      this._requestKey = null;
      this._loadedKey = null;
      this._lastAttempt = 0;
      this._generation = (this._generation || 0) + 1;
      this._nativeBuilt = false;
      this._nativeBuilding = false;
      this._nativeCards = [];
      this._temperatureSource = null;
      this._temperatureCheckedAt = null;
      this._temperatureDeviceId = null;
      if (this._observer) this._observer.disconnect();
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          :host { display:block; color:var(--primary-text-color, #17212b); font:inherit; }
          [hidden] { display:none !important; }
          ha-card { display:block; overflow:hidden; }
          .body { padding:16px; }
          h2 { font-size:19px; font-weight:500; margin:0 0 12px; }
          .toolbar { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
          .ranges,.nav { display:flex; gap:5px; align-items:center; }
          button,input { font:inherit; color:inherit; border:1px solid var(--divider-color,#cbd5e1); background:transparent; border-radius:8px; min-height:36px; box-sizing:border-box; }
          button { padding:6px 10px; cursor:pointer; white-space:nowrap; }
          button[aria-pressed="true"] { color:var(--primary-color,#0284c7); border-color:var(--primary-color,#0284c7); font-weight:600; background:rgba(14,165,233,.08); }
          button:disabled { opacity:.45; cursor:default; }
          button:focus-visible,input:focus-visible { outline:2px solid var(--primary-color,#0284c7); outline-offset:2px; }
          .status,.note { color:var(--secondary-text-color,#64748b); font-size:12px; line-height:1.45; margin:8px 0; }
          .status:empty { display:none; }
          .chart { width:100%; overflow:hidden; }
          canvas { display:block; width:100%; touch-action:pan-y; cursor:crosshair; }
          .day-detail { display:grid; grid-template-columns:repeat(auto-fit,minmax(112px,1fr)); gap:10px; padding:12px 0; border-top:1px solid var(--divider-color,#e2e8f0); }
          .metric-label { font-size:12px; color:var(--secondary-text-color,#64748b); }
          .metric-value { font-size:19px; font-weight:600; margin-top:4px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
          .correlation { padding:10px 0; line-height:1.45; font-size:13px; }
          .native { display:grid; gap:12px; }
          input { width:132px; padding:5px; color-scheme:light dark; }
          @media(max-width:380px) { .body{padding:12px} button{padding:5px 8px} .day-detail{grid-template-columns:repeat(2,minmax(0,1fr))} }
        </style>
        <ha-card>
          <div class="body">
            <h2></h2>
            <div class="combined">
              <div class="toolbar">
                <div class="ranges" role="group" aria-label="Historical range"></div>
                <button class="refresh" type="button">Refresh</button>
              </div>
              <p class="status" role="status"></p>
              <div class="chart"><canvas role="img" aria-label="Aligned daily tank statistics. Choose a day below to read exact recorded values."></canvas></div>
              <div class="toolbar">
                <div class="nav">
                  <button class="previous" type="button" aria-label="Previous day">‹</button>
                  <input class="date" type="date" aria-label="Selected day">
                  <button class="next" type="button" aria-label="Next day">›</button>
                </div>
                <span class="selected-note note"></span>
              </div>
              <div class="day-detail" aria-live="polite"></div>
              <div class="correlation" hidden></div>
              <p class="note delivery-note" hidden>Amber markers show recorded delivery days.</p>
              <p class="note">Daily statistics use Home Assistant’s recording time. Missing values are not zero; today may be incomplete.</p>
            </div>
            <div class="native" hidden></div>
            <p class="native-status status" role="status" hidden></p>
            <p class="note temperature-note" hidden></p>
          </div>
        </ha-card>`;
      this._el = (selector) => this.shadowRoot.querySelector(selector);
      this._el("h2").textContent = this._config.title;
      this._el(".combined").hidden = this._config.energy_date_selection;
      this._el(".delivery-note").hidden = !this._config.deliveries;
      this._el(".native").hidden = !this._config.energy_date_selection;
      this._el(".native-status").hidden = !this._config.energy_date_selection;
      for (const days of RANGE_DAYS) {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = days + "d"; b.dataset.days = String(days);
        b.setAttribute("aria-label", "Last " + days + " days");
        b.addEventListener("click", () => {
          if (this._days === days) return;
          this._days = days; this._selected = null; this._syncRange(); this._load(true);
        });
        this._el(".ranges").appendChild(b);
      }
      this._el(".refresh").addEventListener("click", () => this._load(true));
      this._el(".date").addEventListener("change", (event) => this._select(event.target.value));
      this._el(".previous").addEventListener("click", () => this._move(-1));
      this._el(".next").addEventListener("click", () => this._move(1));
      this._el("canvas").addEventListener("click", (event) => {
        if (!this._rows.length || !this._plot) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const index = Math.max(0, Math.min(this._rows.length - 1,
          Math.floor(((event.clientX - rect.left) - this._plot.left) / this._plot.width * this._rows.length)));
        this._select(this._rows[index].day);
      });
      this._syncRange();
      if (this.isConnected) this._observe();
      this._render();
    }

    set hass(hass) {
      const prior = this._hass;
      const changedConnection = prior && prior.connection !== hass.connection;
      const changedLocale = prior && (prior.config?.time_zone !== hass.config?.time_zone ||
        temperatureUnit(prior) !== temperatureUnit(hass));
      this._hass = hass;
      if (changedConnection) {
        this._generation = (this._generation || 0) + 1;
        this._requestKey = null;
        this._loadedKey = null;
        this._lastAttempt = 0;
        this._rows = [];
        this._nativeBuilding = false;
        this._nativeBuilt = false;
        this._temperatureCheckedAt = null;
      }
      if (!prior || changedConnection || changedLocale || this._config?.energy_date_selection) this._render();
    }

    connectedCallback() {
      this._observe();
      this._render();
      clearInterval(this._timer);
      this._timer = setInterval(() => this._render(), REFRESH_MS);
    }

    disconnectedCallback() {
      clearInterval(this._timer);
      if (this._observer) this._observer.disconnect();
      this._generation = (this._generation || 0) + 1;
      this._requestKey = null;
      this._attemptKey = null;
      this._lastAttempt = 0;
      this._nativeBuilding = false;
      if (this._el) this._el(".refresh").disabled = false;
    }

    getCardSize() { return this._config && this._config.energy_date_selection ? 14 : 10; }

    _observe() {
      if (!this._el || !this._config || this._config.energy_date_selection || typeof ResizeObserver === "undefined") return;
      if (this._observer) this._observer.disconnect();
      this._observer = new ResizeObserver(() => this._draw());
      this._observer.observe(this._el(".chart"));
    }

    _render() {
      if (!this.isConnected || !this._hass || !this._config || !this._el) return;
      if (this._config.energy_date_selection) {
        this._syncTemperature();
        if (!this._nativeBuilt && !this._nativeBuilding) this._buildNative();
        for (const card of this._nativeCards) card.hass = this._hass;
      } else {
        this._load(false);
      }
    }

    _syncTemperature(force = false) {
      const states = this._hass.states || {};
      const deviceId = states[this._config.tank_level]?.attributes?.device_id;
      const now = Date.now();
      // Avoid scanning the whole HA state registry on every unrelated update.
      // Re-evaluate periodically, when the associated tank changes, or on refresh.
      if (!force && this._temperatureCheckedAt != null &&
          this._temperatureDeviceId === deviceId &&
          now - this._temperatureCheckedAt < REFRESH_MS) return;
      this._temperatureCheckedAt = now;
      this._temperatureDeviceId = deviceId;
      const source = resolveTemperatureSource(this._config, states);
      const previous = this._temperatureSource;
      this._temperatureSource = source;
      const note = this._el(".temperature-note");
      note.hidden = this._config.outdoor_temperature === false;
      note.textContent = source?.kind === "tank"
        ? "Tank monitor temperature is the minimum recorded sample for each day, not necessarily the ambient air minimum."
        : source ? "Outdoor temperature is the minimum recorded sample for each day."
          : "No matching tank temperature sensor found. Configure an outdoor_temperature sensor to select one explicitly, or set it to false to hide temperature.";
      if (source?.id === previous?.id && source?.kind === previous?.kind) return;
      // A changed source must never reuse an in-flight or cached chart for another sensor.
      this._generation = (this._generation || 0) + 1;
      this._requestKey = null;
      this._attemptKey = null;
      this._loadedKey = null;
      this._lastAttempt = 0;
      this._nativeBuilt = false;
      this._nativeBuilding = false;
    }

    _syncRange() {
      for (const button of this._el(".ranges").children) {
        button.setAttribute("aria-pressed", String(Number(button.dataset.days) === this._days));
      }
    }

    async _buildNative() {
      this._nativeBuilding = true;
      const generation = this._generation;
      const status = this._el(".native-status");
      status.textContent = "Loading Energy date selection…";
      try {
        if (typeof window.loadCardHelpers !== "function") throw new Error("Unavailable");
        const helpers = await window.loadCardHelpers();
        if (!this.isConnected || generation !== this._generation) return;
        const native = this._el(".native");
        native.replaceChildren();
        this._nativeCards = nativeCardConfigs(this._config, temperatureUnit(this._hass), this._temperatureSource).map((cfg) => {
          const card = helpers.createCardElement(cfg); card.hass = this._hass;
          native.appendChild(card); return card;
        });
        this._nativeBuilt = true;
        status.textContent = "";
      } catch {
        if (generation === this._generation) {
          status.textContent = "Native Energy charts are unavailable in this dashboard context. Use the default combined chart mode.";
          // Do not recreate failing native cards on every unrelated HA state change.
          this._nativeBuilt = true;
        }
      } finally {
        if (generation === this._generation) this._nativeBuilding = false;
      }
    }

    async _load(force) {
      if (!this.isConnected || !this._hass || !this._config || this._config.energy_date_selection) return;
      this._syncTemperature(force);
      const now = Date.now();
      const zone = safeTimeZone(this._hass.config && this._hass.config.time_zone);
      const unit = temperatureUnit(this._hass);
      const windowData = calendarWindow(now, this._days, zone);
      const series = statisticSeries(this._config, unit, this._temperatureSource);
      const key = JSON.stringify([this._days, zone, unit, windowData.today, series.map((s) => [s.id, s.label])]);
      if (this._requestKey === key) return;
      if (!force && this._attemptKey === key && now - this._lastAttempt < REFRESH_MS) return;
      const generation = ++this._generation;
      this._requestKey = key; this._attemptKey = key; this._lastAttempt = now;
      this._series = series; this._today = windowData.today;
      if (this._loadedKey !== key) {
        this._rows = windowData.keys.map((day) => ({ day, level:null, used:null, delivered:null, temperature:null }));
        this._selected = this._rows[this._rows.length - 1].day;
        this._updateDetail(); this._draw();
      }
      this._el(".status").textContent = "Loading recorded statistics…";
      this._el(".refresh").disabled = true;
      try {
        const result = await this._hass.callWS({
          type: "recorder/statistics_during_period",
          statistic_ids: [...new Set(series.map((s) => s.id))],
          start_time: windowData.start, end_time: windowData.end,
          period: "day", types: ["mean", "min", "change"],
          units: { temperature: unit, volume: "gal" },
        });
        if (generation !== this._generation || !this.isConnected) return;
        this._rows = dailyRows(result, windowData.keys, zone, series);
        this._loadedKey = key;
        const missing = series.filter((s) => !this._rows.some((row) => finite(row[s.key])));
        this._el(".status").textContent = missing.length ? "No recorded statistics for: " + missing.map((s) => s.label).join(", ") + "." : "";
        if (!this._rows.some((row) => row.day === this._selected)) this._selected = this._today;
        this._updateDetail(); this._draw();
      } catch {
        if (generation !== this._generation || !this.isConnected) return;
        this._el(".status").textContent = this._loadedKey === key ?
          "Recorder refresh failed. Showing previously loaded statistics." :
          "Recorder statistics unavailable. Check the configured entities and try Refresh.";
      } finally {
        if (generation === this._generation) {
          this._requestKey = null;
          this._el(".refresh").disabled = false;
        }
      }
    }

    _select(day) {
      if (!this._rows.some((row) => row.day === day)) return;
      this._selected = day; this._updateDetail(); this._draw();
    }

    _move(delta) {
      const i = this._rows.findIndex((row) => row.day === this._selected);
      const next = this._rows[i + delta];
      if (next) this._select(next.day);
    }

    _updateDetail() {
      if (!this._rows.length || !this._series) return;
      const row = this._rows.find((r) => r.day === this._selected) || this._rows[this._rows.length - 1];
      const date = this._el(".date");
      date.min = this._rows[0].day;
      date.max = this._rows[this._rows.length - 1].day;
      date.value = row.day;
      const index = this._rows.indexOf(row);
      this._el(".previous").disabled = index === 0;
      this._el(".next").disabled = index === this._rows.length - 1;
      this._el(".selected-note").textContent = row.day === this._today ? "Today · partial day" : "Recorded daily values";
      const detail = this._el(".day-detail");
      detail.replaceChildren();
      for (const s of this._series) {
        const metric = document.createElement("div");
        const label = document.createElement("div"); label.className = "metric-label"; label.textContent = s.label;
        const value = document.createElement("div"); value.className = "metric-value";
        value.textContent = finite(row[s.key]) ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(row[s.key]) + (s.unit === "%" ? "%" : " " + s.unit) : "—";
        metric.append(label, value); detail.appendChild(metric);
      }
      const correlation = this._el(".correlation");
      correlation.hidden = !(this._temperatureSource && this._config.deliveries);
      if (!correlation.hidden) {
        const stat = temperatureCorrelation(this._rows, this._today);
        const label = this._temperatureSource.kind === "tank" ? "Tank temperature" : "Outdoor temperature";
        correlation.textContent = stat.r == null
          ? label + " correlation: unavailable (" + stat.n + " matched non-delivery days; requires at least 7 and variable readings)."
          : label + " / consumption correlation: r = " + stat.r.toFixed(2) + " (" + stat.n + " matched non-delivery days). Recorded association, not a forecast.";
      }
    }

    _draw() {
      if (!this.isConnected || !this._el || !this._series || !this._rows.length || this._config.energy_date_selection) return;
      const canvas = this._el("canvas");
      const width = Math.floor(this._el(".chart").clientWidth);
      if (width < 100) return;
      const panelH = width < 400 ? 103 : 116;
      const height = this._series.length * panelH + 24;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.height = height + "px";
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);
      const styles = getComputedStyle(this);
      const textColor = styles.color || "#17212b";
      const muted = styles.getPropertyValue("--secondary-text-color").trim() || "#64748b";
      const grid = styles.getPropertyValue("--divider-color").trim() || "#cbd5e1";
      const left = 43, right = width - 12, plotWidth = right - left;
      this._plot = { left, width: plotWidth };
      const step = plotWidth / this._rows.length;
      const x = (i) => left + step * (i + 0.5);
      const selected = this._rows.findIndex((row) => row.day === this._selected);
      const fmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, notation: "compact" });
      this._series.forEach((s, index) => {
        const top = index * panelH + 26, bottom = (index + 1) * panelH - 10;
        const bounds = axisBounds(s, this._rows);
        const y = (v) => bottom - ((v - bounds[0]) / (bounds[1] - bounds[0])) * (bottom - top);
        ctx.fillStyle = textColor; ctx.textAlign = "left"; ctx.font = "600 12px system-ui, sans-serif";
        ctx.fillText(s.label + " (" + s.unit + ")", left, top - 10, plotWidth);
        ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "right";
        for (const ratio of [0, 0.5, 1]) {
          const value = bounds[0] + (bounds[1] - bounds[0]) * ratio;
          const yy = y(value);
          ctx.strokeStyle = grid; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(right, yy); ctx.stroke();
          ctx.fillStyle = muted; ctx.fillText(fmt.format(value), left - 5, yy + 3, left - 7);
        }
        ctx.save();
        ctx.beginPath(); ctx.rect(left, top, plotWidth, bottom - top + 1); ctx.clip();
        if (selected >= 0) {
          ctx.fillStyle = grid; ctx.globalAlpha = 0.28;
          ctx.fillRect(x(selected) - Math.max(2, step / 2), top, Math.max(4, step), bottom - top);
          ctx.globalAlpha = 1;
        }
        if (s.key === "level" && this._config.deliveries) {
          ctx.strokeStyle = "#d97706"; ctx.globalAlpha = 0.65; ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          this._rows.forEach((row, i) => {
            if (!finite(row.delivered) || row.delivered <= 0) return;
            ctx.beginPath(); ctx.moveTo(x(i), top); ctx.lineTo(x(i), bottom); ctx.stroke();
          });
          ctx.setLineDash([]); ctx.globalAlpha = 1;
        }
        ctx.fillStyle = s.color; ctx.strokeStyle = s.color;
        if (s.kind === "bar") {
          const barWidth = Math.max(1, Math.min(22, step * .7));
          this._rows.forEach((row, i) => {
            const v = row[s.key]; if (!finite(v)) return;
            const h = Math.max(1, bottom - y(v));
            ctx.fillRect(x(i) - barWidth / 2, bottom - h, barWidth, h);
          });
        } else {
          ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.beginPath();
          let contiguous = false;
          this._rows.forEach((row, i) => {
            const v = row[s.key];
            if (!finite(v)) { contiguous = false; return; }
            if (contiguous) ctx.lineTo(x(i), y(v)); else ctx.moveTo(x(i), y(v));
            contiguous = true;
          });
          ctx.stroke();
          this._rows.forEach((row, i) => {
            if (!finite(row[s.key])) return;
            const isolated = !finite(this._rows[i - 1]?.[s.key]) && !finite(this._rows[i + 1]?.[s.key]);
            if (this._rows.length > 90 && !isolated) return;
            ctx.beginPath(); ctx.arc(x(i), y(row[s.key]), 2, 0, Math.PI * 2); ctx.fill();
          });
        }
        if (selected >= 0) {
          ctx.strokeStyle = muted; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(x(selected), top); ctx.lineTo(x(selected), bottom); ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      });
      ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = muted;
      const count = Math.min(this._rows.length, Math.max(2, Math.floor(plotWidth / 65)));
      const labelFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
      for (let i = 0; i < count; i++) {
        const at = Math.round(i * (this._rows.length - 1) / Math.max(1, count - 1));
        ctx.textAlign = i === 0 ? "left" : i === count - 1 ? "right" : "center";
        const xx = i === 0 ? left : i === count - 1 ? right : x(at);
        ctx.fillText(labelFormat.format(new Date(this._rows[at].day + "T00:00:00Z")), xx, height - 7);
      }
    }
  }

  if (!window.customElements.get(CARD_TAG)) window.customElements.define(CARD_TAG, TankUtilityNGAnalytics);
  window.customCards = window.customCards || [];
  if (!window.customCards.some((card) => card.type === CARD_TAG)) {
    window.customCards.push({
      type: CARD_TAG, name: "Tank Utility NG Analytics",
      description: "Recorder-based tank, consumption, delivery and automatically matched tank temperature history.",
    });
  }
}

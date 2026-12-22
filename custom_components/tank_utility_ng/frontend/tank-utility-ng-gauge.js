const CARD_TAG = "tank-utility-ng-gauge";
const ASSET_BASE = "/tank_utility_ng/frontend/tanks";

const TANKS = {
  horizontal: [
    { capacity: 250, file: "propane-250gal.svg", regions: [{ x: 8, y: 21, w: 48, h: 22, rx: 11, ry: 11 }] },
    { capacity: 320, file: "propane-320gal.svg", regions: [{ x: 7, y: 21, w: 50, h: 22, rx: 11, ry: 11 }] },
    { capacity: 500, file: "propane-500gal.svg", regions: [{ x: 5, y: 20, w: 54, h: 24, rx: 12, ry: 12 }] },
    { capacity: 1000, file: "propane-1000gal.svg", regions: [{ x: 4, y: 19, w: 56, h: 26, rx: 13, ry: 13 }] },
    { capacity: 1500, file: "propane-1500gal.svg", regions: [{ x: 3, y: 18, w: 58, h: 28, rx: 14, ry: 14 }] },
    { capacity: 2000, file: "propane-2000gal.svg", regions: [{ x: 2, y: 17, w: 60, h: 30, rx: 15, ry: 15 }] },
    { capacity: 4000, file: "propane-4000gal.svg", regions: [{ x: 1, y: 16, w: 62, h: 32, rx: 16, ry: 16 }] },
  ],
  vertical: [
    { capacity: 50, file: "propane-50gal.svg", regions: [{ x: 18, y: 16, w: 28, h: 38, rx: 12, ry: 12 }] },
    { capacity: 120, file: "propane-120gal.svg", regions: [{ x: 18, y: 16, w: 28, h: 38, rx: 12, ry: 12 }] },
    { capacity: 240, file: "propane-240gal-2x120.svg", regions: [{ x: 18, y: 26, w: 12, h: 28, rx: 6, ry: 6 }, { x: 34, y: 26, w: 12, h: 28, rx: 6, ry: 6 }] },
    { capacity: 360, file: "propane-360gal-3x120.svg", regions: [{ x: 10, y: 26, w: 12, h: 28, rx: 6, ry: 6 }, { x: 26, y: 26, w: 12, h: 28, rx: 6, ry: 6 }, { x: 42, y: 26, w: 12, h: 28, rx: 6, ry: 6 }] },
    { capacity: 480, file: "propane-480gal-4x120.svg", regions: [{ x: 2, y: 26, w: 12, h: 28, rx: 6, ry: 6 }, { x: 18, y: 26, w: 12, h: 28, rx: 6, ry: 6 }, { x: 34, y: 26, w: 12, h: 28, rx: 6, ry: 6 }, { x: 50, y: 26, w: 12, h: 28, rx: 6, ry: 6 }] },
  ],
};

class TankUtilityNGGauge extends HTMLElement {
  setConfig(config) {
    if (!config) throw new Error("Invalid configuration");
    for (const key of ["tank_level", "gallons_remaining", "tank_capacity"]) {
      if (!config[key]) throw new Error(`Missing required config key: ${key}`);
    }
    this._config = config;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = `
        ha-card { overflow: hidden; }
        .wrap { width: 100%; cursor: pointer; text-align: center; padding: 14px 12px 8px; box-sizing: border-box; color: var(--primary-text-color); }
        .tank { width: 100%; max-width: 300px; height: auto; display: block; margin: 4px auto 0; color: var(--primary-text-color); }
        .tank.vertical { max-width: 240px; }
        .heading { font-size: 16px; font-weight: 500; margin: 0 0 6px; overflow-wrap: anywhere; }
        .label { font-family: var(--ha-card-header-font-family, system-ui, sans-serif); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
        .level { font-size: 30px; font-weight: 700; line-height: 1.2; }
        .gallons { color: var(--secondary-text-color); font-size: 16px; font-weight: 500; }
        .wrap:not([role="button"]) { cursor: default; }
        .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 12px 16px; padding: 12px 16px; border-top: 1px solid var(--divider-color); }
        .metric { min-width: 0; }
        .metric-label { color: var(--secondary-text-color); font-size: 12px; line-height: 1.3; overflow-wrap: anywhere; }
        .metric-value { margin-top: 4px; color: var(--primary-text-color); font-size: 14px; font-weight: 600; line-height: 1.4; font-variant-numeric: tabular-nums; white-space: normal; overflow-wrap: anywhere; }
        .actions { display: flex; border-top: 1px solid var(--divider-color); }
        .action { flex: 1; border: 0; padding: 11px 12px; color: var(--primary-color); background: transparent; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
        .action + .action { border-left: 1px solid var(--divider-color); }
        .status { padding: 7px 12px; color: var(--secondary-text-color); font-size: 12px; text-align: center; border-top: 1px solid var(--divider-color); }
        .wrap:focus-visible, .action:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
      `;
      this.shadowRoot.appendChild(style);
      this._root = document.createElement("div");
      this.shadowRoot.appendChild(this._root);
    }
    this._render();
  }

  connectedCallback() { this._render(); }
  disconnectedCallback() { clearTimeout(this._deliveryTimer); }
  set hass(hass) { this._hass = hass; this._render(); }
  getCardSize() { return 5; }

  static getStubConfig() {
    return {
      tank_level: "sensor.tank_level",
      gallons_remaining: "sensor.gallons_remaining",
      tank_capacity: "sensor.tank_capacity",
      delivery: "binary_sensor.delivery_detected",
    };
  }

  _state(id) { return id ? this._hass?.states?.[id] : undefined; }
  _str(id, fallback = "") { return this._state(id)?.state ?? fallback; }
  _num(id) {
    const raw = this._state(id)?.state;
    if (raw == null || String(raw).trim() === "" || raw === "unknown" || raw === "unavailable") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }
  _escape(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char])); }

  _orientation() {
    if (this._config.orientation) {
      const orientationEntity = this._state(this._config.orientation);
      if (orientationEntity) return String(orientationEntity.state).toLowerCase();
    }
    return String(this._state(this._config.tank_capacity)?.attributes?.orientation ?? "horizontal").toLowerCase();
  }

  _closestTank(capacity, orientation) {
    const set = TANKS[orientation] ?? TANKS.horizontal;
    return set.reduce((best, candidate) => Math.abs(candidate.capacity - capacity) < Math.abs(best.capacity - capacity) ? candidate : best);
  }

  _fillColor(percent) {
    const red = this._config.red_threshold ?? 25;
    const amber = this._config.amber_threshold ?? 50;
    if (percent <= red) return this._config.red_color ?? "#d32f2f";
    if (percent <= amber) return this._config.amber_color ?? "#f9a825";
    return this._config.green_color ?? "#2e7d32";
  }

  _deliveryFlashActive() {
    const entity = this._state(this._config.delivery);
    if (!entity) return false;
    const detectedAt = entity.attributes?.detected_at ?? (entity.state === "on" ? entity.last_changed : null);
    if (!detectedAt) return false;
    const changed = new Date(detectedAt).getTime();
    const now = Date.now();
    const expires = entity.attributes?.expires_at
      ? new Date(entity.attributes.expires_at).getTime()
      : changed + 24 * 60 * 60 * 1000;
    const active = Number.isFinite(changed) && Number.isFinite(expires) && changed <= now && now < expires;
    if (active && this.isConnected) {
      this._deliveryTimer = setTimeout(() => this._render(), Math.min(expires - now + 10, 2147483647));
    }
    return active;
  }

  _formatState(entityId, digits = 2, fixed = true) {
    const entity = this._state(entityId);
    const value = this._num(entityId);
    if (!entity || value === null) return null;
    const unit = entity.attributes?.unit_of_measurement;
    const formatted = this._localizedNumber(value, digits, fixed);
    return `${formatted}${unit ? ` ${unit}` : ""}`;
  }

  _localizedNumber(value, digits, fixed = false) {
    const options = {
      minimumFractionDigits: fixed ? digits : 0,
      maximumFractionDigits: digits,
      useGrouping: true,
    };
    try {
      return new Intl.NumberFormat(this._hass?.locale?.language || undefined, options).format(value);
    } catch {
      return new Intl.NumberFormat(undefined, options).format(value);
    }
  }

  _formatNumber(value, key, fallback) {
    const configured = this._config[key];
    const digits = Number.isInteger(configured) && configured >= 0 && configured <= 3
      ? configured : fallback;
    return this._localizedNumber(value, digits);
  }

  _volumeLabel() {
    const entity = this._state(this._config.gallons_remaining);
    const amount = this._num(this._config.gallons_remaining);
    // Missing or non-numeric readings are unknown; do not display a false zero.
    if (amount === null || amount < 0) return "—";
    const unit = this._config.show_volume_unit === false ? "" :
      " " + (entity?.attributes?.unit_of_measurement || "gal");
    return this._formatNumber(amount, "volume_decimals", 2) + unit;
  }

  _refillLabel(entityId) {
    return this._dateLabel(this._state(entityId)?.state);
  }

  _dateLabel(raw) {
    if (!raw || raw === "unknown" || raw === "unavailable") return null;
    const date = new Date(raw);
    if (!Number.isFinite(date.getTime())) return null;
    try {
      return new Intl.DateTimeFormat(this._hass?.locale?.language || undefined, {
        year: "numeric", month: "short", day: "numeric",
        timeZone: this._hass?.config?.time_zone,
      }).format(date);
    } catch {
      return new Intl.DateTimeFormat(undefined, {
        year: "numeric", month: "short", day: "numeric",
      }).format(date);
    }
  }

  _lastFilledLabel() {
    // The persistent timestamp is authoritative. For existing manual cards
    // without it, use only the stored detection timestamp of their delivery
    // binary sensor, never its last_changed or the current tank level.
    const entity = this._state(this._config.last_delivery || this._config.delivery);
    if (!entity || entity.state === "unavailable") return "Unavailable";
    const raw = this._config.last_delivery ? entity.state : entity.attributes?.detected_at;
    if (raw == null || raw === "" || raw === "unknown") return "Not recorded";
    if (typeof raw !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) return "Unavailable";
    const timestamp = Date.parse(raw);
    if (!Number.isFinite(timestamp) || timestamp > Date.now()) return "Unavailable";
    return this._dateLabel(raw) ?? "Unavailable";
  }

  _summaryMetrics() {
    const definitions = [
      ["average_consumption", "Average use"],
      ["gas_consumption", "Gas total"],
      ["energy_consumption", "Energy equivalent"],
      ["energy_remaining", "Energy remaining"],
      ["cost", "Cost"],
      ["tank_temperature", "Tank temperature", 1],
      ["tank_capacity", "Tank capacity", 2, false],
      ["estimated_refill_date", "Estimated refill"],
    ];
    const metrics = definitions
      .filter(([key]) => this._config[key] && this._state(this._config[key]))
      .map(([key, label, digits, fixed]) => ({ label, value: key === "estimated_refill_date"
        ? this._refillLabel(this._config[key]) : this._formatState(this._config[key], digits, fixed) }));
    if (this._config.last_delivery || this._config.delivery) {
      const refillIndex = metrics.findIndex(metric => metric.label === "Estimated refill");
      metrics.splice(refillIndex < 0 ? metrics.length : refillIndex, 0,
        { label: "Last filled", value: this._lastFilledLabel() });
    }
    return metrics;
  }

  _showMoreInfo(entityId) {
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent("hass-more-info", {
      bubbles: true,
      composed: true,
      detail: { entityId },
    }));
  }

  _navigate(path) {
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return;
    const url = new URL(path, window.location.origin);
    if (url.origin !== window.location.origin) return;
    history.pushState(null, "", url.pathname + url.search + url.hash);
    window.dispatchEvent(new CustomEvent("location-changed"));
  }

  _handleAction(action, defaultEntity) {
    const config = action ?? { action: "more-info" };
    switch (config.action ?? "more-info") {
      case "none":
        return;
      case "navigate":
        this._navigate(config.navigation_path);
        return;
      case "url":
        if (typeof config.url_path === "string") {
          try {
            const url = new URL(config.url_path, window.location.href);
            if (url.protocol === "https:" || url.protocol === "http:") {
              window.open(url.href, "_blank", "noopener,noreferrer");
            }
          } catch { /* Ignore an invalid configured URL. */ }
        }
        return;
      case "more-info":
      default:
        this._showMoreInfo(config.entity ?? defaultEntity);
    }
  }

  _render() {
    clearTimeout(this._deliveryTimer);
    if (!this._hass || !this._config || !this._root) return;
    const percent = this._num(this._config.tank_level);
    const hasLevel = percent !== null && percent >= 0 && percent <= 100;
    const rawCapacity = this._num(this._config.tank_capacity);
    const capacity = rawCapacity !== null && rawCapacity > 0 ? rawCapacity : null;
    const orientation = this._orientation() === "vertical" ? "vertical" : "horizontal";
    const tank = this._closestTank(capacity ?? (orientation === "vertical" ? 120 : 320), orientation);
    const imageUrl = `${ASSET_BASE}/${orientation}/${tank.file}`;
    const color = hasLevel ? this._fillColor(percent) : "transparent";
    const regionTop = Math.min(...tank.regions.map((r) => r.y));
    const regionBottom = Math.max(...tank.regions.map((r) => r.y + r.h));
    const regionLeft = Math.min(...tank.regions.map((r) => r.x));
    const regionRight = Math.max(...tank.regions.map((r) => r.x + r.w));
    const fillY = hasLevel ? regionBottom - ((percent / 100) * (regionBottom - regionTop)) : regionBottom;
    const clipRects = tank.regions.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${r.rx}" ry="${r.ry}"/>`).join("");
    const delivery = this._deliveryFlashActive() ? `<g><rect x="1.5" y="1.5" width="61" height="61" rx="4" fill="none" stroke="#00e676" stroke-width="1.5" opacity="0"><animate attributeName="opacity" values="0;0.95;0" dur="1.2s" repeatCount="indefinite"/></rect><text x="32" y="6.5" text-anchor="middle" font-size="3.4" font-family="sans-serif" font-weight="700" fill="#00e676" opacity="0">DELIVERY<animate attributeName="opacity" values="0;1;0" dur="1.2s" repeatCount="indefinite"/></text></g>` : "";
    // Preserve the original 64-unit asset coordinates. Crop only unused
    // space; retain the full canvas during the existing delivery animation.
    // Horizontal artwork extends 16.5 units above its body and 9.25 below.
    const viewTop = delivery ? 0 : orientation === "horizontal" ? Math.max(0, regionTop - 18) : 3;
    const viewBottom = delivery ? 64 : orientation === "horizontal" ? Math.min(64, regionBottom + 11) : 60;
    const viewBox = `0 ${viewTop} 64 ${viewBottom - viewTop}`;
    const gallons = this._volumeLabel();
    const heading = typeof this._config.title === "string" && this._config.title
      ? `<div class="heading">${this._escape(this._config.title)}</div>` : "";
    const stale = this._state(this._config.reading_stale)?.state === "on";
    const offline = this._state(this._config.api_connected)?.state === "off";
    const status = !hasLevel ? "Tank reading unavailable" : stale ? "Stale tank reading" :
      offline ? "Last API poll failed" : capacity === null ? "Tank capacity unavailable" : "";
    const statusHtml = status ? `<div class="status" role="status">${this._escape(status)}</div>` : "";
    const fill = hasLevel ? `<g clip-path="url(#tank-fill)"><rect x="${regionLeft}" y="${fillY}" width="${regionRight - regionLeft}" height="${regionBottom - fillY}" fill="${this._escape(color)}" opacity="0.55"/><rect x="${regionLeft}" y="${fillY}" width="${regionRight - regionLeft}" height="0.45" fill="white" opacity="0.35"/></g>` : "";
    const interactive = this._config.tap_action?.action !== "none";
    const metrics = this._summaryMetrics();
    const summary = metrics.length ? `<div class="summary">${metrics.map((metric) => `<div class="metric"><div class="metric-label">${this._escape(metric.label)}</div><div class="metric-value">${this._escape(metric.value ?? "—")}</div></div>`).join("")}</div>` : "";
    const historyEntity = this._config.history_entity ?? this._config.gas_consumption ?? this._config.energy_consumption ?? this._config.tank_level;
    const showEnergy = this._config.show_energy_link !== false && Boolean(this._config.gas_consumption || this._config.energy_consumption);
    const actions = `<div class="actions"><button class="action history-action" type="button">History</button>${showEnergy ? `<button class="action energy-action" type="button">Energy</button>` : ""}</div>`;

    this._root.innerHTML = `<ha-card><div class="wrap" ${interactive ? 'role="button" tabindex="0" aria-label="Tank details"' : ""}>${heading}<div class="label level">${hasLevel ? this._formatNumber(percent, "level_decimals", 1) + "%" : "—"}</div><div class="label gallons">${this._escape(gallons)}</div><svg class="tank ${orientation}" xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet"><defs><clipPath id="tank-fill">${clipRects}</clipPath><filter id="tank-outline" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feFlood flood-color="currentColor" result="outline-color"/><feComposite in="outline-color" in2="SourceAlpha" operator="in"/></filter></defs>${fill}<image href="${imageUrl}" x="0" y="0" width="64" height="64" preserveAspectRatio="xMidYMid meet" filter="url(#tank-outline)"/>${delivery}</svg></div>${statusHtml}${summary}${actions}</ha-card>`;

    const wrap = this._root.querySelector(".wrap");
    if (interactive && wrap) {
      wrap.addEventListener("click", () => this._handleAction(this._config.tap_action, this._config.tank_level));
      wrap.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          this._handleAction(this._config.tap_action, this._config.tank_level);
        }
      });
    }
    this._root.querySelector(".history-action")?.addEventListener("click", () => this._showMoreInfo(historyEntity));
    this._root.querySelector(".energy-action")?.addEventListener("click", () => this._navigate(this._config.energy_dashboard_path ?? "/energy"));
  }
}

if (!customElements.get(CARD_TAG)) customElements.define(CARD_TAG, TankUtilityNGGauge);
window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === CARD_TAG)) {
  window.customCards.push({ type: CARD_TAG, name: "Tank Utility NG Gauge", description: "Included Tank Utility NG propane gauge with capacity/orientation-aware artwork, Energy Dashboard navigation, history access, and optional consumption summaries." });
}


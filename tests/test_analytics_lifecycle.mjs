/* Simulated DOM and HA Recorder calls; no real browser or network is required. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

class Element {
  constructor() { this.children = []; this.dataset = {}; this.style = {}; this.attributes = {}; this.textContent = ""; this.clientWidth = 350; this.hidden = false; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener() {}
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren() { this.children = []; }
  getContext() {
    const ctx = {fillText:()=>{}, scale:()=>{}, stroke:()=>{}, fillRect:()=>{}, beginPath:()=>{}, moveTo:()=>{}, lineTo:()=>{}, arc:()=>{}, fill:()=>{}, save:()=>{}, restore:()=>{}, rect:()=>{}, clip:()=>{}, setLineDash:()=>{}};
    return ctx;
  }
}

const registry = new Map();
globalThis.HTMLElement = class extends Element {
  constructor() { super(); this.isConnected = true; }
  attachShadow() {
    const nodes = new Map();
    this.shadowRoot = new Element();
    this.shadowRoot.querySelector = (selector) => {
      if (!nodes.has(selector)) nodes.set(selector, new Element());
      return nodes.get(selector);
    };
  }
};
globalThis.document = { createElement: () => new Element() };
globalThis.window = {
  customElements: { get: (tag) => registry.get(tag), define: (tag, cls) => registry.set(tag,cls) },
  devicePixelRatio: 1,
};
globalThis.getComputedStyle = () => ({color:"#17212b",getPropertyValue:()=>""});
const source = await readFile(new URL("../custom_components/tank_utility_ng/frontend/tank-utility-ng-analytics.js",import.meta.url),"utf8");
await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const Card = registry.get("tank-utility-ng-analytics");

const config = {tank_level:"sensor.level",consumption:"sensor.used",deliveries:"sensor.delivered",outdoor_temperature:"sensor.outdoor",days:30};
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function mockHass() {
  const requests = [];
  const hass = {
    connection:{}, config:{time_zone:"America/New_York",unit_system:{temperature:"°F"}},
    callWS: (request) => new Promise((resolve,reject) => requests.push({request,resolve,reject})),
  };
  return {hass,requests};
}
function resolvedRows(request) {
  // At current-day noon in HA-local calendar time, using UTC end instant as a valid
  // timestamp for fixture mapping. This is simulated Recorder data only.
  const result = {};
  for (const id of request.statistic_ids) {
    result[id] = [{start:Date.parse(request.end_time),mean:65,change:1,min:30}];
  }
  return result;
}

test("combined mode bounds and de-duplicates Recorder queries", async () => {
  const instance = new Card();
  instance.setConfig(config);
  const {hass,requests} = mockHass();
  instance.hass = hass;
  assert.equal(requests.length,1);
  assert.equal(requests[0].request.type,"recorder/statistics_during_period");
  assert.deepEqual(requests[0].request.statistic_ids,["sensor.level","sensor.used","sensor.delivered","sensor.outdoor"]);
  assert.equal(requests[0].request.period,"day");
  requests[0].resolve(resolvedRows(requests[0].request));
  await flush();
  assert.equal(instance._rows.length,30);
  assert.equal(instance._rows.at(-1).level,65);
  assert.equal(instance._el(".day-detail").children.length,4);
  for(let i=0;i<20;i++) instance.hass={...hass,states:{}};
  assert.equal(requests.length,1);
  instance._move(-1);
  assert.equal(instance._selected,instance._rows[28].day);
  instance._load(false);
  assert.equal(requests.length,1);
  instance.disconnectedCallback();
});

test("range changes discard obsolete responses; errors keep same-range data", async () => {
  const instance = new Card();
  instance.setConfig(config);
  const {hass,requests} = mockHass();
  instance.hass=hass;
  instance._days=7;
  instance._load(true);
  assert.equal(requests.length,2);
  requests[1].resolve(resolvedRows(requests[1].request));
  await flush();
  assert.equal(instance._rows.length,7);
  requests[0].resolve(resolvedRows(requests[0].request));
  await flush();
  assert.equal(instance._rows.length,7);
  instance._load(true);
  requests[2].reject(new Error("private error detail"));
  await flush();
  assert.equal(instance._rows.at(-1).level,65);
  assert.match(instance._el(".status").textContent,/previously loaded/);
  assert.doesNotMatch(instance._el(".status").textContent,/private error detail/);
  instance.disconnectedCallback();
});

test("disconnected request cannot overwrite subsequent connection", async () => {
  const instance = new Card();
  instance.setConfig(config);
  const {hass,requests} = mockHass();
  instance.hass=hass;
  instance.isConnected=false; instance.disconnectedCallback();
  requests[0].resolve(resolvedRows(requests[0].request));
  await flush();
  assert.equal(instance._loadedKey,null);
  instance.isConnected=true; instance.connectedCallback();
  assert.equal(requests.length,2);
  requests[1].resolve(resolvedRows(requests[1].request));
  await flush();
  assert.equal(instance._rows.at(-1).level,65);
  instance.isConnected=false; instance.disconnectedCallback();
});

test("native mode delegates to HA helpers instead of making direct Recorder requests", async () => {
  const nativeConfigs = [];
  window.loadCardHelpers = async () => ({ createCardElement: (cfg) => {
    nativeConfigs.push(cfg); return new Element();
  } });
  const instance = new Card();
  instance.setConfig({...config,energy_date_selection:true,collection_key:"energy_propane"});
  const {hass,requests}=mockHass();
  instance.hass=hass;
  await flush();
  assert.equal(nativeConfigs.length,5);
  assert.equal(nativeConfigs[0].type,"energy-date-selection");
  assert.ok(nativeConfigs.every(cfg=>cfg.collection_key==="energy_propane"));
  assert.equal(requests.length,0);
  assert.ok(instance._nativeCards.every(card=>card.hass===hass));
  instance.disconnectedCallback();
});

function tankStates(temperatureId = "sensor.renamed_temperature", deviceId = "tank-a") {
  return {
    "sensor.level": {attributes:{device_id:deviceId}},
    [temperatureId]: {attributes:{device_id:deviceId,device_class:"temperature",state_class:"measurement",
      reported_temperature:24.36,reported_unit_detected:"F"}},
    "sensor.another_monitor": {attributes:{device_id:"tank-b",device_class:"temperature",state_class:"measurement",
      reported_temperature:30,reported_unit_detected:"F"}},
  };
}

test("automatic tank temperature is queried and labelled in combined charts", async () => {
  const instance = new Card();
  const {outdoor_temperature,...auto} = config;
  instance.setConfig(auto);
  const {hass,requests} = mockHass();
  instance.hass={...hass,states:tankStates()};
  assert.deepEqual(requests[0].request.statistic_ids,["sensor.level","sensor.used","sensor.delivered","sensor.renamed_temperature"]);
  requests[0].resolve(resolvedRows(requests[0].request));
  await flush();
  assert.equal(instance._series.at(-1).label,"Minimum tank temperature");
  assert.match(instance._el(".correlation").textContent,/Tank temperature correlation/);
  assert.match(instance._el(".temperature-note").textContent,/not necessarily the ambient air minimum/);
  instance.disconnectedCallback();
});

test("manual refresh discovers a changed temperature source and rejects obsolete statistics", async () => {
  const instance = new Card();
  const {outdoor_temperature,...auto} = config;
  instance.setConfig(auto);
  const {hass,requests}=mockHass();
  instance.hass={...hass,states:tankStates("sensor.old_temperature")};
  instance.hass={...hass,states:tankStates("sensor.new_temperature")};
  instance._load(true);
  assert.equal(requests.length,2);
  assert.equal(requests[1].request.statistic_ids.at(-1),"sensor.new_temperature");
  requests[1].resolve(resolvedRows(requests[1].request));
  await flush();
  const newKey=instance._loadedKey;
  requests[0].resolve(resolvedRows(requests[0].request));
  await flush();
  assert.equal(instance._loadedKey,newKey);
  assert.equal(instance._series.at(-1).id,"sensor.new_temperature");
  instance.disconnectedCallback();
});

test("native Energy charts discover tank temperature without direct Recorder queries", async () => {
  const nativeConfigs=[];
  window.loadCardHelpers=async()=>({createCardElement:(cfg)=>{
    nativeConfigs.push(cfg); return new Element();
  }});
  const instance=new Card();
  const {outdoor_temperature,...auto}=config;
  instance.setConfig({...auto,energy_date_selection:true});
  const {hass,requests}=mockHass();
  instance.hass={...hass,states:tankStates()};
  await flush();
  assert.equal(nativeConfigs.length,5);
  assert.equal(nativeConfigs.at(-1).title,"Minimum tank temperature");
  assert.equal(nativeConfigs.at(-1).entities[0].entity,"sensor.renamed_temperature");
  assert.equal(requests.length,0);
  instance.disconnectedCallback();
});

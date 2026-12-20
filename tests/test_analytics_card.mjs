import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const source = await readFile(new URL("../custom_components/tank_utility_ng/frontend/tank-utility-ng-analytics.js", import.meta.url), "utf8");
const card = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const config = card.validateConfig({
  tank_level: "sensor.level", consumption: "sensor.used", deliveries: "sensor.delivered",
  outdoor_temperature: "sensor.outdoor", days: 30,
});
const series = card.statisticSeries(config, "°F");
const day = 86400000;

test("validates required sensors, optional sensors, range and collection key", () => {
  assert.throws(() => card.validateConfig({ tank_level: "sensor.level" }));
  assert.throws(() => card.validateConfig({ ...config, days: 60 }));
  assert.throws(() => card.validateConfig({ ...config, collection_key: "wrong" }));
  assert.throws(() => card.validateConfig({ ...config, outdoor_temperature: "bad-id" }));
  assert.equal(card.validateConfig({ ...config, days: 365 }).days, 365);
});

test("calendar dates follow HA timezone across DST and not browser-local dates", () => {
  const t = Date.parse("2026-03-10T02:00:00Z");
  const window = card.calendarWindow(t, 7, "America/New_York");
  assert.equal(window.today, "2026-03-09");
  assert.deepEqual(window.keys, ["2026-03-03","2026-03-04","2026-03-05","2026-03-06","2026-03-07","2026-03-08","2026-03-09"]);
  assert.ok(Date.parse(window.start) < Date.parse("2026-03-03T05:00:00Z"));
  assert.equal(card.safeTimeZone("No/Such_Zone"), "UTC");
});

test("365-day request is bounded and covers year boundaries", () => {
  const result = card.calendarWindow(Date.parse("2026-12-18T12:00:00Z"), 365, "UTC");
  assert.equal(result.keys.length, 365);
  assert.equal(result.keys[0], "2025-12-19");
  assert.equal(result.keys.at(-1), "2026-12-18");
});

test("daily statistics retain zero, missing, invalid and negative temperature distinctly", () => {
  const keys = ["2026-03-08","2026-03-09","2026-03-10"];
  const a = Date.parse("2026-03-08T05:00:00Z"), b = Date.parse("2026-03-09T04:00:00Z");
  const rows = card.dailyRows({
    "sensor.level": [{start:a,mean:65},{start:b,mean:110},{start:b+day,mean:null}],
    "sensor.used": [{start:a,change:0},{start:b,change:2.5},{start:b+day,change:-4}],
    "sensor.delivered": [{start:a,change:0},{start:b+day,change:50}],
    "sensor.outdoor": [{start:a,min:-3},{start:b,min:0},{start:b+day,min:null}],
  }, keys, "America/New_York", series);
  assert.deepEqual(rows, [
    {day:keys[0],level:65,used:0,delivered:0,temperature:-3},
    {day:keys[1],level:null,used:2.5,delivered:null,temperature:0},
    {day:keys[2],level:null,used:null,delivered:50,temperature:null},
  ]);
});

test("does not invent absent statistics or fall back to cumulative sum", () => {
  const rows = card.dailyRows({"sensor.used":[{start:"2026-12-18T00:00:00Z",sum:123}]},
    ["2026-12-18"], "UTC", series);
  assert.equal(rows[0].used, null);
  assert.equal(rows[0].level, null);
});

test("correlation uses matched completed days with zero detected deliveries only", () => {
  const rows = Array.from({length:7}, (_,i) => ({
    day:"2026-12-0" + (i+1), temperature:20+i, used:8-i, delivered:0,
  }));
  rows.push({day:"2026-12-08",temperature:100,used:100,delivered:50});
  rows.push({day:"2026-12-09",temperature:100,used:100,delivered:null});
  rows.push({day:"2026-12-10",temperature:100,used:100,delivered:0});
  assert.deepEqual(card.temperatureCorrelation(rows,"2026-12-10"),{n:7,r:-1});
  assert.equal(card.temperatureCorrelation(rows.slice(0,6),"2026-12-10").r,null);
  assert.equal(card.temperatureCorrelation(rows.slice(0,7).map(r=>({...r,used:0})),"2026-12-10").r,null);
});

test("native Energy graphs use supported daily stat types and shared collection key", () => {
  const cards = card.nativeCardConfigs({...config,show_date_selector:true,collection_key:"energy_propane"},"°F");
  assert.equal(cards[0].type,"energy-date-selection");
  assert.deepEqual(cards.slice(1).map(c=>c.stat_types),[["mean"],["change"],["change"],["min"]]);
  assert.ok(cards.every(c=>c.collection_key==="energy_propane"));
  assert.ok(cards.slice(1).every(c=>c.energy_date_selection && c.period==="day"));
  assert.ok(card.nativeCardConfigs({...config,show_date_selector:false},"°F").every(c=>c.type==="statistics-graph"));
});

const tempState = (deviceId) => ({
  state: "24.36",
  attributes: {
    device_id: deviceId, device_class: "temperature", state_class: "measurement",
    unit_of_measurement: "°F", reported_temperature: 24.36, reported_unit_detected: "F",
  },
});
const automatic = card.validateConfig({
  tank_level: "sensor.house_tank_tank_level",
  consumption: "sensor.house_tank_propane_consumption",
  deliveries: "sensor.yard_west_house_tank_propane_delivered",
});
const tankStates = {
  [automatic.tank_level]: { attributes: { device_id: "tank-one" } },
  "sensor.renamed_monitor_thermometer": tempState("tank-one"),
  "sensor.other_tank_temperature": tempState("tank-two"),
  "sensor.house_tank_tank_temperature": { attributes:{device_class:"temperature",state_class:"measurement"} },
};

test("auto-selects the same monitor by full device identity, not name or prefix", () => {
  const source = card.resolveTemperatureSource(automatic, tankStates);
  assert.deepEqual(source, {id:"sensor.renamed_monitor_thermometer",kind:"tank"});
  const configSeries = card.statisticSeries(automatic,"°F",source);
  assert.equal(configSeries.at(-1).label,"Minimum tank temperature");
  assert.equal(configSeries.at(-1).type,"min");
  assert.equal(configSeries.at(-1).unit,"°F");
  const cards = card.nativeCardConfigs(automatic,"°F",source);
  assert.equal(cards.at(-1).title,"Minimum tank temperature");
  assert.equal(cards.at(-1).entities[0].entity,source.id);
});

test("explicit external override, explicit tank sensor, and opt-out preserve configuration", () => {
  const override = card.validateConfig({...automatic,outdoor_temperature:"sensor.weather"});
  assert.deepEqual(card.resolveTemperatureSource(override,tankStates),{id:"sensor.weather",kind:"outdoor"});
  assert.deepEqual(card.resolveTemperatureSource({...automatic,outdoor_temperature:"sensor.renamed_monitor_thermometer"},tankStates),
    {id:"sensor.renamed_monitor_thermometer",kind:"tank"});
  const disabled = card.validateConfig({...automatic,outdoor_temperature:false});
  assert.equal(card.resolveTemperatureSource(disabled,tankStates),null);
  assert.equal(card.statisticSeries(disabled,"°F").length,3);
  assert.throws(()=>card.validateConfig({...automatic,outdoor_temperature:true}));
  assert.throws(()=>card.validateConfig({...automatic,outdoor_temperature:automatic.consumption}));
});

test("never guesses an ambiguous, unrelated, absent or non-measurement source", () => {
  assert.equal(card.resolveTemperatureSource(automatic,{}),null);
  assert.equal(card.resolveTemperatureSource(automatic,{...tankStates,"sensor.another_copy":tempState("tank-one")}),null);
  const changed = {...tankStates};
  changed["sensor.renamed_monitor_thermometer"]={attributes:{...tempState("tank-one").attributes,state_class:"total"}};
  assert.equal(card.resolveTemperatureSource(automatic,changed),null);
  changed["sensor.renamed_monitor_thermometer"]={attributes:{device_id:"tank-one",device_class:"temperature",state_class:"measurement"}};
  assert.equal(card.resolveTemperatureSource(automatic,changed),null);
});

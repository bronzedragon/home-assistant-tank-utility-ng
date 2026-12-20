import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const source=await readFile(new URL("../custom_components/tank_utility_ng/frontend/tank-utility-ng-energy.js",import.meta.url),"utf8");
const m=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const cfg={type:"gas",collection_key:"energy_dashboard"};
const native=()=>({type:"sections",max_columns:3,sections:[{type:"grid",column_span:3,cards:[{type:"energy-compare"},{type:"energy-gas-graph"},{type:"energy-sources-table"}]}],footer:{card:{type:"energy-date-selection",collection_key:"energy_dashboard"}}});
const tank=(name)=>({source_ids:["sensor."+name+"_gas","sensor."+name+"_kwh"],gauge:{title:name,tank_level:"sensor."+name+"_level",gallons_remaining:"sensor."+name+"_remaining",tank_capacity:"sensor."+name+"_capacity",gas_consumption:"sensor."+name+"_gas"},analytics:{title:name+" history",tank_level:"sensor."+name+"_level",consumption:"sensor."+name+"_used",outdoor_temperature:"sensor."+name+"_temp"}});
const a=tank("house"),b=tank("garage");
const discovery={schema:1,tanks:[a,b,a]};
const states=Object.fromEntries([a,b].flatMap(t=>[...t.source_ids,...Object.values(t.gauge),...Object.values(t.analytics)]).filter(s=>s.startsWith("sensor.")).map(id=>[id,{state:"1"}]));
const prefs={energy_sources:[{type:"gas",stat_energy_from:a.source_ids[0]},{type:"gas",stat_energy_from:a.source_ids[1]},{type:"grid",stat_energy_from:b.source_ids[0]}]};
const harness=(overrides={})=>{
  const calls=[];
  const hass={panelUrl:"energy",states,callWS:async msg=>{
    calls.push(msg.type);
    if(msg.type==="frontend/get_version")return {version:m.SUPPORTED_FRONTEND};
    if(msg.type==="tank_utility_ng/energy_cards")return discovery;
    if(msg.type==="energy/get_prefs")return prefs;
    throw Error("unexpected command");
  },...overrides};
  return {hass,calls};
};

test("only exact configured gas sources, one gauge per tank, native order preserved",()=>{
  const view=native();
  const next=m.appendTankCards(view,discovery,prefs,states);
  assert.notEqual(next,view);
  assert.deepEqual(view,native());
  assert.deepEqual(next.sections[0].cards.map(c=>c.type),["energy-compare","custom:tank-utility-ng-gauge","energy-gas-graph","energy-sources-table","custom:tank-utility-ng-analytics"]);
  assert.equal(next.sections[0].cards[1].history_entity,a.source_ids[0]);
  assert.equal(next.sections[0].cards[1].show_energy_link,false);
  assert.equal(next.sections[0].cards.at(-1).collection_key,"energy_dashboard");
  assert.equal(next.sections[0].cards.at(-1).show_date_selector,false);
  assert.equal(next.footer,view.footer);
  assert.equal(m.appendTankCards(next,discovery,prefs,states),next);
});

test("multiple configured tanks and energy-equivalent gas source",()=>{
  const next=m.appendTankCards(native(),discovery,{energy_sources:[{type:"gas",stat_energy_from:a.source_ids[1]},{type:"gas",stat_energy_from:b.source_ids[0]}]},states);
  assert.equal(next.sections[0].cards.filter(c=>c.type==="custom:tank-utility-ng-gauge").length,2);
  assert.equal(next.sections[0].cards[1].history_entity,a.source_ids[1]);
});

test("no matching source, missing required state, disabled option, unknown schema or shape fail closed",()=>{
  const v=native();
  assert.equal(m.appendTankCards(v,discovery,{energy_sources:[]},states),v);
  assert.equal(m.appendTankCards(v,discovery,prefs,{}),v);
  assert.equal(m.appendTankCards(v,{schema:1,tanks:[]},prefs,states),v);
  assert.equal(m.appendTankCards(v,{schema:2,tanks:[a]},prefs,states),v);
  const changed={...v,max_columns:4};
  assert.equal(m.appendTankCards(changed,discovery,prefs,states),changed);
});

test("native mode only, never calls write endpoints",async()=>{
  const {hass,calls}=harness();
  const v=native();
  let loaded=0;
  const load=async analytics=>{assert.equal(analytics,true);loaded++;};
  assert.equal(await m.enhanceNativeGas(v,cfg,{...hass,panelUrl:"lovelace"},load),v);
  assert.deepEqual(calls,[]);
  const next=await m.enhanceNativeGas(v,cfg,hass,load);
  assert.notEqual(next,v);
  assert.deepEqual(calls,["frontend/get_version","tank_utility_ng/energy_cards","energy/get_prefs"]);
  assert.equal(loaded,1);
});

test("unsupported frontend and failed card loading preserve exact native result",async()=>{
  const v=native();
  const {hass}=harness({callWS:async()=>({version:"future"})});
  assert.equal(await m.enhanceNativeGas(v,cfg,hass,async()=>assert.fail()),v);
  const ok=harness();
  assert.equal(await m.enhanceNativeGas(v,cfg,ok.hass,async()=>{throw Error("missing");}),v);
});

test("wrapper is idempotent and native failures are not swallowed",async()=>{
  let count=0;
  const v=native();
  class Strategy{static async generate(){count++;return v;}}
  const {hass}=harness();
  assert.equal(m.installGasStrategy(Strategy,async()=>{}),true);
  const wrapped=Strategy.generate;
  assert.equal(m.installGasStrategy(Strategy,async()=>{}),true);
  assert.equal(Strategy.generate,wrapped);
  assert.notEqual(await Strategy.generate(cfg,hass),v);
  assert.equal(count,1);
  class Broken{static async generate(){throw Error("native");}}
  assert.equal(m.installGasStrategy(Broken),true);
  await assert.rejects(Broken.generate(cfg,hass),/native/);
});

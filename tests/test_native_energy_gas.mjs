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
    if(msg.type==="frontend/get_version")return {version:m.SUPPORTED_FRONTENDS[0]};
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
  assert.deepEqual(next.sections[0].cards.map(c=>c.type),["energy-compare","custom:tank-utility-ng-gauge","energy-gas-graph","energy-sources-table","heading","statistics-graph","statistics-graph","statistics-graph"]);
  assert.equal(next.sections[0].cards[1].history_entity,a.source_ids[0]);
  assert.equal(next.sections[0].cards[1].show_energy_link,false);
  assert.equal(next.sections[0].cards.at(-1).collection_key,"energy_dashboard");
  assert.equal(next.sections[0].cards.at(-1).energy_date_selection,true);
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
  const load=async (...args)=>{assert.equal(args.length,0);loaded++;};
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

test("both explicitly reviewed frontend builds allow native placement",async()=>{
  assert.deepEqual(m.SUPPORTED_FRONTENDS,["20261125.5","20261125.7"]);
  for(const version of m.SUPPORTED_FRONTENDS){
    const v=native();
    const {hass}=harness({callWS:async msg=>{
      if(msg.type==="frontend/get_version")return {version};
      if(msg.type==="tank_utility_ng/energy_cards")return discovery;
      if(msg.type==="energy/get_prefs")return prefs;
      throw Error("unexpected command");
    }});
    let loaded=0;
    const next=await m.enhanceNativeGas(v,cfg,hass,async()=>{loaded++;});
    assert.notEqual(next,v);
    assert.equal(next.sections[0].cards.filter(c=>c.type==="custom:tank-utility-ng-gauge").length,1);
    assert.equal(loaded,1);
  }
});

test("unreviewed patch builds fail closed before discovery or module loading",async()=>{
  for(const version of ["20261125.6","20261125.8","20261201.0",undefined]){
    const v=native(), calls=[];
    const {hass}=harness({callWS:async msg=>{
      calls.push(msg.type);
      return {version};
    }});
    assert.equal(await m.enhanceNativeGas(v,cfg,hass,async()=>assert.fail()),v);
    assert.deepEqual(calls,["frontend/get_version"]);
  }
});

test("reported HA 2026.12.3 configuration with mixed entity prefixes and gauges only",async()=>{
  const gauge={
    tank_level:"sensor.house_tank_tank_level",
    gallons_remaining:"sensor.house_tank_gallons_remaining",
    tank_capacity:"sensor.house_tank_tank_capacity",
    gas_consumption:"sensor.house_tank_gas_consumption",
    orientation:"sensor.yard_west_house_tank_tank_orientation",
    delivery:"binary_sensor.house_tank_delivery_detected",
    title:"House Tank — current tank level",
  };
  const actualDiscovery={schema:1,tanks:[{gauge,source_ids:[gauge.gas_consumption],analytics:null}]};
  const actualPrefs={energy_sources:[{type:"gas",stat_energy_from:gauge.gas_consumption}]};
  const actualStates=Object.fromEntries(Object.values(gauge).filter(id=>/^(sensor|binary_sensor)\./.test(id)).map(id=>[id,{state:"1"}]));
  const {hass}=harness({states:actualStates,callWS:async msg=>{
    if(msg.type==="frontend/get_version")return {version:"20261125.7"};
    if(msg.type==="tank_utility_ng/energy_cards")return actualDiscovery;
    if(msg.type==="energy/get_prefs")return actualPrefs;
    throw Error("unexpected command");
  }});
  const next=await m.enhanceNativeGas(native(),cfg,hass,async (...args)=>assert.equal(args.length,0));
  const cards=next.sections[0].cards;
  assert.equal(cards.filter(c=>c.type==="custom:tank-utility-ng-gauge").length,1);
  assert.equal(cards.filter(c=>c.type==="statistics-graph" || c.type==="custom:tank-utility-ng-analytics").length,0);
  assert.equal(cards[1].orientation,gauge.orientation);
  assert.equal(cards[1].delivery,gauge.delivery);
  assert.equal(cards[1].tank_level,gauge.tank_level);
});

test("no compatible tank leaves native view unchanged and does not load cards",async()=>{
  for(const reply of [{schema:1,tanks:[]},{schema:2,tanks:[]},null]){
    const v=native();
    const {hass}=harness({callWS:async msg=>msg.type==="frontend/get_version"?{version:"20261125.7"}:reply});
    assert.equal(await m.enhanceNativeGas(v,cfg,hass,async()=>assert.fail()),v);
  }
});

test("native history generates direct cards without Lovelace helpers",async()=>{
  const v=native();
  const d={schema:1,tanks:[{...a,analytics:{...a.analytics,deliveries:"sensor.house_delivered"}}]};
  const s={...states,"sensor.house_delivered":{state:"0"}};
  const {hass}=harness({states:s,callWS:async msg=>{
    if(msg.type==="frontend/get_version")return {version:"20261125.7"};
    if(msg.type==="tank_utility_ng/energy_cards")return d;
    if(msg.type==="energy/get_prefs")return prefs;
    throw Error("unexpected command");
  }});
  let loads=0;
  const next=await m.enhanceNativeGas(v,cfg,hass,async (...args)=>{
    assert.equal(args.length,0);
    loads++;
  });
  const cards=next.sections[0].cards;
  const graphs=cards.filter(c=>c.type==="statistics-graph");
  assert.equal(loads,1);
  assert.equal(cards.filter(c=>c.type==="custom:tank-utility-ng-analytics").length,0);
  assert.equal(cards.filter(c=>c.type==="energy-date-selection").length,0);
  assert.equal(cards.find(c=>c.type==="heading").heading,a.analytics.title);
  assert.deepEqual(graphs.map(c=>c.stat_types),[["mean"],["change"],["change"],["min"]]);
  assert.deepEqual(graphs.map(c=>c.entities[0].entity),[a.gauge.tank_level,a.analytics.consumption,"sensor.house_delivered",a.analytics.outdoor_temperature]);
  for(const graph of graphs){
    assert.equal(graph.collection_key,"energy_dashboard");
    assert.equal(graph.energy_date_selection,true);
    assert.equal(graph.period,"day");
  }
  assert.equal(graphs[0].max_y_axis,100);
  assert.match(graphs[3].title,/Minimum recorded tank temperature/);
  assert.equal(next.footer,v.footer);
  assert.equal(m.appendTankCards(next,d,prefs,s),next);
});

test("native history omits unavailable or repeated series",()=>{
  const d={schema:1,tanks:[{...a,analytics:{...a.analytics,deliveries:a.analytics.consumption,outdoor_temperature:"sensor.missing"}}]};
  const graphs=m.appendTankCards(native(),d,prefs,states).sections[0].cards.filter(c=>c.type==="statistics-graph");
  assert.deepEqual(graphs.map(c=>c.entities[0].entity),[a.gauge.tank_level,a.analytics.consumption]);
});

test("multiple tanks get separate history headings and charts",()=>{
  const p={energy_sources:[{type:"gas",stat_energy_from:a.source_ids[0]},{type:"gas",stat_energy_from:b.source_ids[0]}]};
  const cards=m.appendTankCards(native(),discovery,p,states).sections[0].cards;
  assert.deepEqual(cards.filter(c=>c.type==="heading").map(c=>c.heading),[a.analytics.title,b.analytics.title]);
  assert.equal(cards.filter(c=>c.type==="statistics-graph").length,6);
  assert.equal(cards.filter(c=>c.type==="custom:tank-utility-ng-gauge").length,2);
});

test("native gauge forwards only its readable last delivery timestamp",()=>{
  const delivery="sensor.yard_west_house_tank_last_delivery";
  const d={schema:1,tanks:[{...a,gauge:{...a.gauge,last_delivery:delivery}}]};
  const read=m.appendTankCards(native(),d,prefs,{...states,[delivery]:{state:"unknown"}});
  assert.equal(read.sections[0].cards[1].last_delivery,delivery);
  const omitted=m.appendTankCards(native(),d,prefs,states);
  assert.equal(omitted.sections[0].cards[1].last_delivery,undefined);
});

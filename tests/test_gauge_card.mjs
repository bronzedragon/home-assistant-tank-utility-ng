/* Simulated frontend gauge tests: no browser/network required. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

class Element {
  constructor() { this.children=[]; this.innerHTML=""; this.listeners={}; }
  appendChild(e) { this.children.push(e); }
  querySelector(selector) { return this.children.find(e=>e.selector===selector) || null; }
  addEventListener(name, fn) { this.listeners[name]=fn; }
}
let Gauge;
globalThis.HTMLElement=class extends Element {
  constructor(){super();this.isConnected=true;this.events=[];}
  attachShadow(){this.shadowRoot=new Element();}
  dispatchEvent(event){this.events.push(event);return true;}
};
const navigation=[], opened=[];
const registry = new Map();
globalThis.customElements={get:(k)=>registry.get(k),define:(k,v)=>{registry.set(k,v);Gauge=v;}};
globalThis.window={
  customCards:[], location:{origin:"https://example.invalid",href:"https://example.invalid/lovelace"},
  open:(...args)=>opened.push(args),dispatchEvent:()=>{},
};
globalThis.history={pushState:(a,b,path)=>navigation.push(path)};
globalThis.document={createElement:()=>new Element()};
const source=await readFile(new URL("../custom_components/tank_utility_ng/frontend/tank-utility-ng-gauge.js",import.meta.url),"utf8");
await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const config={
  tank_level:"sensor.level",gallons_remaining:"sensor.gallons",tank_capacity:"sensor.capacity",
  delivery:"binary_sensor.delivery",reading_stale:"binary_sensor.stale",api_connected:"binary_sensor.connected",
  gas_consumption:"sensor.gas",
};
function states(level="65",gallons="208",extra={}){
  return {states:{
    "sensor.level":{state:level},
    "sensor.gallons":{state:gallons,attributes:{unit_of_measurement:"gal"}},
    "sensor.capacity":{state:"320",attributes:{orientation:"horizontal"}},
    "sensor.gas":{state:"400",attributes:{unit_of_measurement:"ft³"}},
    ...extra,
  }};
}
function make(){const card=new Gauge();card.setConfig(config);return card;}

test("gauge preserves actual zero and refuses to substitute zero for missing readings",()=>{
  const card=make();
  card.hass=states("0","0");
  assert.match(card._root.innerHTML,/class="label level">0%/);
  card.hass=states("unavailable","unavailable");
  assert.match(card._root.innerHTML,/Tank reading unavailable/);
  assert.match(card._root.innerHTML,/class="label level">—/);
  assert.doesNotMatch(card._root.innerHTML,/class="label level">0%/);
  assert.doesNotMatch(card._root.innerHTML,/<g clip-path/);
});

test("gauge shows stale state, History and Energy, and rejects invalid volume",()=>{
  const card=make();
  card.hass=states("65","<test & value>",{"binary_sensor.stale":{state:"on"}});
  assert.match(card._root.innerHTML,/Stale tank reading/);
  assert.match(card._root.innerHTML,/history-action/);
  assert.match(card._root.innerHTML,/energy-action/);
  assert.match(card._root.innerHTML,/class="label gallons">—/);
  assert.doesNotMatch(card._root.innerHTML,/<test & value>/);
});

test("delivery indicator retains timestamp-based expiry and uses local timer",()=>{
  const card=make();
  const now=Date.now;
  const start=Date.parse("2026-12-18T00:00:00Z");
  try{
    Date.now=()=>start+1000;
    const delivery={state:"on",attributes:{detected_at:new Date(start).toISOString(),expires_at:new Date(start+86400000).toISOString()}};
    card.hass=states("65","208",{"binary_sensor.delivery":delivery});
    assert.match(card._root.innerHTML,/>DELIVERY<animate/);
    assert.ok(card._deliveryTimer);
    Date.now=()=>start+86400000;
    card._render();
    assert.doesNotMatch(card._root.innerHTML,/>DELIVERY<animate/);
  }finally{Date.now=now;card.disconnectedCallback();}
});

test("more-info and navigation use configured local entities and safe URL protocols",()=>{
  const card=make();
  card._showMoreInfo("sensor.level");
  assert.equal(card.events[0].type,"hass-more-info");
  assert.deepEqual(card.events[0].detail,{entityId:"sensor.level"});
  card._navigate("/energy");
  assert.equal(navigation.at(-1),"/energy");
  const before=navigation.length;
  card._navigate("//example.invalid");
  assert.equal(navigation.length,before);
  card._handleAction({action:"url",url_path:"https://example.invalid/info"},"sensor.level");
  assert.equal(opened.at(-1)[0],"https://example.invalid/info");
  const n=opened.length;
  card._handleAction({action:"url",url_path:"file:///tmp/test"},"sensor.level");
  assert.equal(opened.length,n);
});

test("readings are separate from the tank artwork and format units and precision",()=>{
  const card=make();
  card.setConfig({...config,title:"House <Tank>",level_decimals:1,volume_decimals:2});
  card.hass=states("61.168","195.738");
  const html=card._root.innerHTML;
  assert.match(html,/House &lt;Tank&gt;/);
  assert.match(html,/class="label level">61[.,]2%/);
  assert.match(html,/class="label gallons">195[.,]74 gal/);
  assert.ok(html.indexOf('class="label gallons"') < html.indexOf('<svg'));
  card.hass=states("61.168","195.738",{"sensor.gallons":{state:"195.738"}});
  assert.match(card._root.innerHTML,/195[.,]74 gal/);
  card.setConfig({...config,level_decimals:0,volume_decimals:0,show_volume_unit:false});
  assert.match(card._root.innerHTML,/class="label level">61%/);
  assert.match(card._root.innerHTML,/class="label gallons">196<\/div>/);
});

test("optional temperature and refill date appear in the summary",()=>{
  const card=make();
  card.setConfig({...config,tank_temperature:"sensor.temp",estimated_refill_date:"sensor.refill"});
  card.hass={...states("61","195",{
    "sensor.temp":{state:"30.8",attributes:{unit_of_measurement:"°F"}},
    "sensor.refill":{state:"2027-03-08T12:00:00Z"},
  }),locale:{language:"en-US"},config:{time_zone:"America/New_York"}};
  assert.match(card._root.innerHTML,/Tank temperature/);
  assert.match(card._root.innerHTML,/30\.8 °F/);
  assert.match(card._root.innerHTML,/Mar 8, 2027/);
});

test("loading the bundled gauge module twice preserves the first registration",async()=>{
  const original=Gauge;
  await import("data:text/javascript;base64,"+Buffer.from(source+"\n// second resource URL").toString("base64"));
  assert.equal(Gauge,original);
  assert.equal(window.customCards.filter(c=>c.type==="tank-utility-ng-gauge").length,1);
});

test("last filled uses persistent timestamp and Home Assistant timezone",()=>{
  const card=make();
  card.setConfig({...config,last_delivery:"sensor.last_delivery",estimated_refill_date:"sensor.refill"});
  card.hass={...states("61","195",{
    "sensor.last_delivery":{state:"2025-12-15T01:30:00+00:00"},
    "sensor.refill":{state:"2027-03-08T12:00:00Z"},
    "binary_sensor.delivery":{state:"off",attributes:{detected_at:"2025-12-10T00:00:00Z"}},
  }),locale:{language:"en-US"},config:{time_zone:"America/New_York"}};
  assert.match(card._root.innerHTML,/Last filled<\/div><div class="metric-value">Dec 14, 2025/);
  assert.match(card._root.innerHTML,/Estimated refill<\/div><div class="metric-value">Mar 8, 2027/);
  assert.doesNotMatch(card._root.innerHTML,/>DELIVERY<animate/);
});

test("old manual cards use persisted detection timestamp after delivery expires",()=>{
  const card=make();
  card.hass={...states("61","195",{
    "binary_sensor.delivery":{state:"off",last_changed:"2025-12-18T12:00:00Z",
      attributes:{detected_at:"2025-12-15T12:00:00Z",expires_at:"2025-12-16T12:00:00Z"}},
  }),locale:{language:"en-US"},config:{time_zone:"America/New_York"}};
  assert.match(card._root.innerHTML,/Last filled<\/div><div class="metric-value">Dec 15, 2025/);
  assert.doesNotMatch(card._root.innerHTML,/>DELIVERY<animate/);
});

test("last filled does not infer historical deliveries from binary state changes",()=>{
  const card=make();
  card.hass=states("61","195",{"binary_sensor.delivery":{state:"off",last_changed:"2025-12-18T12:00:00Z"}});
  assert.match(card._root.innerHTML,/Last filled<\/div><div class="metric-value">Not recorded/);
  card.setConfig({...config,last_delivery:"sensor.last_delivery"});
  for(const state of ["unknown","unavailable","not a date","2099-01-01T00:00:00Z"]){
    card.hass=states("61","195",{
      "sensor.last_delivery":{state},
      "binary_sensor.delivery":{state:"off",attributes:{detected_at:"2025-12-15T12:00:00Z"}},
    });
    assert.match(card._root.innerHTML,new RegExp('Last filled</div><div class="metric-value">'+(state==="unknown"?"Not recorded":"Unavailable")));
  }
  card.hass=states();
  assert.match(card._root.innerHTML,/Last filled<\/div><div class="metric-value">Unavailable/);
  const minimal={...config};delete minimal.delivery;
  card.setConfig(minimal);
  assert.doesNotMatch(card._root.innerHTML,/Last filled/);
});

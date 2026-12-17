"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const {handleNuvioManifest,handleMainManifest} = require("../services/manifest-route-service");
const {CATALOG_DEFS} = require("../catalogs/catalog-defs");
const {QUICK_PICK_CATALOGS} = require("../catalogs/quick-picks");
const {buildCatalogsFromIds} = require("../services/manifest-service");

const movieSeries = {name:"stream",types:["movie","series"]};
const cases = [
 ["catalog only",{},null],
 ["empty arrays",{streamAddons:[],debridServices:[]},null],
 ["manual addon",{streamAddons:["https://example.test/manifest.json"]},movieSeries],
 ["multi debrid",{debridServices:[{service:"realdebrid",apiKey:"test-fixture"}]},movieSeries],
 ["legacy debrid",{debridService:"realdebrid",debridApiKey:"test-fixture"},movieSeries],
 ["Premiumize",{premiumizeLibraryEnabled:true,premiumizeApiKey:"test-fixture"},movieSeries],
 ["TorBox",{torboxLibraryEnabled:true,torboxLibraryApiKey:"test-fixture"},movieSeries],
 ["disabled cloud",{premiumizeLibraryEnabled:false,premiumizeApiKey:"test-fixture"},null],
 ["native TV",{catalogs:["nuvio_sports_live"]},{name:"stream",types:["tv"],idPrefixes:["nuvio_sport_"]}],
 ["native fixture",{catalogs:["sports_nba_fixtures"]},{name:"stream",types:["movie","tv"],idPrefixes:["sports:"]}],
 ["F1 archive",{catalogs:["f1_2025"]},{name:"stream",types:["movie"],idPrefixes:["sports:"]}],
 ["combined native",{catalogs:["sports_epl_fixtures","nuvio_sports_live"]},{name:"stream",types:["movie","tv"],idPrefixes:["sports:","nuvio_sport_"]}],
 ["mixed",{catalogs:["nuvio_sports_live"],streamAddons:["https://example.test/manifest.json"]},{name:"stream",types:["movie","series","tv"]}]
];
function configWith(overrides={}){
 return {catalogs:[],lastAccessed:new Date().toISOString(),tmdbKey:"test-fixture",mdblistKey:"test-fixture",...overrides};
}
async function manifest(handler,config,profile){
 let result;
 await handler({params:{token:"TESTFIXTURE"},query:profile?{profile}:{}},{
 json(value){result=value;return value;},status(code){throw Error("unexpected HTTP "+code);}
 },{
 loadConfigs:()=>({TESTFIXTURE:config}),readConfig:async()=>config,
 saveConfigs:()=>{throw Error("unexpected config write")},mutateAccount:()=>{throw Error("unexpected config mutation")},
 buildCatalogsFromIds,QUICK_PICK_CATALOGS,CATALOG_DEFS
 });
 assert.ok(result);
 return result;
}
const stream=m=>m.resources.find(x=>x==="stream"||x?.name==="stream")||null;
for(const [label,overrides,want] of cases) test("Nuvio "+label,async()=>{
 const m=await manifest(handleNuvioManifest,configWith(overrides));
 assert.ok(m.resources.includes("catalog"));
 assert.ok(m.resources.some(r=>r==="meta"||r?.name==="meta"));
 assert.deepEqual(stream(m),want);
});
test("profile-specific sources do not bleed from the base configuration",async()=>{
 const c=configWith({streamAddons:["https://example.test/manifest.json"],profiles:{catalogonly:{name:"Catalog only",overrides:{streamAddons:[],debridServices:[]}}}});
 assert.deepEqual(stream(await manifest(handleNuvioManifest,c)),movieSeries);
 assert.equal(stream(await manifest(handleNuvioManifest,c,"catalogonly")),null);
});
test("catalog and metadata declarations do not depend on manual streaming configuration",async()=>{
 const c=configWith({catalogs:["nuvio_sports_live"]});
 const a=await manifest(handleNuvioManifest,c);
 const b=await manifest(handleNuvioManifest,{...c,streamAddons:["https://example.test/manifest.json"]});
 assert.deepEqual(a.catalogs,b.catalogs);
 assert.deepEqual(a.resources.filter(r=>r?.name!=="stream"&&r!=="stream"),b.resources.filter(r=>r?.name!=="stream"&&r!=="stream"));
});
test("main manifest still supports catalog-only installs",async()=>{
 assert.equal(stream(await manifest(handleMainManifest,configWith())),null);
 assert.deepEqual(stream(await manifest(handleMainManifest,configWith({streamAddons:["https://example.test/manifest.json"]}))),movieSeries);
});


for (const [label, handler] of [["Nuvio", handleNuvioManifest], ["Stremio", handleMainManifest]]) {
 test(label + " declares reserved search catalogs once with required search input", async () => {
  const config = configWith({catalogs:["search_movies","search_series"]});
  const m = await manifest(handler, config);
  for (const [type, id] of [["movie","search_movies"],["series","search_series"]]) {
   const rows = m.catalogs.filter(c => c.type === type && c.id === id);
   assert.equal(rows.length, 1);
   assert.ok(rows[0].extra.some(e => e.name === "search" && e.isRequired === true));
  }
  const disabled = await manifest(handler, {...config, searchEnabled:false});
  assert.equal(disabled.catalogs.some(c => ["search_movies","search_series"].includes(c.id)), false);
 });
}

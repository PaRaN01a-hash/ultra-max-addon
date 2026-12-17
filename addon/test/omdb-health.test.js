const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const { getBestPoster } = require("../services/metadata-service");
test("OMDb rejects one probe per invalid key, isolates valid keys and recovers after cooldown", async () => {
  const original = axios.get;
  const originalNow = Date.now;
  let now = originalNow();
  let badCalls = 0, goodCalls = 0, recovered = false;
  Date.now = () => now;
  axios.get = async raw => {
    const url = new URL(raw);
    assert.equal(url.hostname, "www.omdbapi.com");
    if (url.searchParams.get("apikey") === "bad-test-key") {
      badCalls++;
      await new Promise(resolve => setImmediate(resolve));
      if (!recovered) throw Object.assign(new Error("unauthorized"), {response:{status:401}});
    } else goodCalls++;
    return {data:{Poster:"https://example.com/poster.jpg"}};
  };
  const poster = (key, id) => getBestPoster({type:"movie",imdbId:id,tmdbPosterPath:"/fallback.jpg",omdbKey:key});
  try {
    const results = await Promise.all(Array.from({length:60}, (_,i)=>poster("bad-test-key","tt"+i)));
    assert.equal(badCalls,1);
    assert.ok(results.every(p=>p==="https://image.tmdb.org/t/p/w500/fallback.jpg"));
    assert.equal(await poster("bad-test-key","tt999"),results[0]);
    assert.equal(badCalls,1);
    assert.equal(await poster("good-test-key","tt999"),"https://example.com/poster.jpg");
    assert.equal(goodCalls,1);
    now += 3600001;
    recovered = true;
    assert.equal(await poster("bad-test-key","tt999"),"https://example.com/poster.jpg");
    assert.equal(badCalls,2);
  } finally { axios.get=original; Date.now=originalNow; }
});

const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const {fetchCached} = require("../services/api-helpers");
test("TMDB rejected credential stops queued fanout and recovers independently", async () => {
  const original = axios.get, originalNow = Date.now;
  let now = originalNow(), badCalls = 0, recovered = false;
  Date.now = () => now;
  axios.get = async raw => {
    const key = new URL(raw).searchParams.get("api_key");
    if (key === "bad-test") {
      badCalls++;
      await new Promise(resolve => setImmediate(resolve));
      if (!recovered) throw Object.assign(new Error("unauthorized"),{response:{status:401}});
    }
    return {data:{ok:true}};
  };
  const lookup = (key,id) => fetchCached("https://api.themoviedb.org/3/movie/"+id+"?api_key="+key);
  try {
    const results = await Promise.allSettled(Array.from({length:60},(_,i)=>lookup("bad-test",i)));
    assert.ok(results.every(x=>x.status==="rejected"));
    assert.equal(badCalls,5);
    assert.deepEqual(await lookup("good-test",100),{ok:true});
    await assert.rejects(lookup("bad-test",101),/temporarily paused/);
    assert.equal(badCalls,5);
    now += 300001; recovered = true;
    assert.deepEqual(await lookup("bad-test",101),{ok:true});
    assert.equal(badCalls,6);
  } finally {axios.get=original;Date.now=originalNow;}
});

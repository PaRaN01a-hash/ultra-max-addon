const test = require("node:test");
const assert = require("node:assert/strict");
const { callGemini } = require("../services/ai-service");
test("Gemini cooldown isolates credentials, recovers and sanitizes errors", async () => {
  const original = global.fetch, originalNow = Date.now;
  let now = originalNow(), calls = 0, recovered = false;
  Date.now = () => now;
  global.fetch = async (url, opts) => {
    calls++;
    assert.ok(opts.signal);
    if (opts.headers["x-goog-api-key"] === "bad-key" && !recovered)
      return {ok:false,status:401,text:async()=>"sensitive provider body"};
    return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify({items:[{title:"The Matrix",year:1999}]})}]}}]})};
  };
  try {
    await assert.rejects(callGemini("movie","bad-key"), /^Error: Gemini request failed: status=401$/);
    await assert.rejects(callGemini("series","bad-key"), /temporarily paused/);
    assert.equal(calls,1);
    assert.equal((await callGemini("movie","good-key"))[0].title,"The Matrix");
    now += 3600001; recovered = true;
    assert.equal((await callGemini("movie","bad-key"))[0].title,"The Matrix");
    assert.equal(calls,3);
  } finally {global.fetch=original;Date.now=originalNow;}
});

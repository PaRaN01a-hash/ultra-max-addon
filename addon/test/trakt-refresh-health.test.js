const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const { getValidTraktToken } = require("../services/trakt-service");
test("Trakt concurrent rejected refreshes coalesce and new credentials bypass cooldown", async () => {
  const original = axios.post;
  let calls = 0;
  axios.post = async (url, body, options) => {
    calls++;
    assert.equal(options.timeout,10000);
    await new Promise(resolve => setImmediate(resolve));
    throw Object.assign(new Error("unauthorized"),{response:{status:401}});
  };
  const config = {traktAccessToken:"test-access",traktRefreshToken:"test-old",traktTokenExpiry:1};
  try {
    const results = await Promise.all(Array.from({length:40},()=>getValidTraktToken("test-account",config)));
    assert.ok(results.every(x=>x===null));
    assert.equal(calls,1);
    await getValidTraktToken("test-account",config);
    assert.equal(calls,1);
    await getValidTraktToken("test-account",{...config,traktRefreshToken:"test-new"});
    assert.equal(calls,2);
    await getValidTraktToken("other-account",config);
    assert.equal(calls,3);
  } finally {axios.post=original;}
});

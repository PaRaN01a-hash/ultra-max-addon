"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { handleMetaRequest } = require("../services/meta-handler-service");
const { handleConfiguredMeta } = require("../services/meta-route-service");

function fixture() {
  const calls = [];
  const fetchCached = async raw => {
    const url = new URL(raw);
    calls.push(url);
    if (url.pathname === "/3/tv/123") return {
      id: 123, name: "Example Show", genres: [], credits: { cast: [] },
      seasons: [{ season_number: 1 }, { season_number: 0 }, { season_number: -1 }, {}]
    };
    if (url.pathname === "/3/tv/123/season/0") return {
      episodes: [{ episode_number: 1, name: "Special" }]
    };
    if (url.pathname === "/3/tv/123/season/1") return {
      episodes: [{ episode_number: 1, name: "Pilot" }]
    };
    throw new Error("Unexpected TMDB path: " + url.pathname);
  };
  return { calls, fetchCached };
}

function assertSpecials(result, calls) {
  assert.deepEqual(result.meta.videos.map(v => [v.id, v.season, v.episode]), [
    ["tmdb:123:0:1", 0, 1], ["tmdb:123:1:1", 1, 1]
  ]);
  assert.equal(calls.some(url => url.pathname.endsWith("/season/-1")), false);
  assert.equal(calls.some(url => url.pathname.endsWith("/season/undefined")), false);
}

test("base metadata retains TMDB specials with Season 0 episode IDs", async () => {
  const { calls, fetchCached } = fixture();
  const result = await handleMetaRequest({ type: "series", id: "tmdb:123" }, {
    TMDB_KEY: "test-key", fetchCached
  });
  assertSpecials(result, calls);
});

test("configured metadata retains specials and uses the selected pt-PT locale", async () => {
  const { calls, fetchCached } = fixture();
  let result;
  await handleConfiguredMeta(
    { params: { token: "test", type: "series", id: "tmdb:123" }, query: {} },
    { json: value => { result = value; return value; } },
    { readConfig: async () => ({ tmdbKey: "test-key", language: "pt-PT" }),
      TMDB_KEY: "test-key", fetchCached }
  );
  assertSpecials(result, calls);
  assert.ok(calls.every(url => url.searchParams.get("language") === "pt-PT"));
});

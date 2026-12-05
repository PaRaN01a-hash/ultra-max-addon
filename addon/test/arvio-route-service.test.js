"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { registerArvioRoutes } = require("../services/arvio-route-service");

function setup(config) {
  const routes = {};
  registerArvioRoutes({ get(route, fn) { routes[route] = fn; } }, {
    readConfig: async token => token === "TOKEN123" ? config : null
  });
  const res = () => ({
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    json(value) { this.body = value; return this; }
  });
  return { routes, res };
}
const source = { provider: "addon", addonId: "com.ultramax", catalogId: "netflix_movies", type: "movie" };
const item = { id: "n", title: "Netflix", folders: [{ id: "nf", title: "Films", sources: [source] }] };

test("ARVIO route exports a collection pack and discoverable manifest", async () => {
  const { routes, res } = setup({ catalogs: ["netflix_movies"], collections: [item] });
  const info = res();
  await routes["/c/:token/arvio/info.json"]({ params: { token: "TOKEN123" }, query: {} }, info);
  assert.equal(info.statusCode, 200);
  assert.equal(info.body.packs.length, 1);
  assert.equal(info.body.manifestUrl, "https://ultramax.vip/c/TOKEN123/manifest.json");
  const exportResponse = res();
  await routes["/c/:token/arvio/collections.json"]({ params: { token: "TOKEN123" }, query: { part: "1" } }, exportResponse);
  assert.equal(exportResponse.statusCode, 200);
  assert.equal(exportResponse.headers["X-UltraMAX-ARVIO-Packs"], "1");
  assert.equal(exportResponse.body.collections[0].folders[0].sources[0].addonId, "com.ultramax");
});

test("ARVIO route honours a configured profile", async () => {
  const config = {
    catalogs: ["netflix_movies"], collections: [item],
    profiles: { family: { name: "Family", overrides: { collections: [item] } } }
  };
  const { routes, res } = setup(config);
  const response = res();
  await routes["/c/:token/arvio/info.json"]({ params: { token: "TOKEN123" }, query: { profile: "family" } }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.manifestUrl, "https://ultramax.vip/c/TOKEN123/p/family/manifest.json");
  const invalid = res();
  await routes["/c/:token/arvio/info.json"]({ params: { token: "TOKEN123" }, query: { profile: "missing" } }, invalid);
  assert.equal(invalid.statusCode, 404);
});

test("invalid parts and unknown tokens fail clearly", async () => {
  const { routes, res } = setup({ catalogs: ["netflix_movies"], collections: [item] });
  for (const part of ["0", "2", "-1", "NaN"]) {
    const result = res();
    await routes["/c/:token/arvio/collections.json"]({ params: { token: "TOKEN123" }, query: { part } }, result);
    assert.ok(result.statusCode === 400 || result.statusCode === 404);
  }
  const missing = res();
  await routes["/c/:token/arvio/info.json"]({ params: { token: "MISSING" }, query: {} }, missing);
  assert.equal(missing.statusCode, 404);
});

test("catalog-only accounts may install ARVIO without a collection pack", async () => {
  const { routes, res } = setup({ catalogs: ["netflix_movies"], collections: [] });
  const info = res();
  await routes["/c/:token/arvio/info.json"]({ params: { token: "TOKEN123" }, query: {} }, info);
  assert.equal(info.statusCode, 200);
  assert.deepEqual(info.body.packs, []);
  assert.equal(info.body.manifestUrl, "https://ultramax.vip/c/TOKEN123/manifest.json");
  const collections = res();
  await routes["/c/:token/arvio/collections.json"]({ params: { token: "TOKEN123" }, query: {} }, collections);
  assert.equal(collections.statusCode, 404);
});

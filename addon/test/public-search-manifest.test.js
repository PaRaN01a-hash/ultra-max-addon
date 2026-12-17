"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { registerCatalogRoutes } = require("../services/catalog-route-service");

test("public manifest declares each canonical search once and hides legacy alias", async () => {
  let middleware;
  registerCatalogRoutes({ use: fn => { middleware = fn; } }, {
    QUICK_PICK_CATALOGS: [], DYNAMIC_CATALOGS: [],
    staticIds: ["search_movie", "search_movies", "search_series", "normal"],
    CATALOG_DEFS: {},
    buildManifestCatalogs: ids => ids.map(id => ({ id, type: "movie", name: id, extra: [{ name: "skip" }] }))
  });
  let result;
  await middleware({ url: "/manifest.json" }, { json: value => { result = value; } }, () => assert.fail("unexpected next"));
  assert.deepEqual(result.catalogs.map(c => c.id), ["normal", "search_movies", "search_series"]);
  assert.ok(result.catalogs.slice(1).every(c => c.extra.some(e => e.name === "search" && e.isRequired)));
});

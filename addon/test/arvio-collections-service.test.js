"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { LIMITS, buildArvioCollectionPacks } = require("../services/arvio-collections-service");

function folder(id, sources) {
  return { id, title: id, hideTitle: true, coverImageUrl: "https://ultramax.vip/images/test.png", sources };
}
function addon(catalogId, addonId = "com.ultramax.nuvio.abc123") {
  return { provider: "addon", catalogId, type: "movie", addonId };
}

test("rebinds only UltraMAX catalog sources and keeps collection artwork", () => {
  const input = [{
    id: "streaming", title: "Streaming Services", folders: [{
      ...folder("netflix", [
        addon("netflix_movies"),
        addon("other_movies", "org.other.addon")
      ]),
      focusGifUrl: "https://ultramax.vip/images/netflix.gif",
      titleLogoUrl: "https://ultramax.vip/images/netflix-logo.png",
      heroBackdropUrl: "https://ultramax.vip/images/netflix-backdrop.png",
      catalogSources: [addon("netflix_movies")]
    }]
  }];
  const result = buildArvioCollectionPacks(input, { addonId: "com.ultramax.family" });
  assert.equal(result.packs.length, 1);
  const converted = result.packs[0].collections[0].folders[0];
  assert.equal(converted.sources.length, 2);
  assert.equal(converted.sources[0].addonId, "com.ultramax.family");
  assert.equal(converted.sources[1].addonId, "org.other.addon");
  assert.equal(converted.focusGifUrl, input[0].folders[0].focusGifUrl);
  assert.equal(converted.heroBackdropUrl, input[0].folders[0].heroBackdropUrl);
  assert.equal(converted.hideTitle, true);
});

test("supports TMDB, Trakt, MDBList and unconfigured legacy rows", () => {
  const result = buildArvioCollectionPacks([{
    id: "test", title: "Test", folders: [
      folder("native", [
        { provider: "tmdb", tmdbSourceType: "DISCOVER", filters: { withGenres: "28", voteCountGte: 10 } },
        { provider: "trakt", traktListId: "12345" },
        { provider: "mdblist", mdblistSlug: "public/movies" }
      ]),
      { id: "legacy", title: "Legacy", rows: ["new_documentary_movies"] }
    ]
  }], { addonId: "com.ultramax" });
  const f = result.packs[0].collections[0].folders;
  assert.equal(f.length, 2);
  assert.deepEqual(f[0].sources.map(s => s.provider), ["tmdb", "trakt", "mdblist"]);
  assert.equal(f[1].sources[0].type, "movie");
  assert.equal(f[1].sources[0].addonId, "com.ultramax");
});

test("rejects unsupported source or invalid person filters without breaking other folders", () => {
  const result = buildArvioCollectionPacks([{
    id: "mixed", title: "Mixed", folders: [
      folder("invalid", [{ provider: "tmdb", tmdbSourceType: "PERSON", tmdbId: 23, filters: { withGenres: "28" } }]),
      folder("good", [addon("netflix_movies")])
    ]
  }]);
  assert.equal(result.report.rejectedFolders, 1);
  assert.equal(result.report.outputFolders, 1);
  assert.ok(result.report.warnings.some(w => w.includes("rejects person/director")));
});

test("splits oversized packs without truncating collections or exceeding limits", () => {
  const rows = [{
    id: "big-row", title: "Big Row",
    folders: Array.from({ length: 1100 }, (_, i) => folder("folder-" + i, [addon("netflix_movies")]))
  }];
  const { packs, report } = buildArvioCollectionPacks(rows, { addonId: "com.ultramax" });
  assert.equal(report.outputFolders, 1100);
  assert.equal(report.rejectedFolders, 0);
  assert.ok(packs.length >= 3);
  for (const pack of packs) {
    assert.ok(pack.collections.length <= LIMITS.rows);
    assert.ok(pack.collections.reduce((n, row) => n + row.folders.length, 0) <= LIMITS.folders);
    assert.ok(JSON.stringify(pack).length <= LIMITS.characters);
  }
});

test("avoids ARVIO slug collisions from duplicate IDs", () => {
  const { packs } = buildArvioCollectionPacks([
    { id: "My Collections", title: "One", folders: [folder("One Two", [addon("netflix_movies")]), folder("one_two", [addon("netflix_movies")])] },
    { id: "my_collections", title: "Two", folders: [folder("x", [addon("netflix_movies")])] }
  ]);
  const ids = packs[0].collections.map(c => c.id.toLowerCase().replace(/[^a-z0-9]+/g, "_"));
  assert.equal(new Set(ids).size, ids.length);
  const folders = packs[0].collections[0].folders;
  assert.notEqual(folders[0].id, folders[1].id);
});

test("converts complete UltraMAX master collections without data loss", () => {
  const master = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/ultramax-collections.json"), "utf8"));
  const first = buildArvioCollectionPacks(master, { addonId: "com.ultramax" });
  const second = buildArvioCollectionPacks(master, { addonId: "com.ultramax" });
  assert.equal(master.length, 17);
  assert.equal(first.report.inputFolders, 785);
  assert.equal(first.report.outputFolders, 785);
  assert.equal(first.report.rejectedFolders, 0);
  assert.equal(first.packs.length, 2);
  assert.equal(JSON.stringify(first.packs), JSON.stringify(second.packs));
});

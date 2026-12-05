"use strict";

// ARVIO-only export adapter. Pure transformation: never writes user configurations.
// Source shape and hard limits verified against ARVIO's Android and web importers.
const { CATALOG_DEFS, resolveCatalogId } = require("../catalogs/catalog-defs");
const { isUltraMaxCollectionSourceId } = require("./collection-normalize-service");

const LIMITS = Object.freeze({
  rows: 100,
  folders: 500,
  characters: 1950000 // ARVIO's limit is 2,000,000; leave room for transport.
});
const TMDB_KINDS = new Set([
  "COLLECTION", "LIST", "DISCOVER", "COMPANY", "NETWORK", "PERSON", "DIRECTOR"
]);
const TMDB_FILTERS = new Set([
  "withGenres", "withoutGenres", "voteAverageGte", "voteAverageLte",
  "voteCountGte", "withOriginalLanguage", "withOriginCountry", "withKeywords",
  "withoutKeywords", "withCompanies", "withoutCompanies", "watchRegion",
  "withWatchProviders", "withoutWatchProviders", "releaseDateGte",
  "releaseDateLte", "year", "withNetworks"
]);
const text = value => (typeof value === "string" || typeof value === "number")
  ? String(value).trim() : "";
const array = value => Array.isArray(value) ? value : [];
const slug = value => text(value).toLowerCase().replace(/[^a-z0-9]+/g, "_")
  .replace(/^_+|_+$/g, "") || "x";
const hasValue = value => value !== null && value !== undefined && String(value).trim() !== "";

function addWarning(report, message) {
  report.warningCount++;
  if (report.warnings.length < 60) report.warnings.push(message);
}

function normalizeSource(source, addonId, report, location) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const provider = (text(source.provider) || "addon").toLowerCase();

  if (provider === "addon") {
    const originalCatalogId = text(source.catalogId);
    if (!originalCatalogId) return null;
    const originalAddonId = text(source.addonId);
    const own = !originalAddonId || isUltraMaxCollectionSourceId(originalAddonId);
    const catalogId = own ? resolveCatalogId(originalCatalogId) : originalCatalogId;
    const def = own ? CATALOG_DEFS[catalogId] : null;
    const type = text(def?.type || source.type).toLowerCase();
    if (!["movie", "series", "tv"].includes(type)) {
      addWarning(report, location + ": unknown catalog type for " + catalogId);
      return null;
    }
    return {
      provider: "addon",
      type,
      catalogId,
      ...(own && addonId ? { addonId } : originalAddonId ? { addonId: originalAddonId } : {}),
      ...(text(source.genre) ? { genre: text(source.genre) } : {})
    };
  }

  if (provider === "trakt") {
    const list = text(source.traktListId);
    return list && list !== "0" ? { provider: "trakt", traktListId: list } : null;
  }

  if (provider === "mdblist") {
    const list = text(source.slug || source.mdblistSlug);
    return list ? { provider: "mdblist", slug: list } : null;
  }

  if (provider !== "tmdb") {
    addWarning(report, location + ": unsupported source provider " + provider);
    return null;
  }

  const kind = text(source.tmdbSourceType).toUpperCase();
  if (!TMDB_KINDS.has(kind)) {
    addWarning(report, location + ": unsupported TMDB source " + (kind || "(missing)"));
    return null;
  }
  const id = Number(source.tmdbId);
  const needsId = kind !== "DISCOVER";
  if ((needsId && (!Number.isSafeInteger(id) || id <= 0)) ||
      (hasValue(source.tmdbId) && (!Number.isSafeInteger(id) || id <= 0))) {
    addWarning(report, location + ": invalid TMDB ID for " + kind);
    return null;
  }

  const originalFilters = source.filters && typeof source.filters === "object" &&
    !Array.isArray(source.filters) ? source.filters : {};
  const filters = {};
  for (const [key, value] of Object.entries(originalFilters)) {
    if (!hasValue(value) || typeof value === "object" || typeof value === "boolean") continue;
    if (TMDB_FILTERS.has(key)) filters[key] = value;
    else addWarning(report, location + ": unsupported TMDB filter " + key);
  }
  if (["PERSON", "DIRECTOR"].includes(kind) && Object.keys(filters).length) {
    addWarning(report, location + ": ARVIO rejects person/director source filters");
    return null;
  }

  return {
    provider: "tmdb",
    tmdbSourceType: kind,
    ...(needsId ? { tmdbId: id } : {}),
    mediaType: text(source.mediaType) || "MOVIE",
    ...(text(source.sortBy) ? { sortBy: text(source.sortBy) } : {}),
    ...(Object.keys(filters).length ? { filters } : {})
  };
}

function normalizeFolder(folder, rowTitle, index, options, report) {
  if (!folder || typeof folder !== "object" || Array.isArray(folder)) return null;
  const title = text(folder.title) || "Folder " + (index + 1);
  const location = rowTitle + " / " + title;
  const rawSources = [
    ...array(folder.sources),
    ...array(folder.nativeSources),
    ...array(folder.catalogSources)
  ];

  // Rows are an older UltraMAX-only format. Resolve them when explicit
  // catalog sources are absent, rather than silently losing the folder.
  if (!array(folder.catalogSources).length && !array(folder.sources).length) {
    for (const rowId of array(folder.rows)) {
      const catalogId = resolveCatalogId(text(rowId));
      const type = CATALOG_DEFS[catalogId]?.type;
      if (["movie", "series", "tv"].includes(type)) {
        rawSources.push({ provider: "addon", catalogId, type });
      } else {
        addWarning(report, location + ": cannot resolve legacy row " + text(rowId));
      }
    }
  }

  // Historical Kaptain sources are not reintroduced into MY UltraMAX presets.
  // They can be explicitly opted in for an older user-supplied export.
  if (options.includeLegacyKaptainSources === true) {
    rawSources.push(...array(folder.kaptainSources));
  }

  const seen = new Set();
  const sources = [];
  for (const raw of rawSources) {
    const source = normalizeSource(raw, options.addonId, report, location);
    if (!source) {
      report.rejectedSources++;
      continue;
    }
    const key = JSON.stringify(source);
    if (!seen.has(key)) {
      seen.add(key);
      sources.push(source);
    }
  }
  if (!sources.length) {
    report.rejectedFolders++;
    addWarning(report, location + ": no ARVIO-compatible sources");
    return null;
  }
  return {
    id: text(folder.id) || "folder-" + (index + 1),
    title,
    hideTitle: folder.hideTitle === true,
    tileShape: ["POSTER", "PORTRAIT"].includes(text(folder.tileShape).toUpperCase())
      ? "POSTER" : "LANDSCAPE",
    ...(text(folder.description) ? { description: text(folder.description) } : {}),
    ...(text(folder.coverImageUrl) ? { coverImageUrl: text(folder.coverImageUrl) } : {}),
    ...(text(folder.titleLogoUrl) ? { titleLogoUrl: text(folder.titleLogoUrl) } : {}),
    ...(text(folder.heroBackdropUrl) ? { heroBackdropUrl: text(folder.heroBackdropUrl) } : {}),
    ...(text(folder.heroVideoUrl) ? { heroVideoUrl: text(folder.heroVideoUrl) } : {}),
    ...(text(folder.focusGifUrl) ? {
      focusGifUrl: text(folder.focusGifUrl),
      focusGifEnabled: folder.focusGifEnabled !== false
    } : {}),
    sources
  };
}

function uniqueIds(entries) {
  const seen = new Set();
  return entries.map(entry => {
    const original = entry.id;
    let candidate = original;
    let counter = 2;
    while (seen.has(slug(candidate))) candidate = original + "-" + (counter++);
    seen.add(slug(candidate));
    return { ...entry, id: candidate };
  });
}

function toDocument(collections, name) {
  return { name, collections };
}
function sizeOf(collections, name) {
  return JSON.stringify(toDocument(collections, name)).length;
}

function fragmentOversizedRow(row, report) {
  const fragments = [];
  let next = { ...row, folders: [] };
  for (const folder of row.folders) {
    const candidate = { ...next, folders: [...next.folders, folder] };
    if (candidate.folders.length > LIMITS.folders ||
        sizeOf([candidate], "Ultra MAX for ARVIO") > LIMITS.characters) {
      if (!next.folders.length) {
        report.rejectedFolders++;
        addWarning(report, row.title + " / " + folder.title + ": folder exceeds ARVIO import size limit");
        continue;
      }
      fragments.push(next);
      next = { ...row, folders: [folder] };
      if (sizeOf([next], "Ultra MAX for ARVIO") > LIMITS.characters) {
        report.rejectedFolders++;
        addWarning(report, row.title + " / " + folder.title + ": folder exceeds ARVIO import size limit");
        next = { ...row, folders: [] };
      }
    } else {
      next = candidate;
    }
  }
  if (next.folders.length) fragments.push(next);
  if (fragments.length > 1) return fragments.map((part, i) => ({
    ...part, id: row.id + "-part-" + (i + 1),
    title: row.title + " (Part " + (i + 1) + ")"
  }));
  return fragments;
}

function buildArvioCollectionPacks(input, options = {}) {
  const originals = Array.isArray(input) ? input :
    (input && Array.isArray(input.collections) ? input.collections : []);
  const report = {
    inputRows: originals.length,
    inputFolders: originals.reduce((n, c) => n + array(c?.folders).length, 0),
    outputRows: 0,
    outputFolders: 0,
    rejectedFolders: 0,
    rejectedSources: 0,
    warningCount: 0,
    warnings: []
  };

  const rows = uniqueIds(originals.map((row, i) => ({
    id: text(row?.id) || "collection-" + (i + 1),
    title: text(row?.title) || "Collection " + (i + 1),
    folders: uniqueIds(array(row?.folders).map((folder, fi) =>
      normalizeFolder(folder, text(row?.title) || "Collection", fi, options, report)
    ).filter(Boolean))
  })).filter(row => row.folders.length));

  const fragments = rows.flatMap(row => fragmentOversizedRow(row, report));
  const groups = [];
  let current = [];
  let currentFolders = 0;
  for (const row of fragments) {
    const wouldExceed = current.length && (
      current.length + 1 > LIMITS.rows ||
      currentFolders + row.folders.length > LIMITS.folders ||
      sizeOf([...current, row], "Ultra MAX for ARVIO") > LIMITS.characters
    );
    if (wouldExceed) {
      groups.push(current);
      current = [];
      currentFolders = 0;
    }
    current.push(row);
    currentFolders += row.folders.length;
  }
  if (current.length) groups.push(current);
  const packs = groups.map((collections, i) => toDocument(
    collections,
    "Ultra MAX for ARVIO" + (groups.length > 1 ? " - Part " + (i + 1) + " of " + groups.length : "")
  ));
  for (const pack of packs) {
    if (pack.collections.length > LIMITS.rows ||
        pack.collections.reduce((n, c) => n + c.folders.length, 0) > LIMITS.folders ||
        JSON.stringify(pack).length > LIMITS.characters) {
      throw new Error("ARVIO pack exceeded a verified importer limit");
    }
  }
  report.outputRows = packs.reduce((n, p) => n + p.collections.length, 0);
  report.outputFolders = packs.reduce((n, p) =>
    n + p.collections.reduce((m, row) => m + row.folders.length, 0), 0);
  return { packs, report };
}

module.exports = { LIMITS, buildArvioCollectionPacks };

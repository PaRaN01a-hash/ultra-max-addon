"use strict";

const { resolveConfigForProfile } = require("../utils/profiles");
const { createEffectiveDiscoveryConfig } = require("./provider-capability-service");
const { normalizeCollectionCatalogs } = require("./collection-normalize-service");
const { buildArvioCollectionPacks } = require("./arvio-collections-service");

function registerArvioRoutes(app, deps) {
  const { readConfig } = deps;
  if (typeof readConfig !== "function") throw new Error("ARVIO routes require readConfig");

  async function exportForRequest(req, res) {
    const token = String(req.params.token || "");
    const selectedProfile = String(req.query.profile || "");
    const base = await readConfig(token, selectedProfile || undefined);
    if (!base) {
      res.status(404).json({ error: "Ultra MAX configuration not found" });
      return null;
    }
    if (selectedProfile && !base.profiles?.[selectedProfile]) {
      res.status(404).json({ error: "Ultra MAX profile not found" });
      return null;
    }
    const config = createEffectiveDiscoveryConfig(resolveConfigForProfile(base, selectedProfile || undefined));
    // ARVIO installs the normal /c/ manifest, not Nuvio's token-scoped /n/ manifest.
    const addonId = "com.ultramax" + (selectedProfile ? "." + selectedProfile.toLowerCase() : "");
    const normalized = normalizeCollectionCatalogs(config.collections, { installedAddonId: addonId });
    const result = buildArvioCollectionPacks(normalized, { addonId });
    // A catalog-only UltraMAX setup must still be installable in ARVIO.
    // The optional collections endpoint itself returns 404 when no packs exist.
    const baseUrl = "https://ultramax.vip/c/" + encodeURIComponent(token);
    const profilePath = selectedProfile ? "/p/" + encodeURIComponent(selectedProfile) : "";
    const manifestUrl = baseUrl + profilePath + "/manifest.json";
    const exportUrl = baseUrl + profilePath + "/arvio/collections.json";
    return {
      manifestUrl,
      result,
      packs: result.packs.map((pack, index) => ({
        part: index + 1,
        name: pack.name,
        rows: pack.collections.length,
        folders: pack.collections.reduce((n, row) => n + row.folders.length, 0),
        url: exportUrl + "?part=" + (index + 1)
      }))
    };
  }

  app.get("/c/:token/arvio/collections.json", async (req, res) => {
    try {
      const data = await exportForRequest(req, res);
      if (!data) return;
      const rawPart = req.query.part === undefined ? "1" : String(req.query.part);
      if (!/^[1-9]\d*$/.test(rawPart)) {
        return res.status(400).json({ error: "Invalid ARVIO collection part" });
      }
      const part = Number(rawPart);
      if (!Number.isSafeInteger(part) || part > data.result.packs.length) {
        return res.status(404).json({ error: "ARVIO collection part not found" });
      }
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-UltraMAX-ARVIO-Packs", String(data.result.packs.length));
      return res.json(data.result.packs[part - 1]);
    } catch (error) {
      console.error("[ARVIO export]", error?.message || error);
      return res.status(500).json({ error: "ARVIO export failed" });
    }
  });

  app.get("/c/:token/arvio/info.json", async (req, res) => {
    try {
      const data = await exportForRequest(req, res);
      if (!data) return;
      res.setHeader("Cache-Control", "no-store");
      return res.json({
        name: "Ultra MAX for ARVIO",
        manifestUrl: data.manifestUrl,
        packs: data.packs,
        report: data.result.report
      });
    } catch (error) {
      console.error("[ARVIO export info]", error?.message || error);
      return res.status(500).json({ error: "ARVIO export failed" });
    }
  });
}

module.exports = { registerArvioRoutes };

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { applyStreamFormat } = require("../services/stream-formatter");

function upstreamStream() {
  return {
    name: "AIOStreams 4K",
    title: "Original release information",
    description: "📄 Sample.Movie.2026.2160p.BluRay.x265.mkv\n🎛️ HEVC\n💾 17.4 GB",
    url: "https://example.invalid/stream",
    behaviorHints: {
      filename: "Sample.Movie.2026.2160p.BluRay.x265.mkv",
      videoSize: 18_683_283_046,
      bingeGroup: "test-binge-group"
    }
  };
}

test("custom stream formatting synchronises modern description with legacy title", () => {
  const input = upstreamStream();
  const output = applyStreamFormat(input, {
    mode: "custom", fields: ["source", "codec"]
  }, "Ultra MAX");
  assert.equal(output.name, "⚡ Ultra MAX 4K");
  assert.equal(output.title, "🎞️ BluRay\n🎛️ HEVC");
  assert.equal(output.description, output.title);
  assert.deepEqual(output.behaviorHints, input.behaviorHints);
  assert.equal(output.url, input.url);
  assert.equal(input.description.startsWith("📄 Sample.Movie."), true);
});

test("preset formatting uses the same details in title and description", () => {
  const output = applyStreamFormat(upstreamStream(), {
    mode: "preset", preset: "minimal"
  }, "Ultra MAX");
  assert.equal(output.title, "📺 4K");
  assert.equal(output.description, output.title);
});

test("custom templates synchronise description when they set the detail text", () => {
  const output = applyStreamFormat(upstreamStream(), {
    mode: "template", nameTemplate: "⚡ {resolution}",
    titleTemplate: "Source: {source}"
  }, "Ultra MAX");
  assert.equal(output.name, "⚡ 4K");
  assert.equal(output.title, "Source: BluRay");
  assert.equal(output.description, "Source: BluRay");
});

test("name-only templates preserve the upstream detail text", () => {
  const input = upstreamStream();
  const output = applyStreamFormat(input, {
    mode: "template", nameTemplate: "⚡ {resolution}", titleTemplate: ""
  }, "Ultra MAX");
  assert.equal(output.name, "⚡ 4K");
  assert.equal(output.description, input.description);
  assert.equal(output.title, input.title);
});

test("AIOStreams-style templates can display subtitle languages, audio languages, size and duration", () => {
  const input = upstreamStream();
  input.size = 52 * 1024 * 1024 * 1024;
  input.duration = 6480;
  input.quality = "BluRay REMUX";
  input.languages = ["English", "Spanish"];
  input.subtitles = ["English", "Spanish"];

  const output = applyStreamFormat(input, {
    mode: "template",
    nameTemplate: "{resolution} • {sizeBytes::bytes}",
    titleTemplate: "{quality} 💬 {subtitles::exists[\"{subtitles}\"||\"\"]} 🔊 {languages::exists[\"{languages}\"||\"\"]} {durationSeconds::time}"
  }, "Ultra MAX");

  assert.equal(output.name, "4K • 52 GB");
  assert.equal(output.title, "BluRay REMUX 💬 English · Spanish 🔊 English · Spanish 1h 48m");
  assert.equal(output.description, output.title);
});

test("without a selected format original metadata is untouched", () => {
  const input = upstreamStream();
  const output = applyStreamFormat(input, null, "Ultra MAX");
  assert.strictEqual(output, input);
});

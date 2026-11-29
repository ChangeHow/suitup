"use strict";
/**
 * Offline fetch double, loaded into the suitup CLI via
 * NODE_OPTIONS="--require <this file>" (set by the PTY driver).
 *
 * Serves every globalThis.fetch call from deterministic fixture files under
 * $SUITUP_FETCH_FIXTURES (rules in index.json). URLs with no matching rule
 * get a deterministic 503, so accidental network attempts fail loudly and
 * are logged to $SUITUP_FETCH_LOG instead of reaching the internet.
 */
const fs = require("node:fs");
const path = require("node:path");

const fixtures = process.env.SUITUP_FETCH_FIXTURES;
const logPath = process.env.SUITUP_FETCH_LOG;

function log(entry) {
  if (!logPath) return;
  try { fs.appendFileSync(logPath, JSON.stringify(entry) + "\n"); } catch {}
}

if (typeof globalThis.fetch !== "function" || !fixtures) {
  log({ note: "fetch stub inactive", hasFetch: typeof globalThis.fetch });
  return;
}

const realFetch = globalThis.fetch;
let rules = [];
try {
  rules = JSON.parse(fs.readFileSync(path.join(fixtures, "index.json"), "utf8")).rules || [];
} catch (error) {
  log({ note: "no fixture index", error: String(error) });
}

globalThis.fetch = async function stubbedFetch(input, init) {
  const url = typeof input === "string" ? input : input && input.url;
  const method = (init && init.method) || "GET";
  if (url.startsWith("data:")) {
    // Ink/yoga loads its WASM via a data: URL; pass it through untouched
    log({ url: url.slice(0, 48) + "...(data url, delegated)", method, stub: "passthrough" });
    return realFetch(input, init);
  }
  log({ url, method, stub: true });
  for (const rule of rules) {
    const hit = rule.exact ? url === rule.match : url.startsWith(rule.match);
    if (!hit) continue;
    if (rule.delay_ms) {
      log({ url, delayed_ms: rule.delay_ms });
      await new Promise((resolve) => setTimeout(resolve, rule.delay_ms));
    }
    if (rule.file) {
      const body = fs.readFileSync(path.join(fixtures, rule.file));
      return new Response(body, { status: rule.status || 200 });
    }
    return new Response(rule.body || "offline-stub: blocked", {
      status: rule.status || 503,
    });
  }
  return new Response("offline-stub: no fixture rule for " + url, { status: 503 });
};

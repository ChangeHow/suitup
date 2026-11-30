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
const childProcess = require("node:child_process");
const { syncBuiltinESMExports } = require("node:module");
const tty = require("node:tty");

// Absolute system paths bypass PATH doubles. Never launch real authorization or
// preferences commands from the acceptance PTY, even if a scenario regresses.
for (const method of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const original = childProcess[method];
  childProcess[method] = function (command, ...args) {
    const name = path.basename(command);
    if (name === "sudo" && method === "spawnSync") {
      if (JSON.stringify(args[0]) !== JSON.stringify(["-v"])) {
        throw new Error("Unexpected sudo invocation in acceptance fixture");
      }
      const stdio = args[1]?.stdio;
      if (!Array.isArray(stdio) || stdio.length !== 3 || !stdio.every((fd) => typeof fd === "number" && tty.isatty(fd))) {
        throw new Error("Authorization fixture expected a foreground PTY");
      }
      fs.appendFileSync(process.env.SUITUP_DOUBLES_LOG, "sudo-double -v\n");
      fs.writeSync(stdio[1], "sudo-fixture: simulated authorization; press Return\n");
      const input = Buffer.alloc(1);
      if (fs.readSync(stdio[0], input, 0, 1, null) !== 1 || input[0] !== 10) {
        throw new Error("Authorization fixture cancelled");
      }
      return { pid: 0, output: [null, null, null], stdout: null, stderr: null, status: 0, signal: null };
    }
    if (["sudo", "defaults", "osascript"].includes(name)) {
      throw new Error(`Forbidden real ${name} invocation in acceptance fixture`);
    }
    return original.call(this, command, ...args);
  };
}
syncBuiltinESMExports();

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

import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, expect, test, vi } from "vitest";
import { runSetupFlow } from "../src/setup-flow.js";
import { loadCatalog } from "../src/setup/catalog.js";
import { createPlan } from "../src/setup/plan.js";
import { macOSPreferenceGuide } from "../src/setup/macos-preferences.js";
import { createSetupRuntime } from "../src/setup/runtime.js";
import { backupRoot, readState, writeState } from "../src/setup/state.js";
import {
  resolveInitialSelection,
  selectionTree,
} from "../src/setup/stages/options/selection.js";
import { runProcess } from "../src/steps/software/process.js";
import { createSandbox, visibleScreen } from "./helpers.js";

vi.mock("../src/steps/software/process.js", () => ({
  runProcess: vi.fn(),
  downloadFile: vi.fn(() => { throw new Error("Unexpected download in system settings test"); }),
}));

const DOCK = "com.apple.dock";
const DEFAULTS = "/usr/bin/defaults";
const PLUTIL = "/usr/bin/plutil";
const PKILL = "/usr/bin/pkill";
const PGREP = "/usr/bin/pgrep";
const INPUT_IDS = ["cursor-size", "trackpad-tap-to-click", "trackpad-three-finger-drag"];
const TRACKPADS = ["com.apple.AppleMultitouchTrackpad", "com.apple.driver.AppleBluetoothMultitouch.trackpad"];
const POINTER = ["com.apple.universalaccess", "mouseDriverCursorSize"];
let sandbox;

/** Join only the details-panel column so wrapped copy can be asserted. */
function panelText(value) {
  return String(value).split("\n").map((line) => {
    const start = line.indexOf("│");
    const end = line.lastIndexOf("│");
    return start >= 0 && end > start ? line.slice(start + 1, end) : "";
  }).join(" ").replace(/\s+/g, " ").trim();
}

afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
  vi.resetAllMocks();
});

function fixture(initial = {}, platform = "darwin") {
  sandbox = createSandbox();
  const home = sandbox.path;
  const context = {
    home,
    platform,
    arch: "arm64",
    env: {
      HOME: home,
      TMPDIR: home,
      XDG_STATE_HOME: join(home, "state"),
      XDG_CONFIG_HOME: join(home, "config"),
      XDG_CACHE_HOME: join(home, "cache"),
      XDG_DATA_HOME: join(home, "data"),
      SUITUP_APPLICATIONS_DIR: join(home, "Applications"),
      PATH: "",
    },
  };
  const { engine, ui, managedZshFiles } = createSetupRuntime({ context });
  const catalog = loadCatalog(context);
  const state = new Map(Object.entries(initial));
  const failures = new Map();
  const calls = [];
  const result = (stdout = "") => ({ stdout, stderr: "", code: 0 });
  runProcess.mockImplementation(async (command, args, { env }) => {
    expect(env.HOME).toBe(context.home);
    expect(env.SUITUP_APPLICATIONS_DIR).toBe(context.env.SUITUP_APPLICATIONS_DIR);
    calls.push([command, ...args]);
    if (command === DEFAULTS) {
      const isCurrentHost = args[0] === "-currentHost";
      const [action, ...domainAndKey] = isCurrentHost ? args.slice(1) : args;
      const scope = isCurrentHost ? ["-currentHost", ...domainAndKey] : domainAndKey;
      if (action === "export") {
        expect(args).toEqual(["export", DOCK, "-"]);
        const dock = [...state].filter(([id]) => id.startsWith(`${DOCK} `));
        return result(`<plist version="1.0"><dict>${dock.map(([id, [, , xml]]) =>
          `<key>${id.slice(DOCK.length + 1)}</key>${xml}`).join("")}</dict></plist>`);
      }
      if (["read", "read-type"].includes(action)) {
        const id = scope.join(" ");
        if (failures.has(action)) throw failures.get(action);
        const item = state.get(id);
        if (!item) {
          const key = scope.at(-1);
          const domain = scope.at(-2);
          const stderr = `defaults[1:2]\nThe domain/default pair of (${domain}, ${key}) does not exist\n`;
          throw Object.assign(new Error("Missing fixture key"), { exitCode: 1, stderr });
        }
        return result(action === "read-type" ? `Type is ${item[0]}\n` : item[1]);
      }
      if (action === "write") {
        const optionIndex = scope.findIndex((arg) => ["-array", "-bool", "-int", "-float"].includes(arg));
        expect(optionIndex).toBeGreaterThan(0);
        const id = scope.slice(0, optionIndex).join(" ");
        if (failures.has(id)) throw failures.get(id);
        const [type, value] = scope.slice(optionIndex);
        const values = {
          "-array": ["array", "(\n)\n", "<array/>"],
          "-bool": ["boolean", value === "true" ? "1" : "0", `<${value}/>`],
          "-float": ["float", value, `<real>${value}</real>`],
          "-int": ["integer", value, `<integer>${value}</integer>`],
        };
        state.set(id, values[type]);
        return result();
      }
    }
    if (command === PLUTIL) {
      const path = args.at(-1);
      expect(args.slice(0, -1)).toEqual(["-lint", "-s", "--"]);
      expect(path.startsWith(`${home}/`)).toBe(true);
      await readFile(path);
      if (failures.has(command)) throw failures.get(command);
      return result();
    }
    if (command === PKILL || command === PGREP) {
      const flag = command === PKILL ? "-TERM" : "-q";
      expect(args).toEqual([flag, "-U", String(process.getuid()), "-x", "Dock"]);
      if (failures.has(command)) throw failures.get(command);
      return result();
    }
    throw new Error(`Unexpected fixture command ${command}`);
  });
  return {
    catalog, context, state, failures, calls, engine, ui, managedZshFiles,
    plan: (ids) => createPlan(catalog, ids, { inspect: engine.inspect }),
    writes: () => calls.filter(([cmd, ...args]) => cmd === DEFAULTS && args.includes("write")),
    sideEffects: () => calls.filter(([cmd, ...args]) =>
      cmd === PKILL || cmd === PGREP || (cmd === DEFAULTS && (args.includes("export") || args.includes("write")))),
  };
}

const dockBefore = {
  [`${DOCK} persistent-apps`]: ["array", "(\n    fake-private-pin\n)\n", "<array><string>fake-private-pin</string></array>"],
  [`${DOCK} persistent-others`]: ["array", "(\n    fake-private-folder\n)\n", "<array><string>fake-private-folder</string></array>"],
  [`${DOCK} autohide`]: ["boolean", "0", "<false/>"],
  [`${DOCK} show-recents`]: ["boolean", "1", "<true/>"],
  [`${DOCK} orientation`]: ["string", "left", "<string>left</string>"],
};

test("System settings are opt-in and a non-macOS plan cannot run them", async () => {
  const { catalog, plan, calls } = fixture({}, "linux");
  const mac = loadCatalog({ platform: "darwin" });
  const initial = resolveInitialSelection({ catalog: mac });
  for (const id of ["dock-config", ...INPUT_IDS]) {
    expect(initial.selectedIds).not.toContain(id);
    expect(mac.entries.find((entry) => entry.id === id)).toMatchObject({
      available: true, group: "system", kind: "config", dependsOn: [],
    });
  }
  const tree = selectionTree(mac);
  const dock = tree.entries.find(({ entry }) => entry.id === "dock-config");
  expect(dock.entry.description).toContain("suggested and recent apps");
  expect(mac.groups).toContainEqual(expect.objectContaining({ id: "system", label: "System" }));
  const unsupported = await plan(["dock-config", ...INPUT_IDS]);
  expect(unsupported.canApply).toBe(false);
  expect(unsupported.rows.every(({ decision }) => decision.reason === "unsupported-platform")).toBe(true);
  expect(calls).toEqual([]);
});

test.each([[80, true], [100, false]])(
  "Dock Review at %i columns uses the selected plan and only writes after Apply (dry: %s)",
  async (columns, dryRun) => {
    const f = fixture(dockBefore);
    await writeState(["dock-config"], f.context);
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.setRawMode = () => {};
    const stdout = new PassThrough();
    Object.assign(stdout, { isTTY: true, columns, rows: 26 });
    let output = "";
    stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    const frame = () => visibleScreen(output, columns, 26).join("\n");
    const pending = runSetupFlow({ ...f, stdin, stdout, dryRun });
    try {
      await vi.waitFor(() => expect(frame()).toContain("space toggle"));
      stdin.write("\r");
      await vi.waitFor(() => expect(frame()).toContain(dryRun ? "enter confirm" : "enter apply"));
      expect(frame()).toContain("Dock configuration");
      expect(panelText(frame())).toContain("Action: Configure");
      expect(panelText(frame())).toContain("Clear Dock pins, turn on auto-hide, and hide suggested and recent apps.");
      expect(panelText(frame())).toContain("No pinned apps, folders, or documents.");
      expect(panelText(frame())).toContain("Clear pins · enable auto-hide");
      expect(panelText(frame())).toContain("Other Dock settings, apps, and files stay as they are.");
      if (columns === 80) {
        stdin.write("\u001b[C");
        await vi.waitFor(() => expect(panelText(frame())).toContain("back up your Dock preferences"));
      } else expect(panelText(frame())).toContain("back up your Dock preferences");
      expect(output).not.toContain("fake-private");
      expect(f.sideEffects()).toEqual([]);
      stdin.write("\r");
      const result = await pending;
      expect(result.status).toBe(dryRun ? "previewed" : "applied");
      expect(result.plan.selectedIds).toEqual(["dock-config"]);
      expect(await readState(f.context)).toEqual({ selectedIds: ["dock-config"] });
      if (dryRun) {
        expect(f.sideEffects()).toEqual([]);
        await expect(readdir(backupRoot(f.context))).rejects.toMatchObject({ code: "ENOENT" });
        return;
      }
      expect(f.writes()).toEqual([
        [DEFAULTS, "write", DOCK, "persistent-apps", "-array"],
        [DEFAULTS, "write", DOCK, "persistent-others", "-array"],
        [DEFAULTS, "write", DOCK, "autohide", "-bool", "true"],
        [DEFAULTS, "write", DOCK, "show-recents", "-bool", "false"],
      ]);
      expect(f.calls.indexOf(f.writes()[0])).toBeGreaterThan(f.calls.findIndex(([cmd]) => cmd === PLUTIL));
      expect(f.calls.filter(([cmd]) => cmd === PKILL)).toHaveLength(1);
      expect(f.state.get(`${DOCK} orientation`)).toEqual(dockBefore[`${DOCK} orientation`]);
      const [directory] = await readdir(backupRoot(f.context));
      const backup = join(backupRoot(f.context), directory, `${DOCK}.plist`);
      expect((await lstat(backup)).mode & 0o777).toBe(0o600);
      expect((await lstat(join(backupRoot(f.context), directory))).mode & 0o777).toBe(0o700);
      expect(await readFile(backup, "utf8")).toContain("<string>fake-private-pin</string>");
      f.calls.length = 0;
      const reused = await f.plan(["dock-config"]);
      expect(reused.rows[0].decision.action).toBe("reuse");
      expect((await f.engine.run(reused)).rows[0].reused).toBe(true);
      expect(f.sideEffects()).toEqual([]);
    } finally {
      stdin.write("\u0003");
      await pending.catch(() => {});
    }
  },
  15_000
);

test("Dock backup failure prevents writes; a partial failure retains recovery across retry", async () => {
  const f = fixture(dockBefore);
  const plan = await f.plan(["dock-config"]);
  f.failures.set(PLUTIL, new Error("Fixture backup validation failed"));
  let row = (await f.engine.run(plan)).rows[0];
  expect(row).toMatchObject({ status: "skipped", reason: "Manual setup required", error: expect.stringContaining("No Dock preferences were changed.") });
  expect(f.writes()).toEqual([]);
  expect(await readdir(backupRoot(f.context))).toEqual([]);

  f.failures.clear();
  f.failures.set(`${DOCK} persistent-others`, new Error("Fixture write failed"));
  row = (await f.engine.run(plan)).rows[0];
  const [first] = await readdir(backupRoot(f.context));
  const original = join(backupRoot(f.context), first, `${DOCK}.plist`);
  expect(row).toMatchObject({ status: "skipped", reason: "Manual setup required", backup: original, error: expect.stringContaining("Changes may be partial") });
  expect(f.calls.some(([cmd]) => cmd === PKILL)).toBe(false);

  f.failures.clear();
  expect((await f.engine.run(plan)).rows[0].status).toBe("succeeded");
  expect(await readFile(original, "utf8")).toContain("<string>fake-private-pin</string>");
  expect(await readdir(backupRoot(f.context))).toHaveLength(2);
});

test("Dock materializes clean-profile defaults and handles a non-running Dock", async () => {
  const f = fixture();
  const notRunning = Object.assign(new Error("No match"), { exitCode: 1, stderr: "" });
  f.failures.set(PKILL, notRunning);
  f.failures.set(PGREP, notRunning);
  const plan = await f.plan(["dock-config"]);
  expect((await f.engine.run(plan)).rows[0].status).toBe("succeeded");
  expect(f.writes().map(([, , , key]) => key)).toEqual(["persistent-apps", "persistent-others", "autohide", "show-recents"]);
  expect(f.calls.filter(([cmd]) => cmd === PGREP)).toHaveLength(1);
});

test("Dock distinguishes missing keys from read errors and unexpected existing types", async () => {
  const f = fixture({ [`${DOCK} autohide`]: ["integer", "1", "<integer>1</integer>"] });
  let plan = await f.plan(["dock-config"]);
  expect(plan.rows[0]).toMatchObject({ decision: { action: "skip", reason: expect.stringMatching(/autohide.*unexpected type/) } });
  f.failures.set("read-type", Object.assign(new Error("Unreadable"), { exitCode: 1, stderr: "Permission denied" }));
  plan = await f.plan(["dock-config", "cursor-size"]);
  for (const row of plan.rows) {
    expect(row.decision.action).toBe("skip");
    expect(row.details.flatMap(({ lines }) => lines).join(" ")).toContain("System Settings");
  }
  expect(plan.rows[0].decision.reason).toContain("Could not read preference");
  await f.engine.run(plan);
  expect(f.sideEffects()).toEqual([]);
});

test("input settings use only the reviewed typed and current-user preferences, then reuse them", async () => {
  const f = fixture({ [POINTER.join(" ")]: ["float", "1", "<real>1</real>"] });
  const plan = await f.plan(INPUT_IDS);
  expect(plan.rows.map(({ preview }) => preview)).toEqual(["Pointer size: 2.85×", "Tap to click: on", "Three-finger drag: on"]);
  expect(f.sideEffects()).toEqual([]);
  expect((await f.engine.run(plan)).rows.every(({ status }) => status === "succeeded")).toBe(true);
  expect(f.writes()).toEqual(expect.arrayContaining([
    [DEFAULTS, "write", ...POINTER, "-float", "2.85"],
    ...TRACKPADS.map((domain) => [DEFAULTS, "write", domain, "Clicking", "-int", "1"]),
    [DEFAULTS, "-currentHost", "write", "NSGlobalDomain", "com.apple.mouse.tapBehavior", "-int", "1"],
    ...TRACKPADS.map((domain) => [DEFAULTS, "write", domain, "TrackpadThreeFingerDrag", "-bool", "true"]),
    [DEFAULTS, "-currentHost", "write", "NSGlobalDomain", "com.apple.trackpad.threeFingerDragGesture", "-bool", "true"],
  ]));
  expect(f.sideEffects()).toHaveLength(7);
  f.calls.length = 0;
  f.state.set(POINTER.join(" "), ["float", "2.850860595703125", "<real>2.850860595703125</real>"]);
  const reused = await f.plan(INPUT_IDS);
  expect(reused.rows.every(({ decision }) => decision.action === "reuse")).toBe(true);
  expect(f.sideEffects()).toEqual([]);
});

test("tap to click preserves native boolean and integer representations", async () => {
  const f = fixture({
    [`${TRACKPADS[0]} Clicking`]: ["boolean", "1", "<true/>"],
    [`${TRACKPADS[1]} Clicking`]: ["boolean", "0", "<false/>"],
    "-currentHost NSGlobalDomain com.apple.mouse.tapBehavior": ["integer", "0", "<integer>0</integer>"],
  });
  const plan = await f.plan(["trackpad-tap-to-click"]);
  expect((await f.engine.run(plan)).rows[0].status).toBe("succeeded");
  expect(f.writes()).toEqual([
    [DEFAULTS, "write", TRACKPADS[1], "Clicking", "-bool", "true"],
    [DEFAULTS, "-currentHost", "write", "NSGlobalDomain", "com.apple.mouse.tapBehavior", "-int", "1"],
  ]);
  expect((await f.plan(["trackpad-tap-to-click"])).rows[0].decision.action).toBe("reuse");
});

test("a denied pointer write leaves the preset unmet and gives the exact Settings path", async () => {
  const f = fixture({ [POINTER.join(" ")]: ["float", "1", "<real>1</real>"] });
  f.failures.set(POINTER.join(" "), new Error("Permission denied"));
  const plan = await f.plan(["cursor-size"]);
  const [row] = (await f.engine.run(plan)).rows;
  expect(row).toMatchObject({
    status: "skipped",
    reason: "Manual setup required",
    error: expect.stringContaining("Could not apply and verify pointer size"),
  });
  expect(macOSPreferenceGuide(row.id, row.reason)).toContain("System Settings → Accessibility → Display → Pointer size");
  expect(f.state.get(POINTER.join(" "))[1]).toBe("1");
  expect(f.sideEffects()).toEqual([[DEFAULTS, "write", ...POINTER, "-float", "2.85"]]);
});

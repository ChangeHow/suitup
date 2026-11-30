import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createEngine } from "../src/setup/engine.js";
import { loadCatalog } from "../src/setup/catalog.js";
import { createPlan } from "../src/setup/plan.js";
import { runSetupFlow } from "../src/setup-flow.js";
import { ReviewView } from "../src/setup/stages/review/review-view.js";
import { ghosttyAdapters } from "../src/setup/ghostty-adapters.js";
import { reviewPlan } from "../src/setup/stages/session.js";
import { FONT_PACKAGES } from "../src/steps/software/fonts.js";
import { createSoftwareAdapters } from "../src/steps/software/index.js";
import { zshAdapters } from "../setup/dotfiles/zsh/init.js";
import { visibleScreen } from "./helpers.js";

const sandboxes = [];
const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
const NESTED_CLEAR_BINDING = String.raw`keybind = "super+shift+k=text:\x0c"`;
const NESTED_CLEAR_REVIEW = String.raw`super+shift+k → text:\x0c`;

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), "suitup-ghostty-config-"));
  sandboxes.push(home);
  return home;
}

function context(home, extraEnv = {}) {
  return {
    home,
    env: { HOME: home, XDG_STATE_HOME: join(home, "state"), ...extraEnv },
    platform: "darwin",
    arch: "arm64",
  };
}

function engineFor(home, extra = {}, extraEnv = {}) {
  return createEngine({
    context: context(home, extraEnv),
    adapters: {
      ...zshAdapters,
      ...ghosttyAdapters,
      "ghostty-app": { inspect: () => ({ installed: true }) },
      ...extra,
    },
  });
}

async function planFor(home, ids, extra = {}) {
  const engine = engineFor(home, extra);
  const plan = await createPlan(catalog, ids, { inspect: engine.inspect });
  return { engine, plan };
}

async function runReviewedSetup(home, selectedIds) {
  const stdout = { text: "", write(chunk) { this.text += chunk; } };
  const result = await runSetupFlow({
    context: context(home),
    catalog,
    engine: engineFor(home),
    ui: {
      async runSetupSession(options) {
        const { plan, rebuild } = await options.resolvePlan({ selectedIds, clean: false });
        await options.persistSelection();
        const summary = await options.run({ onEvent: () => {} });
        return { status: "install", plan, rebuild, selectedIds, summary };
      },
      confirmAction: async () => false,
    },
    accounts: { run: async () => ({ status: "skipped" }) },
    managedZshFiles: async () => [],
    stdin: {},
    stdout,
  });
  return { ...result, output: plain(stdout.text).replace(/\s+/g, " ") };
}

function writeFonts(home, key) {
  const directory = join(home, "Library", "Fonts");
  mkdirSync(directory, { recursive: true });
  for (const file of FONT_PACKAGES[key].files) {
    writeFileSync(join(directory, file.target), `font:${file.target}`);
  }
}

function ghosttyPath(home, relative) {
  return join(home, ".config", "ghostty", relative);
}

function readGhostty(home, relative) {
  return readFileSync(ghosttyPath(home, relative), "utf8");
}

function parseKeybindings(content) {
  return String(content)
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*keybind\s*=\s*"([^"]+)"\s*$/.exec(line);
      if (!match) return [];
      const at = match[1].indexOf("=");
      if (at <= 0) return [];
      return [{ key: match[1].slice(0, at), action: match[1].slice(at + 1) }];
    });
}

function keyLines(content) {
  return parseKeybindings(content).map((entry) => `${entry.key} \u2192 ${entry.action}`);
}

function plain(value) {
  return String(value).replace(/\u001b\[[0-9;]*m/g, "");
}

function oneRowPlan(row) {
  return { selectedIds: [row.id], rows: [row], blockers: [], canApply: true };
}

function ttyStreams(columns = 80, rows = 24) {
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  return { stdin, stdout };
}

afterEach(() => {
  for (const home of sandboxes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("Ghostty configuration plan", () => {
  test("writes the portable baseline and exact keybindings without a theme or font", async () => {
    const home = sandbox();
    const { engine, plan } = await planFor(home, ["ghostty-app", "ghostty-config"]);
    const row = plan.rows.find((candidate) => candidate.id === "ghostty-config");
    const keySection = row.details.find((section) => section.title === "Keybindings");
    const generalSection = row.details.find((section) => section.title === "General");

    expect(row.preview).toContain("super+d");
    expect(row.preview).toContain("super+w");
    expect(row.focus.join("\n")).toContain("font-size 16");
    expect(row.focus.join("\n")).toContain("padding 4/4");
    expect(keySection.lines).toEqual([
      "super+d \u2192 new_split:right",
      "super+shift+d \u2192 new_split:down",
      "super+alt+up \u2192 goto_split:up",
      "super+alt+down \u2192 goto_split:down",
      "super+alt+left \u2192 goto_split:left",
      "super+alt+right \u2192 goto_split:right",
      "super+w \u2192 close_surface",
      NESTED_CLEAR_REVIEW,
    ]);

    const summary = await engine.run(plan);
    const appearance = readGhostty(home, "conf.d/appearance.conf");
    const general = readGhostty(home, "conf.d/general.conf");
    const window = readGhostty(home, "conf.d/window.conf");
    const keybindings = readGhostty(home, "conf.d/keybindings.conf");

    expect(appearance).toContain("font-size = 16");
    expect(appearance).toContain("background-blur-radius = 20");
    expect(appearance).toContain("background-opacity = 0.85");
    expect(appearance).toContain("unfocused-split-opacity = 0.35");
    expect(appearance).not.toContain("theme =");
    expect(appearance).not.toContain("font-family");
    expect(window).toContain("window-padding-x = 4");
    expect(window).toContain("window-padding-y = 4");
    expect(window).toContain("window-inherit-working-directory = false");
    expect(generalSection.lines).toContain("copy-on-select = false");
    expect(general.split("\n").filter((line) => line && !line.startsWith("#"))).toEqual(
      generalSection.lines
    );
    expect(keybindings).toContain(NESTED_CLEAR_BINDING);
    expect(keyLines(keybindings)).toEqual(keySection.lines);
    expect(existsSync(ghosttyPath(home, "themes/suitup"))).toBe(false);
    expect(summary.rows.find((entry) => entry.id === "ghostty-config").status).toBe("succeeded");
  });

  test("a normal rerun replaces stale managed fragments and reuses unchanged files", async () => {
    const home = sandbox();
    const appSupport = join(home, "Library", "Application Support", "com.mitchellh.ghostty");
    mkdirSync(appSupport, { recursive: true });
    writeFileSync(join(appSupport, "config.ghostty"), "# Ghostty's empty starter configuration\n");
    const configIds = ["ghostty-app", "ghostty-config"];
    const preceding = await planFor(home, configIds);
    await preceding.engine.run(preceding.plan);
    const legacyFiles = {
      config: readGhostty(home, "config").replace('config-file = "conf.d/window.conf"\n', ""),
      "conf.d/keybindings.conf": readGhostty(home, "conf.d/keybindings.conf").replace(
        /\n# Send Ctrl\+L[^\n]*\n[^\n]*\n$/,
        ""
      ),
      "conf.d/window.conf": readGhostty(home, "conf.d/window.conf")
        .replace("window-padding-x = 4", "window-padding-x = 16")
        .replace("window-padding-y = 4", "window-padding-y = 16"),
    };
    for (const [file, contents] of Object.entries(legacyFiles)) {
      writeFileSync(ghosttyPath(home, file), contents);
    }
    const unchangedFiles = ["conf.d/general.conf", "conf.d/appearance.conf"];
    const inodes = unchangedFiles.map((file) => statSync(ghosttyPath(home, file)).ino);
    const manual = "# personal override kept outside the managed fragments\n";
    writeFileSync(ghosttyPath(home, "conf.d/local.conf"), manual);

    const { engine, plan } = await planFor(home, configIds);
    const row = plan.rows.find((candidate) => candidate.id === "ghostty-config");
    expect(row.decision.action).toBe("configure");
    expect(row.details.find(({ title }) => title === "Keybindings").lines).toContain(NESTED_CLEAR_REVIEW);
    expect(row.details.find(({ title }) => title === "Window").lines).toEqual(
      expect.arrayContaining(["window-padding-x = 4", "window-padding-y = 4"])
    );
    await engine.run(plan);

    expect(readGhostty(home, "config")).toContain('config-file = "conf.d/window.conf"');
    expect(readGhostty(home, "conf.d/window.conf")).toContain("window-padding-x = 4\nwindow-padding-y = 4");
    expect(readGhostty(home, "conf.d/keybindings.conf")).toContain(NESTED_CLEAR_BINDING);
    expect(unchangedFiles.map((file) => statSync(ghosttyPath(home, file)).ino)).toEqual(inodes);
    expect(readGhostty(home, "conf.d/local.conf")).toBe(manual);
    const next = await planFor(home, configIds);
    expect(next.plan.rows.find(({ id }) => id === "ghostty-config").decision.action).toBe("reuse");
  });

  test("config + theme + Maple writes the activation after both selected pieces are ready", async () => {
    const home = sandbox();
    writeFonts(home, "font-maple-mono-nf-cn");
    const { engine, plan } = await planFor(home, [
      "ghostty-app",
      "ghostty-config",
      "ghostty-theme",
      "font-maple-mono-nf-cn",
    ]);
    const row = plan.rows.find((candidate) => candidate.id === "ghostty-config");
    const theme = plan.rows.find((candidate) => candidate.id === "ghostty-theme");
    const order = plan.rows.map((candidate) => candidate.id);

    expect(theme.details.find(({ title }) => title === "Theme activation").lines[0]).toContain(
      "will enable theme = suitup and set window padding"
    );
    expect(order.indexOf("ghostty-theme")).toBeLessThan(order.indexOf("ghostty-config"));
    expect(order.indexOf("font-maple-mono-nf-cn")).toBeLessThan(
      order.indexOf("ghostty-config")
    );
    expect(row.dependencies).toEqual(
      expect.arrayContaining(["ghostty-theme", "font-maple-mono-nf-cn"])
    );
    expect(row.focus.join("\n")).toContain("theme = suitup");
    expect(row.focus.join("\n")).toContain('font-family = "Maple Mono NF CN"');
    expect(row.details.find((section) => section.title === "Appearance").lines).toEqual(
      expect.arrayContaining(['font-family = "Maple Mono NF CN"', "theme = suitup"])
    );

    await engine.run(plan);
    const appearance = readGhostty(home, "conf.d/appearance.conf");

    expect(appearance).toMatch(/^theme = suitup$/m);
    expect(appearance).toMatch(/^font-family = "Maple Mono NF CN"$/m);
    expect(appearance).toMatch(/^font-size = 16$/m);
    const palette = theme.details.find((section) => section.title === "Palette");
    expect(palette.lines).toContain("palette = 8=#808090");
    const writtenPalette = readGhostty(home, "themes/suitup")
      .split("\n")
      .filter((line) => line && !line.startsWith("#"));
    expect(writtenPalette).toEqual(palette.lines);
    expect(keyLines(readGhostty(home, "conf.d/keybindings.conf"))).toEqual(
      row.details.find((section) => section.title === "Keybindings").lines
    );

    const appearanceSection = row.details.find((section) => section.title === "Appearance");
    for (const line of appearanceSection.lines) {
      expect(appearance).toContain(line);
    }
  });

  test("Monaspace-only selects Neon, while both font presets prefer Maple", async () => {
    const monaspaceHome = sandbox();
    writeFonts(monaspaceHome, "font-monaspace");
    const monaspace = await planFor(monaspaceHome, ["ghostty-app", "ghostty-config", "font-monaspace"]);
    await monaspace.engine.run(monaspace.plan);
    const monaspaceAppearance = readGhostty(monaspaceHome, "conf.d/appearance.conf");
    expect(monaspaceAppearance).toMatch(/^font-family = "Monaspace Neon"$/m);
    expect(monaspaceAppearance).not.toContain('"Monaspace Argon"');

    const bothHome = sandbox();
    writeFonts(bothHome, "font-monaspace");
    writeFonts(bothHome, "font-maple-mono-nf-cn");
    const both = await planFor(bothHome, [
      "ghostty-app",
      "ghostty-config",
      "font-maple-mono-nf-cn",
      "font-monaspace",
    ]);
    await both.engine.run(both.plan);
    const bothAppearance = readGhostty(bothHome, "conf.d/appearance.conf");
    expect(bothAppearance).toMatch(/^font-family = "Maple Mono NF CN"$/m);
    expect(bothAppearance).not.toContain('"Monaspace Neon"');
  });

  test("config + theme without a font leaves the font unchanged", async () => {
    const home = sandbox();
    const { engine, plan } = await planFor(home, ["ghostty-app", "ghostty-config", "ghostty-theme"]);
    await engine.run(plan);
    const appearance = readGhostty(home, "conf.d/appearance.conf");

    expect(appearance).toMatch(/^theme = suitup$/m);
    expect(appearance).not.toContain("font-family");
    expect(readGhostty(home, "themes/suitup")).toContain("background = #282a36");
  });

  test("preserves an existing user-owned configuration and shows the manual recipe", async () => {
    const home = sandbox();
    mkdirSync(join(home, ".config", "ghostty"), { recursive: true });
    writeFileSync(join(home, ".config", "ghostty", "config"), "# personal\nfont-size = 13\n");
    writeFonts(home, "font-maple-mono-nf-cn");
    const { engine, plan } = await planFor(home, [
      "ghostty-app",
      "ghostty-config",
      "ghostty-theme",
      "font-maple-mono-nf-cn",
    ]);
    const row = plan.rows.find((candidate) => candidate.id === "ghostty-config");
    const theme = plan.rows.find((candidate) => candidate.id === "ghostty-theme");

    expect(row.decision.action).toBe("reuse");
    expect(row.preview).toBe("existing Ghostty configuration preserved");
    expect(theme.details.find(({ title }) => title === "Theme activation").lines.join(" ")).toContain(
      "will leave theme activation unchanged"
    );
    expect(row.focus.join("\n")).toContain("manual: theme = suitup");
    expect(row.focus.join("\n")).toContain('manual: font-family = "Maple Mono NF CN"');
    expect(row.details).toEqual([
      {
        title: "Manual activation",
        lines: ['manual: theme = suitup', 'manual: font-family = "Maple Mono NF CN"'],
      },
    ]);

    await engine.run(plan);
    expect(readFileSync(join(home, ".config", "ghostty", "config"), "utf8")).toBe(
      "# personal\nfont-size = 13\n"
    );
    expect(existsSync(ghosttyPath(home, "conf.d/appearance.conf"))).toBe(false);
  });

  test.each([
    ".config/ghostty/conf.d/keybindings.conf",
    ".config/ghostty/config.ghostty",
    "Library/Application Support/com.mitchellh.ghostty/config.ghostty",
  ])("does not override a personal binding in %s", async (relative) => {
    const home = sandbox();
    const path = join(home, relative);
    mkdirSync(dirname(path), { recursive: true });
    const personal = '# This used to say "Generated by suitup".\nkeybind = "super+shift+k=clear_screen"\n';
    writeFileSync(path, personal);
    const { engine, plan } = await planFor(home, ["ghostty-app", "ghostty-config"]);
    expect(plan.rows.find(({ id }) => id === "ghostty-config").decision.action).toBe("reuse");
    await engine.run(plan);
    expect(readFileSync(path, "utf8")).toBe(personal);
    expect(existsSync(ghosttyPath(home, "config"))).toBe(false);
  });

  test("does not create a legacy configuration outside Ghostty's selected XDG config root", async () => {
    const home = sandbox();
    const engine = engineFor(home, {}, { XDG_CONFIG_HOME: join(home, "xdg") });
    const plan = await createPlan(catalog, ["ghostty-app", "ghostty-config"], { inspect: engine.inspect });
    const row = plan.rows.find(({ id }) => id === "ghostty-config");
    expect(row.decision.action).toBe("reuse");
    expect(row.focus.join(" ")).toContain("XDG_CONFIG_HOME points outside ~/.config");
    await engine.run(plan);
    expect(existsSync(ghosttyPath(home, "config"))).toBe(false);
  });

  test("does not activate a user-owned theme file", async () => {
    const home = sandbox();
    mkdirSync(ghosttyPath(home, "themes"), { recursive: true });
    writeFileSync(ghosttyPath(home, "themes/suitup"), "# personal theme\n");
    writeFonts(home, "font-maple-mono-nf-cn");
    const { engine, plan } = await planFor(home, [
      "ghostty-app",
      "ghostty-config",
      "ghostty-theme",
      "font-maple-mono-nf-cn",
    ]);
    const row = plan.rows.find((candidate) => candidate.id === "ghostty-config");

    expect(row.focus.join("\n")).toContain("theme left unchanged");
    expect(row.details.find((section) => section.title === "Theme").lines).toEqual([
      "existing theme file preserved; theme = suitup was not added",
    ]);

    await engine.run(plan);
    const appearance = readGhostty(home, "conf.d/appearance.conf");
    expect(appearance).toMatch(/^font-family = "Maple Mono NF CN"$/m);
    expect(appearance).not.toMatch(/^theme = suitup$/m);
    expect(readFileSync(ghosttyPath(home, "themes/suitup"), "utf8")).toBe("# personal theme\n");
  });

  test("a failed selected font skips the managed configuration instead of activating it falsely", async () => {
    const home = sandbox();
    const failing = {
      "font-maple-mono-nf-cn": {
        inspect: vi.fn(async () => ({ installed: false })),
        apply: vi.fn(async () => {
          throw new Error("font failed");
        }),
      },
    };
    const { engine, plan } = await planFor(
      home,
      ["ghostty-app", "ghostty-config", "ghostty-theme", "font-maple-mono-nf-cn"],
      failing
    );

    const summary = await engine.run(plan);
    const statuses = new Map(summary.rows.map((entry) => [entry.id, entry.status]));

    expect(statuses.get("font-maple-mono-nf-cn")).toBe("failed");
    expect(statuses.get("ghostty-config")).toBe("skipped");
    expect(existsSync(ghosttyPath(home, "conf.d/appearance.conf"))).toBe(false);
    expect(existsSync(ghosttyPath(home, "conf.d/window.conf"))).toBe(false);
    expect(existsSync(ghosttyPath(home, "conf.d/keybindings.conf"))).toBe(false);
    expect(existsSync(ghosttyPath(home, "conf.d/general.conf"))).toBe(false);
    expect(existsSync(ghosttyPath(home, "config"))).toBe(false);
    expect(existsSync(ghosttyPath(home, "themes/suitup"))).toBe(true);
  });

  test("config ordering does not pull theme or font presets into the selection", async () => {
    const home = sandbox();
    const configOnly = await planFor(home, ["ghostty-app", "ghostty-config"]);
    expect(configOnly.plan.rows.map((row) => row.id)).toEqual(["ghostty-app", "ghostty-config"]);

    const withTheme = await planFor(home, ["ghostty-app", "ghostty-config", "ghostty-theme"]);
    expect(withTheme.plan.rows.map((row) => row.id)).toEqual([
      "ghostty-app",
      "ghostty-theme",
      "ghostty-config",
    ]);
    expect(
      withTheme.plan.rows.find((row) => row.id === "ghostty-config").dependencies
    ).toContain("ghostty-theme");

    writeFonts(home, "font-maple-mono-nf-cn");
    const withFont = await planFor(home, ["ghostty-app", "ghostty-config", "font-maple-mono-nf-cn"]);
    expect(withFont.plan.rows.map((row) => row.id)).toEqual([
      "ghostty-app",
      "font-maple-mono-nf-cn",
      "ghostty-config",
    ]);
    expect(
      withFont.plan.rows.find((row) => row.id === "ghostty-config").dependencies
    ).toContain("font-maple-mono-nf-cn");
  });

  test("setup respects a Ghostty app already installed in a shared directory", async () => {
    const home = sandbox();
    const shared = join(home, "shared-apps");
    const app = join(shared, "Ghostty.app");
    mkdirSync(app, { recursive: true });
    const ghostty = createSoftwareAdapters()["ghostty-app"];
    const download = vi.fn();
    const { engine, plan } = await planFor(home, ["ghostty-app", "ghostty-theme"], {
      "ghostty-app": {
        inspect: (entry, runtime) => ghostty.inspect(entry, {
          ...runtime,
          sharedApplicationsDirs: [shared],
        }),
        apply: download,
      },
    });

    expect(plan.rows.map(({ id }) => id)).toEqual(["ghostty-app", "ghostty-theme"]);
    expect(plan.rows[0]).toMatchObject({
      implied: false,
      decision: { action: "reuse", targets: [app] },
    });
    expect(plan.rows[1]).toMatchObject({
      displayParentId: "ghostty-app",
      decision: { action: "configure" },
    });
    const summary = await engine.run(plan);
    expect(summary.rows.map(({ status }) => status)).toEqual(["succeeded", "succeeded"]);
    expect(download).not.toHaveBeenCalled();
    expect(existsSync(join(home, "Applications", "Ghostty.app"))).toBe(false);
  });

  test("Clean & Install previews shipped zsh/aliases settings without inspecting removed files", async () => {
    const home = sandbox();
    const engine = engineFor(home);
    const inspect = vi.fn(async () => {
      throw new Error("inspect must not run for rebuilt rows");
    });
    const plan = await createPlan(catalog, ["zsh-config", "aliases"], {
      inspect,
      review: engine.review,
      rebuild: {
        home,
        targets: [join(home, ".zshrc"), join(home, ".config/zsh/shared/aliases.zsh")],
      },
    });

    expect(inspect).not.toHaveBeenCalled();
    const zsh = plan.rows.find((row) => row.id === "zsh-config");
    const aliases = plan.rows.find((row) => row.id === "aliases");

    expect(zsh.decision).toMatchObject({ action: "configure", reason: "rebuild" });
    expect(zsh.preview).toMatch(/^rebuild: /);
    expect(zsh.preview).toContain("HISTSIZE=50000");
    expect(zsh.details.find((section) => section.title === "Environment").lines).toContain(
      'BAT_THEME = "TwoDark"'
    );
    expect(zsh.details.find((section) => section.title === "Options").lines).toContain(
      "setopt AUTO_CD"
    );

    expect(aliases.decision).toMatchObject({ action: "configure", reason: "rebuild" });
    expect(aliases.preview).toMatch(/^rebuild: aliases: /);
    expect(aliases.preview).toContain('cat \u2192 "bat"');
    expect(aliases.details[0].lines).toContain('alias cat="bat"');
  });

  test("other known configuration rows expose actual shipped settings and preserve reuse", async () => {
    const home = sandbox();
    const selectedIds = ["zsh-config", "aliases", "alttab", "fnm-node", "commitizen", "git-cz"];
    const { plan } = await planFor(home, selectedIds);
    const byId = new Map(plan.rows.map((row) => [row.id, row]));

    expect(byId.get("zsh-config").preview).toContain("BAT_THEME");
    expect(byId.get("zsh-config").preview).toContain("HISTSIZE=50000");
    expect(byId.get("zsh-config").preview).toContain("AUTO_CD");
    expect(byId.get("zsh-config").focus.join("\n")).toContain('BAT_THEME="TwoDark"');
    expect(byId.get("zsh-config").details.find((s) => s.title === "Environment").lines).toContain(
      'BAT_THEME = "TwoDark"'
    );
    expect(byId.get("zsh-config").details.find((s) => s.title === "History").lines).toContain(
      "HISTSIZE = 50000"
    );
    expect(byId.get("zsh-config").details.find((s) => s.title === "Options").lines).toContain(
      "setopt AUTO_CD"
    );

    expect(byId.get("aliases").preview).toContain('cat \u2192 "bat"');
    expect(byId.get("aliases").preview).toContain('gco \u2192 "git checkout"');
    expect(byId.get("aliases").details[0].lines).toContain('alias cat="bat"');
    expect(byId.get("aliases").details[0].lines).toContain('alias gco="git checkout"');

    expect(byId.get("alttab").preview).toContain("showHiddenWindows=1");
    expect(byId.get("alttab").details[0].lines).toContain("showHiddenWindows = 1");
    expect(byId.get("alttab").details[0].lines).toContain("updatePolicy = 1");

    expect(byId.get("git-cz").preview).toContain("path = cz-conventional-changelog");
    expect(byId.get("git-cz").details[0].lines).toContain("path = cz-conventional-changelog");

    mkdirSync(join(home, ".config", "zsh", "shared"), { recursive: true });
    writeFileSync(
      join(home, ".config", "zsh", "shared", "aliases.zsh"),
      readFileSync(
        join(import.meta.dirname, "..", "setup", "dotfiles", "zsh", "shared", "aliases.zsh"),
        "utf8"
      )
    );
    writeFileSync(join(home, ".czrc"), '{"path":"cz-conventional-changelog"}\n');
    mkdirSync(join(home, "Library", "Preferences"), { recursive: true });
    writeFileSync(
      join(home, "Library", "Preferences", "com.lwouis.alt-tab-macos.plist"),
      "personal plist\n"
    );

    const reused = await planFor(home, selectedIds);
    const reusedById = new Map(reused.plan.rows.map((row) => [row.id, row]));
    expect(reusedById.get("aliases").decision.action).toBe("reuse");
    expect(reusedById.get("aliases").preview).toContain("already present");
    expect(reusedById.get("alttab").decision.action).toBe("reuse");
    expect(reusedById.get("alttab").preview).toBe("existing AltTab preferences preserved");
    expect(reusedById.get("alttab").details).toEqual([]);
    expect(reusedById.get("git-cz").decision.action).toBe("reuse");
    expect(reusedById.get("git-cz").preview).toBe("existing ~/.czrc preserved");
    expect(reusedById.get("git-cz").details).toEqual([]);
  });

  test("review expands known configuration summaries with their actual shipped values", async () => {
    const home = sandbox();
    const { plan } = await planFor(home, ["zsh-config", "aliases", "alttab", "fnm-node", "commitizen", "git-cz"]);
    const byId = new Map(plan.rows.map((row) => [row.id, row]));

    const zsh = plain(
      renderToString(
        createElement(ReviewView, {
          plan: oneRowPlan(byId.get("zsh-config")),
          columns: 100,
          rows: 32,
          expanded: new Set(["zsh-config"]),
        }),
        { columns: 100 }
      )
    );
    expect(zsh).toContain('BAT_THEME = "TwoDark"');
    expect(zsh).toContain("HISTSIZE = 50000");
    expect(zsh).toContain("setopt AUTO_CD");

    const aliases = plain(
      renderToString(
        createElement(ReviewView, {
          plan: oneRowPlan(byId.get("aliases")),
          columns: 100,
          rows: 32,
          expanded: new Set(["aliases"]),
        }),
        { columns: 100 }
      )
    );
    expect(aliases).toContain('alias cat="bat"');
    expect(aliases).toContain('alias gco="git checkout"');

    const alttab = plain(
      renderToString(
        createElement(ReviewView, {
          plan: oneRowPlan(byId.get("alttab")),
          columns: 80,
          rows: 24,
          expanded: new Set(["alttab"]),
        }),
        { columns: 80 }
      )
    );
    expect(alttab).toContain("appearanceSize = 0");
    expect(alttab).toContain("settingsWindowShownOnFirstLaunch = true");
    expect(alttab).toContain("showHiddenWindows = 1");
    expect(alttab).toContain("updatePolicy = 1");

    const gitCz = plain(
      renderToString(
        createElement(ReviewView, {
          plan: oneRowPlan(byId.get("git-cz")),
          columns: 80,
          rows: 24,
          expanded: new Set(["git-cz"]),
        }),
        { columns: 80 }
      )
    );
    expect(gitCz).toContain("path = cz-conventional-changelog");
  });

  test("the final summary names the same Ghostty activation that was written", async () => {
    const home = sandbox();
    const selectedIds = ["ghostty-app", "ghostty-config", "ghostty-theme", "font-maple-mono-nf-cn"];
    writeFonts(home, "font-maple-mono-nf-cn");
    const result = await runReviewedSetup(home, selectedIds);
    expect(result.status).toBe("applied");
    expect(result.output).toContain("Ghostty theme: Palette saved. Enabled in the Suitup-managed Ghostty configuration.");
    expect(result.output).toContain("Ghostty configuration: appearance: font-size 16");
    expect(result.output).toContain("padding 4/4");
    expect(result.output).toContain("theme = suitup");
    expect(result.output).toContain('font-family = "Maple Mono NF CN"');
    expect(readGhostty(home, "conf.d/appearance.conf")).toMatch(/^theme = suitup$/m);
    expect(readGhostty(home, "conf.d/appearance.conf")).toMatch(
      /^font-family = "Maple Mono NF CN"$/m
    );
    const { plan } = await planFor(home, selectedIds);
    const theme = plan.rows.find(({ id }) => id === "ghostty-theme");
    expect(theme.decision.action).toBe("reuse");
    expect(theme.details.find(({ title }) => title === "Theme activation").lines[0]).toContain(
      "already sets theme = suitup and window padding"
    );
  });

  test("theme alone replaces an old managed palette without changing padding or enabling the theme", async () => {
    const home = sandbox();
    const configIds = ["ghostty-app", "ghostty-config"];
    const preceding = await planFor(home, configIds);
    await preceding.engine.run(preceding.plan);
    const window = readGhostty(home, "conf.d/window.conf")
      .replace("window-padding-x = 4", "window-padding-x = 16")
      .replace("window-padding-y = 4", "window-padding-y = 16");
    const themePath = ghosttyPath(home, "themes/suitup");
    writeFileSync(ghosttyPath(home, "conf.d/window.conf"), window);
    mkdirSync(dirname(themePath), { recursive: true });
    writeFileSync(themePath, "# Generated by suitup (ghostty theme preset: suitup)\npalette = 8=#6272a4\n");

    const themeIds = ["ghostty-app", "ghostty-theme"];
    const { plan } = await planFor(home, themeIds);
    expect(plan.rows.map(({ id }) => id)).toEqual(themeIds);
    const theme = plan.rows.find(({ id }) => id === "ghostty-theme");
    expect(theme.decision.action).toBe("configure");
    expect(theme.details.find(({ title }) => title === "Theme activation").lines[0]).toContain("Palette only");
    const result = await runReviewedSetup(home, themeIds);
    expect(result.status).toBe("applied");
    expect(result.output).toContain("Palette saved. Setup did not enable the theme.");
    expect(result.output).toContain("Ghostty configuration controls activation and window padding.");
    expect(readGhostty(home, "themes/suitup")).toContain("palette = 8=#808090");
    expect(readGhostty(home, "conf.d/window.conf")).toBe(window);
    expect(readGhostty(home, "conf.d/appearance.conf")).not.toMatch(/^theme\s*=/m);
  });

  test("review expands the exact Ghostty settings inline, scrolls, and collapses at 80x24 and 100x32", async () => {
    for (const [columns, rows] of [
      [80, 24],
      [100, 32],
    ]) {
      const home = sandbox();
      writeFonts(home, "font-maple-mono-nf-cn");
      const { plan } = await planFor(home, [
        "ghostty-app",
        "ghostty-config",
        "ghostty-theme",
        "font-maple-mono-nf-cn",
      ]);
      const { stdin, stdout } = ttyStreams(columns, rows);
      const chunks = [];
      stdout.on("data", (chunk) => chunks.push(chunk));
      const frame = () =>
        visibleScreen(Buffer.concat(chunks).toString("utf8"), columns, rows).join("\n");
      const press = async (input) => {
        stdin.write(input);
        await new Promise((resolve) => setTimeout(resolve, 50));
      };
      const pending = reviewPlan({ plan, stdin, stdout });

      await vi.waitFor(() => expect(frame()).toContain("enter apply"));
      expect(frame()).toContain("Configure · Peer install · Ghostty configuration");
      expect(frame()).not.toContain("keys: super+d");

      for (let index = 0; index < 3; index += 1) await press("\u001b[B");
      await press("d");
      await vi.waitFor(() => expect(frame()).toContain("Keybindings"));
      expect(frame()).toContain("super+d \u2192 new_split:right");
      expect(frame()).toContain("super+shift+d \u2192 new_split:down");
      expect(frame()).toContain("appearance: font-size 16");
      expect(frame()).toContain("theme = suitup");
      expect(frame()).toContain('font-family = "Maple Mono NF CN"');
      expect(frame()).toContain("enter apply");
      expect(frame()).toContain("esc cancel");
      expect(frame()).toContain("d collapse");

      for (let index = 0; index < 8 && !frame().includes(NESTED_CLEAR_REVIEW); index += 1) {
        await press("\t");
      }
      expect(frame()).toContain(NESTED_CLEAR_REVIEW);
      for (let index = 0; index < 8 && !frame().includes("copy-on-select = false"); index += 1) {
        await press("\t");
      }
      expect(frame()).toContain("copy-on-select = false");
      expect(frame()).toContain("enter apply");

      await press("d");
      await vi.waitFor(() => expect(frame()).not.toContain("Keybindings"));
      expect(frame()).toContain("Configure · Peer install · Ghostty configuration");
      expect(frame()).toContain("d expand");

      await press("d");
      await vi.waitFor(() => expect(frame()).toContain("Keybindings"));
      for (let index = 0; index < 10 && !frame().includes("Maple Mono"); index += 1) {
        await press("\t");
      }
      expect(frame()).toContain("Maple Mono NF CN");
      expect(frame()).toContain("enter apply");

      await press("\u001b");
      await expect(pending).resolves.toBe("cancel");
    }
  }, 30_000);
});

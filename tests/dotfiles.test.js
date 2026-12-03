import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const DOTFILES = join(import.meta.dirname, "..", "setup", "dotfiles");

const PRIVATE_PATTERNS = [
  "kinit",
  "BYTEDANCE",
  "bytedance",
  "bytenpm",
  "bytenpx",
  "bnpm.byted",
  "chenzihao",
  "occ-web",
  "occ-edit",
  "occ-update",
  "OPENCODE_SERVER",
  "ZHIPU",
  "CONTEXT7",
  "CODEX_API",
  "sk-",
  "ctx7sk-",
];

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

describe("shipped dotfiles", () => {
  test("the zsh entrypoint keeps the documented load order", () => {
    const content = readFileSync(join(DOTFILES, "zsh", "zshrc.template"), "utf8");
    const order = [
      "core/perf.zsh",
      "core/env.zsh",
      "core/paths.zsh",
      "core/options.zsh",
      "shared/tools.zsh",
      "shared/plugin-manager.zsh",
      "shared/aliases.zsh",
      "shared/completion.zsh",
      "local/machine.zsh",
      "local/aliases.zsh",
      "shared/prompt.zsh",
      "_zsh_report",
    ].map((entry) => {
      const index = content.indexOf(entry);
      expect(index, entry).toBeGreaterThanOrEqual(0);
      return index;
    });

    expect(order).toEqual([...order].sort((left, right) => left - right));
  });

  test("ships the portable Ghostty display and window baseline with the existing keybindings", () => {
    const ghostty = join(DOTFILES, "ghostty", "conf.d");
    const appearance = readFileSync(join(ghostty, "appearance.conf"), "utf8");
    const window = readFileSync(join(ghostty, "window.conf"), "utf8");
    const keybindings = readFileSync(join(ghostty, "keybindings.conf"), "utf8");

    for (const line of [
      "font-size = 16",
      "background-blur-radius = 20",
      "background-opacity = 0.85",
      "unfocused-split-opacity = 0.35",
    ]) {
      expect(appearance).toContain(line);
    }
    expect(appearance).not.toContain("theme =");
    expect(appearance).not.toContain("font-family");
    for (const line of [
      "window-padding-x = 16",
      "window-padding-y = 16",
      "window-inherit-working-directory = false",
    ]) {
      expect(window).toContain(line);
    }
    for (const line of [
      'keybind = "super+d=new_split:right"',
      'keybind = "super+shift+d=new_split:down"',
      'keybind = "super+alt+up=goto_split:up"',
      'keybind = "super+alt+down=goto_split:down"',
      'keybind = "super+alt+left=goto_split:left"',
      'keybind = "super+alt+right=goto_split:right"',
      'keybind = "super+w=close_surface"',
    ]) {
      expect(keybindings).toContain(line);
    }
  });

  test("shipped files contain no private or company-specific values", () => {
    for (const file of filesUnder(DOTFILES)) {
      expect(statSync(file).isFile()).toBe(true);
      const content = readFileSync(file, "utf8");
      for (const pattern of PRIVATE_PATTERNS) {
        expect(content, `${pattern} in ${file}`).not.toContain(pattern);
      }
    }
  });
});

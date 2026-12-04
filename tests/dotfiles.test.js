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

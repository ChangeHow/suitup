import { describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadCatalog } from "../src/setup/catalog.js";

const REPO_ROOT = join(import.meta.dirname, "..");

describe("catalog contract", () => {
  test("declares prerequisites for dependent installers", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));

    expect(byId.get("ghostty-config").dependsOn).toEqual(["ghostty-app"]);
    expect(byId.get("ghostty-theme").dependsOn).toEqual(["ghostty-app"]);
    expect(byId.get("ghostty-config").after).toEqual([
      "ghostty-theme",
      "font-maple-mono-nf-cn",
      "font-monaspace",
    ]);
    expect(byId.get("p10k").dependsOn).toEqual(["zinit"]);
    expect(byId.get("git-cz").dependsOn).toContain("commitizen");
    expect(byId.get("vscode-code").dependsOn).toContain("vscode-app");
    expect(byId.get("alttab").dependsOn).toEqual(["alttab-app"]);
  });

  test("resolves every resource from the repository, not the working directory", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const resources = catalog.entries.flatMap((entry) => entry.resources);

    expect(resources.length).toBeGreaterThan(0);
    for (const resource of resources) {
      expect(resource.source.startsWith(join(REPO_ROOT, "setup", "dotfiles"))).toBe(true);
      expect(existsSync(resource.source)).toBe(true);
    }

    const temporaryCwd = mkdtempSync(join(tmpdir(), "suitup-catalog-cwd-"));
    const script = `
      import { loadCatalog } from ${JSON.stringify(
        pathToFileURL(join(REPO_ROOT, "src", "setup", "catalog.js")).href
      )};
      const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
      console.log(JSON.stringify(catalog.entries.flatMap((entry) => entry.resources)[0]));
    `;

    try {
      const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: temporaryCwd,
        encoding: "utf8",
        env: { ...process.env, HOME: temporaryCwd },
      });
      const resource = JSON.parse(output);
      expect(resource.source.startsWith(join(REPO_ROOT, "setup", "dotfiles"))).toBe(true);
      expect(existsSync(resource.source)).toBe(true);
    } finally {
      rmSync(temporaryCwd, { recursive: true, force: true });
    }
  });
});

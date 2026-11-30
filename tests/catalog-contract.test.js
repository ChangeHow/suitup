import { describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadCatalog } from "../src/setup/catalog.js";

const REPO_ROOT = join(import.meta.dirname, "..");

describe("catalog contract", () => {
  test("describes the agreed choices in declaration order", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));

    expect(catalog.groups[0].id).toBe("foundations");
    expect(catalog.entries[0].id).toBe("homebrew");
    expect(byId.has("nix")).toBe(false);
    expect(catalog.groups.find((group) => group.id === "ghostty").selectable).toBe(false);

    for (const id of ["ghostty-app", "ghostty-config", "ghostty-theme"]) {
      expect(byId.get(id).group).toBe("ghostty");
    }
    expect(byId.get("ghostty-app").dependsOn).toEqual([]);
    expect(byId.get("ghostty-config").dependsOn).toEqual(["ghostty-app"]);
    expect(byId.get("ghostty-theme").dependsOn).toEqual(["ghostty-app"]);
    expect(byId.get("ghostty-app").defaultOnFresh).toBe(true);
    expect(byId.get("ghostty-config").defaultOnFresh).toBe(false);
    expect(byId.get("ghostty-config").after).toEqual([
      "ghostty-theme",
      "font-maple-mono-nf-cn",
      "font-monaspace",
    ]);
    expect(byId.get("ghostty-theme").defaultOnFresh).toBe(false);
    expect(byId.get("homebrew").defaultOnFresh).toBe(false);
    expect(catalog.entries.filter((entry) => entry.dependsOn.includes("homebrew")).map(({ id }) => id))
      .toEqual(["itsycal", "postman", "font-space-mono", "eza", "htop", "tree", "jq"]);
    expect(byId.get("aliases").defaultOnFresh).toBe(true);
    expect(byId.get("p10k").defaultOnFresh).toBe(true);

    expect(byId.get("p10k").dependsOn).toEqual(["zinit"]);
    expect(byId.has("oh-my-zsh")).toBe(false);
    expect(byId.get("git-cz").dependsOn).toContain("commitizen");
    expect(byId.get("vscode-code").dependsOn).toContain("vscode-app");

    expect(byId.get("zsh-config").targets).toContain("~/.config/zsh/core/perf.zsh");
    expect(byId.get("ghostty-config").targets).toContain("~/.config/ghostty/config");

    expect(byId.get("alttab")).toMatchObject({
      installer: "alttab-preferences",
      kind: "config",
      platforms: ["darwin"],
      selectable: true,
      defaultOnFresh: false,
      dependsOn: ["alttab-app"],
    });
    expect(byId.get("alttab").targets).toContain(
      "~/Library/Preferences/com.lwouis.alt-tab-macos.plist"
    );
    expect(byId.get("alttab-app")).toMatchObject({
      installer: "alttab-app",
      kind: "software",
      selectable: false,
      defaultOnFresh: false,
    });
    expect(byId.get("alttab-app").targets).toEqual(["~/Applications/AltTab.app"]);

    expect(byId.get("shuttle")).toMatchObject({
      installer: "shuttle",
      source: "official",
      kind: "software",
      platforms: ["darwin"],
      defaultOnFresh: false,
    });
    expect(byId.get("shuttle").targets).toEqual([
      "~/Applications/Loomhand/Shuttle.app",
      "~/.local/bin/shuttle",
    ]);
    expect(byId.get("gh")).toMatchObject({
      installer: "github-cli",
      source: "official",
      kind: "software",
      platforms: ["darwin"],
      defaultOnFresh: false,
      targets: ["~/.local/bin/gh"],
    });
    expect(byId.get("paper")).toMatchObject({
      label: "Pap.er",
      installer: "paper-app",
      source: "official",
      kind: "software",
      platforms: ["darwin"],
      defaultOnFresh: false,
      targets: ["~/Applications/pap.er.app"],
    });
    expect(byId.get("font-monaspace")).toMatchObject({
      label: "Monaspace Neon / Argon",
      installer: "font-monaspace",
      source: "official",
      kind: "software",
      platforms: ["darwin"],
      defaultOnFresh: false,
      fontFamilies: ["Monaspace Neon", "Monaspace Argon"],
    });
    expect(byId.get("font-monaspace").targets).toEqual([
      "~/Library/Fonts/MonaspaceNeon-Regular.otf",
      "~/Library/Fonts/MonaspaceNeon-Bold.otf",
      "~/Library/Fonts/MonaspaceNeon-Italic.otf",
      "~/Library/Fonts/MonaspaceNeon-BoldItalic.otf",
      "~/Library/Fonts/MonaspaceArgon-Regular.otf",
      "~/Library/Fonts/MonaspaceArgon-Bold.otf",
      "~/Library/Fonts/MonaspaceArgon-Italic.otf",
      "~/Library/Fonts/MonaspaceArgon-BoldItalic.otf",
    ]);
    expect(byId.get("font-maple-mono-nf-cn")).toMatchObject({
      label: "Maple Mono NF CN",
      installer: "font-maple-mono-nf-cn",
      source: "official",
      kind: "software",
      platforms: ["darwin"],
      defaultOnFresh: false,
      fontFamily: "Maple Mono NF CN",
      targets: [
        "~/Library/Fonts/MapleMono-NF-CN-Regular.ttf",
        "~/Library/Fonts/MapleMono-NF-CN-Bold.ttf",
        "~/Library/Fonts/MapleMono-NF-CN-Italic.ttf",
        "~/Library/Fonts/MapleMono-NF-CN-BoldItalic.ttf",
      ],
    });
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

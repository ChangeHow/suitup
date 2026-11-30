import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createFontPackageAdapter, FONT_PACKAGES } from "../src/steps/software/fonts.js";

const sandboxes = [];

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), "suitup-fonts-"));
  sandboxes.push(home);
  return home;
}

function context(home, overrides = {}) {
  return {
    home,
    env: { HOME: home },
    platform: "darwin",
    arch: "arm64",
    sharedFontDirs: [join(home, "shared-fonts")],
    ...overrides,
  };
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function testPackage(overrides = {}) {
  return {
    label: "Test Font",
    version: "1.0",
    asset: "TestFont.zip",
    url: "https://example.test/TestFont.zip",
    sha256: sha256("font-archive"),
    files: [
      { source: "TestFont-Regular.ttf", target: "TestFont-Regular.ttf" },
      { source: "nested/TestFont-Bold.ttf", target: "TestFont-Bold.ttf" },
    ],
    ...overrides,
  };
}

function fakeDeps(packageInfo) {
  const downloads = [];
  const download = vi.fn(async (url, destination) => {
    downloads.push(url);
    writeFileSync(destination, "font-archive");
  });
  const runProcess = vi.fn(async (command, args) => {
    expect(command).toBe("/usr/bin/ditto");
    const destination = args[3];
    for (const file of packageInfo.files) {
      const source = join(destination, file.source);
      mkdirSync(dirname(source), { recursive: true });
      writeFileSync(source, `font:${file.target}`);
    }
    return { code: 0, stdout: "", stderr: "" };
  });
  return { downloads, download, runProcess, fetchImpl: vi.fn() };
}

afterEach(() => {
  for (const path of sandboxes.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("font presets", () => {
  test("installs the missing faces into the user font directory and prints the recipe", async () => {
    const home = sandbox();
    const packageInfo = testPackage();
    const deps = fakeDeps(packageInfo);
    const adapter = createFontPackageAdapter(deps, packageInfo);
    const ctx = context(home);
    const log = [];

    expect(await adapter.inspect({}, ctx)).toEqual({ installed: false });
    await adapter.apply(
      { fontFamily: "Test Font" },
      { ...ctx, log: (stream, text) => log.push([stream, text]) }
    );

    expect(deps.downloads).toEqual(["https://example.test/TestFont.zip"]);
    expect(readFileSync(join(home, "Library", "Fonts", "TestFont-Regular.ttf"), "utf8")).toBe(
      "font:TestFont-Regular.ttf"
    );
    expect(readFileSync(join(home, "Library", "Fonts", "TestFont-Bold.ttf"), "utf8")).toBe(
      "font:TestFont-Bold.ttf"
    );
    expect(log.map(([stream, text]) => `${stream}:${text}`).join("")).toContain(
      'font-family = "Test Font"'
    );
    expect(log.map(([, text]) => text).join("")).toContain("Suitup does not edit it");
    expect(existsSync(join(home, ".config", "ghostty", "config"))).toBe(false);

    await adapter.apply({ fontFamily: "Test Font" }, ctx);
    expect(deps.downloads).toHaveLength(1);
  });

  test("never overwrites an existing font file while filling in the rest", async () => {
    const home = sandbox();
    const packageInfo = testPackage();
    const deps = fakeDeps(packageInfo);
    const adapter = createFontPackageAdapter(deps, packageInfo);
    const fontDirectory = join(home, "Library", "Fonts");
    mkdirSync(fontDirectory, { recursive: true });
    writeFileSync(join(fontDirectory, "TestFont-Regular.ttf"), "user font");

    await adapter.apply({}, context(home));

    expect(readFileSync(join(fontDirectory, "TestFont-Regular.ttf"), "utf8")).toBe("user font");
    expect(readFileSync(join(fontDirectory, "TestFont-Bold.ttf"), "utf8")).toBe(
      "font:TestFont-Bold.ttf"
    );
    expect(deps.downloads).toHaveLength(1);
  });

  test("reuses a complete shared font installation without writing a user copy", async () => {
    const home = sandbox();
    const shared = sandbox();
    const packageInfo = testPackage();
    const deps = fakeDeps(packageInfo);
    const adapter = createFontPackageAdapter(deps, packageInfo);
    const ctx = context(home, { sharedFontDirs: [shared] });
    for (const file of packageInfo.files) {
      mkdirSync(dirname(join(shared, file.target)), { recursive: true });
      writeFileSync(join(shared, file.target), "shared font");
    }

    expect(await adapter.inspect({}, ctx)).toEqual({ installed: true });
    await adapter.apply({}, ctx);

    expect(deps.downloads).toEqual([]);
    expect(existsSync(join(home, "Library", "Fonts"))).toBe(false);
  });

  test("rejects a checksum mismatch before writing any font", async () => {
    const home = sandbox();
    const packageInfo = testPackage({ sha256: "0".repeat(64) });
    const deps = fakeDeps(packageInfo);
    const adapter = createFontPackageAdapter(deps, packageInfo);

    await expect(adapter.apply({}, context(home))).rejects.toThrow(/Checksum mismatch/);
    expect(deps.runProcess).not.toHaveBeenCalled();
    expect(existsSync(join(home, "Library", "Fonts"))).toBe(false);
  });

  test("is scoped to macOS", async () => {
    const packageInfo = testPackage();
    const adapter = createFontPackageAdapter(fakeDeps(packageInfo), packageInfo);
    const ctx = context(sandbox(), { platform: "linux" });

    expect(await adapter.inspect({}, ctx)).toEqual({ installed: false });
    await expect(adapter.apply({}, ctx)).rejects.toThrow(/scoped to macOS/);
  });

  test("pins the verified official package names, faces, and digests", () => {
    const maple = FONT_PACKAGES["font-maple-mono-nf-cn"];
    expect(maple.asset).toBe("MapleMono-NF-CN-unhinted.zip");
    expect(maple.url).toContain("/v7.9/MapleMono-NF-CN-unhinted.zip");
    expect(maple.sha256).toBe(
      "ab88522932cf4015dffeaef6dedc59a22a5fefecdcc6e583d9fcd997da5b7cac"
    );
    expect(maple.files.map((file) => file.target)).toEqual([
      "MapleMono-NF-CN-Regular.ttf",
      "MapleMono-NF-CN-Bold.ttf",
      "MapleMono-NF-CN-Italic.ttf",
      "MapleMono-NF-CN-BoldItalic.ttf",
    ]);

    const monaspace = FONT_PACKAGES["font-monaspace"];
    expect(monaspace.asset).toBe("monaspace-static-v1.400.zip");
    expect(monaspace.url).toContain("/v1.400/monaspace-static-v1.400.zip");
    expect(monaspace.sha256).toBe(
      "ab66d71be751495f679727332a3345597943bd4d7beebca03f5cde04bf994de7"
    );
    expect(monaspace.files).toHaveLength(8);
    expect(monaspace.files[0]).toEqual({
      source: "Static Fonts/Monaspace Neon/MonaspaceNeon-Regular.otf",
      target: "MonaspaceNeon-Regular.otf",
    });
    expect(monaspace.files[7]).toEqual({
      source: "Static Fonts/Monaspace Argon/MonaspaceArgon-BoldItalic.otf",
      target: "MonaspaceArgon-BoldItalic.otf",
    });
  });
});

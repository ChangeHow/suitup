import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";

const INSTALL = join(import.meta.dirname, "..", "install.sh");
const HAS_EXPECT = spawnSync("sh", ["-c", "command -v expect"], { encoding: "utf8" }).status === 0;
const BUNDLED_NPM = join(dirname(process.execPath), "npm");
const NODE_PLATFORM = `${process.platform === "darwin" ? "darwin" : "linux"}-${
  process.arch === "arm64" ? "arm64" : "x64"
}`;
const NODE_ARCHIVE = `node-v26.13.1-${NODE_PLATFORM}.tar.gz`;
const sandboxes = [];

function write(path, body, mode = 0o644) {
  writeFileSync(path, body);
  chmodSync(path, mode);
}

function sh(body) {
  return `#!/bin/sh\n${body}\n`;
}

function buildFixture({ compatibleNode = true, badChecksum = false, failNpm = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "suitup-bootstrap-")));
  sandboxes.push(base);
  const home = join(base, "home");
  const tmp = join(base, "tmp");
  const bin = join(base, "bin");
  const fixtures = join(base, "fixtures");
  const build = join(base, "build", "suitup-main");
  for (const dir of [home, tmp, bin, fixtures, join(build, "src"), join(build, "setup", "dotfiles")]) {
    mkdirSync(dir, { recursive: true });
  }

  write(join(build, "package.json"), JSON.stringify({ name: "suitup", version: "2.0.0", type: "module" }));
  write(join(build, "package-lock.json"), JSON.stringify({
    name: "suitup",
    version: "2.0.0",
    lockfileVersion: 3,
    packages: { "": { name: "suitup", version: "2.0.0" } },
  }));
  write(join(build, ".npmrc"), "offline=true\n");
  write(join(build, "src", "cli-config.js"), readFileSync(join(dirname(INSTALL), "src", "cli-config.js"), "utf8"));
  write(join(build, "src", "cli.js"), `import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[3] === "--dry-run") {
  console.log("fixture preview", process.env.HOME);
}
`);
  write(join(build, "setup", "catalog.yaml"), "version: 1\n");
  execFileSync("tar", ["-czf", join(fixtures, "suitup.tar.gz"), "-C", join(base, "build"), "suitup-main"]);

  const nodeRuntime = join(base, "node-runtime");
  mkdirSync(join(nodeRuntime, "root", "bin"), { recursive: true });
  write(join(nodeRuntime, "root", "bin", "node"), sh(`case "$1" in
  -v) echo "v26.13.1" ;;
  -e) echo "2.0.0" ;;
  --input-type=module|*/src/cli.js) exec "${process.execPath}" "$@" ;;
  *) exit 0 ;;
esac`), 0o755);
  write(join(nodeRuntime, "root", "bin", "npm"), sh(`if [ "$1" = "-v" ]; then echo "11.0.0"; exit 0; fi
if [ "$1" = "config" ] && [ "$2" = "get" ]; then
  case "$3" in
    cache) echo "$npm_config_cache" ;;
    userconfig) echo "$npm_config_userconfig" ;;
    globalconfig) echo "$npm_config_globalconfig" ;;
  esac
  exit 0
fi
if [ "$1" = "ci" ]; then
  if [ -n "\${FAKE_NPM_LOG:-}" ]; then
    mkdir -p node_modules
    echo "$PWD" >> "$FAKE_NPM_LOG"
  else
    [ "$(command -v node)" = "\${0%/*}/node" ] || exit 1
    [ "$(node -v)" = "v26.13.1" ] || exit 1
    echo "fixture bundled npm"
  fi
  exit 0
fi
exit 0`), 0o755);
  execFileSync("tar", ["-czf", join(fixtures, "node.tar.gz"), "-C", nodeRuntime, "root"]);
  const digest = execFileSync("shasum", ["-a", "256", join(fixtures, "node.tar.gz")], { encoding: "utf8" })
    .trim()
    .split(/\s+/)[0];
  const checksum = badChecksum ? "0".repeat(64) : digest;
  write(join(fixtures, "SHASUMS256.txt"), `${checksum}  ${NODE_ARCHIVE}\n`);

  write(join(bin, "curl"), sh(`out=""
want_out=0
url=""
for a in "$@"; do
  if [ "$want_out" = 1 ]; then out="$a"; want_out=0; continue; fi
  case "$a" in
    --output) want_out=1 ;;
    -q|--fail|--show-error|--silent|--location) ;;
    *) url="$a" ;;
  esac
done
echo "$url" >> "$FAKE_CURL_LOG"
case "$url" in
  *SHASUMS256.txt) cp "$FAKE_FIXTURES/SHASUMS256.txt" "$out" ;;
  *node-v*.tar.gz) cp "$FAKE_FIXTURES/node.tar.gz" "$out" ;;
  *) cp "$FAKE_FIXTURES/suitup.tar.gz" "$out" ;;
esac`), 0o755);

  if (compatibleNode) {
    write(join(bin, "node"), sh(`case "$1" in
  -v) echo "v22.0.0" ;;
  -e) echo "2.0.0" ;;
  *) exit 0 ;;
esac`), 0o755);
    write(join(bin, "npm"), sh(`if [ "$1" = "-v" ]; then echo "10.0.0"; exit 0; fi
if [ "$1" = "config" ] && [ "$2" = "get" ]; then
  case "$3" in
    cache) echo "$npm_config_cache" ;;
    userconfig) echo "$npm_config_userconfig" ;;
    globalconfig) echo "$npm_config_globalconfig" ;;
  esac
  exit 0
fi
if [ "$1" = "ci" ]; then
  ${failNpm ? 'echo "npm failed" >&2; exit 1' : 'mkdir -p node_modules; echo "$PWD" >> "$FAKE_NPM_LOG"; exit 0'}
fi
exit 0`), 0o755);
  }

  const env = {
    HOME: home,
    TMPDIR: tmp,
    PATH: `${bin}:/usr/bin:/bin`,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    npm_config_cache: join(base, "npm-cache"),
    npm_config_userconfig: join(base, "npmrc"),
    npm_config_globalconfig: join(base, "npm-globalrc"),
    FAKE_FIXTURES: fixtures,
    FAKE_CURL_LOG: join(base, "curl.log"),
    FAKE_NPM_LOG: join(base, "npm.log"),
    SUITUP_ISOLATION_ROOT: base,
  };

  return { base, home, tmp, bin, fixtures, env };
}

function runPlain(fixture, args, { input = "" } = {}) {
  return spawnSync("bash", [INSTALL, ...args], {
    env: fixture.env,
    input,
    encoding: "utf8",
    timeout: 60_000,
  });
}

function runUnderExpect(fixture, args = ["setup"]) {
  const statusFile = join(fixture.base, "status");
  const envFile = join(fixture.base, "env.sh");
  writeFileSync(
    envFile,
    Object.entries(fixture.env)
      .map(([key, value]) => `export ${key}="${value}"`)
      .join("\n") + "\n"
  );
  const drive = join(fixture.base, "drive.exp");
  writeFileSync(
    drive,
    `set timeout 90
spawn /bin/sh -c ". \\"$env(ENV_FILE)\\"; bash \\"${INSTALL}\\" ${args.join(" ")}; echo install-exit=\\$? > \\"$env(STATUS_FILE)\\""
expect {
  -re {\\[Y/n\\] } { send "y\\r"; exp_continue }
  eof {}
  timeout { exit 2 }
}
`
  );

  const result = spawnSync("expect", ["-f", drive], {
    env: { ...process.env, ...fixture.env, PATH: process.env.PATH, ENV_FILE: envFile, STATUS_FILE: statusFile },
    encoding: "utf8",
    timeout: 120_000,
  });
  if (!existsSync(statusFile)) {
    throw new Error(`Bootstrap did not return an exit status:\n${result.stdout}\n${result.stderr}`);
  }
  const status = Number.parseInt(readFileSync(statusFile, "utf8").trim().split("=")[1], 10);
  return { ...result, status };
}

function exists(path) {
  return existsSync(path);
}

afterEach(() => {
  for (const path of sandboxes.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
});

describe("install.sh bootstrap", () => {
  test("has valid bash syntax and no package-manager bootstrap path", () => {
    execFileSync("bash", ["-n", INSTALL]);
    const content = readFileSync(INSTALL, "utf8");
    expect(content).not.toMatch(/brew install|fnm install|nix-env|^\s*sudo /m);
    expect(content).toContain("26.13.1");
    expect(content).toContain("node-v${NODE_VERSION}");
    expect(content).toContain(
      "https://github.com/${REPO_SLUG}/archive/refs/heads/${SUITUP_REF}.tar.gz"
    );
  });

  test.skipIf(!HAS_EXPECT)("piped bootstrap reviews an empty selection and Escape preserves the saved state", () => {
    const f = buildFixture();
    const state = join(f.env.XDG_STATE_HOME, "suitup", "state.json");
    const originalState = '{ "version": 1, "selectedIds": [] }\n';
    mkdirSync(dirname(state), { recursive: true });
    writeFileSync(state, originalState);
    const root = dirname(INSTALL);
    const build = join(f.base, "build", "suitup-main");
    execFileSync("cp", ["-R", join(root, "src"), join(root, "setup"), build]);
    execFileSync("cp", [join(root, "package.json"), join(root, "package-lock.json"), build]);
    execFileSync("tar", ["-czf", join(f.fixtures, "suitup.tar.gz"), "-C", join(f.base, "build"), "suitup-main"]);
    rmSync(join(f.bin, "node"));
    symlinkSync(process.execPath, join(f.bin, "node"));
    write(join(f.bin, "npm"), sh(`if [ "$1" = "-v" ]; then echo "10.0.0"; exit 0; fi
if [ "$1" = "config" ] && [ "$2" = "get" ]; then
  case "$3" in
    cache) echo "$npm_config_cache" ;;
    userconfig) echo "$npm_config_userconfig" ;;
    globalconfig) echo "$npm_config_globalconfig" ;;
  esac
  exit 0
fi
if [ "$1" = "ci" ]; then ln -s "${join(root, "node_modules")}" node_modules; exit 0; fi
exit 1`), 0o755);
    const drive = join(f.base, "real-cli.exp");
    writeFileSync(drive, `set timeout 30
spawn /bin/sh -c {stty rows 24 cols 80; cat "${INSTALL}" | bash -s -- setup}
expect {
  -re {ctrl-c cancel} {}

  timeout { exit 2 }
  eof { exit 3 }
}
set timeout 1
set ready 0
# Tab redraws the picker once it accepts keys, independent of color or available choices.
for {set attempt 0} {$attempt < 5 && !$ready} {incr attempt} {
  send "\\t"
  expect {
    -re {ctrl-c cancel} { set ready 1 }
    timeout {}
    eof { exit 7 }
  }
}
if {!$ready} { exit 8 }
send "\\r"
set timeout 30
expect {
  -re {No components selected\\.} { send "\\033" }
  timeout { exit 4 }
  eof { exit 5 }
}
expect {
  eof { set result [wait]; exit [lindex $result 3] }
  timeout { exit 6 }
}
`);
    const result = spawnSync("expect", ["-f", drive], {
      env: { ...f.env, CI: "true", TERM: "xterm-256color", NPM_CONFIG_USERCONFIG: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      encoding: "utf8", timeout: 45_000,
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain("Select the components");
    expect(result.stdout).toContain("\u001b[?1049h");
    expect(result.stdout).toContain("\u001b[?1049l");
    expect(result.stdout).toContain("No components selected.");
    expect(readFileSync(state, "utf8")).toBe(originalState);
    expect(existsSync(join(f.home, ".zshrc"))).toBe(false);
  }, 50_000);

  test("help and unknown commands do not download or write", () => {
    const f = buildFixture();
    const help = runPlain(f, ["help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("ghostty-theme");

    const unknown = runPlain(f, ["init"]);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain("unknown command");

    expect(() => readFileSync(f.env.FAKE_CURL_LOG, "utf8")).toThrow();
    expect(readdirSync(f.home)).toEqual([]);
  });

  test("setup without a TTY exits 2 before any download", () => {
    const f = buildFixture();
    const result = runPlain(f, ["setup"]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("interactive terminal");
    expect(() => readFileSync(f.env.FAKE_CURL_LOG, "utf8")).toThrow();
    expect(readdirSync(f.home)).toEqual([]);
  });

  test.skipIf(!HAS_EXPECT || !existsSync(BUNDLED_NPM))("previews with real npm and a symlinked temporary directory", () => {
    const f = buildFixture({ compatibleNode: false });
    symlinkSync(process.execPath, join(f.bin, "node"));
    symlinkSync(BUNDLED_NPM, join(f.bin, "npm"));
    const tmpAlias = join(f.base, "tmp-alias");
    symlinkSync(f.tmp, tmpAlias, "dir");
    f.env.TMPDIR = tmpAlias;

    const result = runUnderExpect(f, ["--dry-run"]);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(`fixture preview ${f.home}`);
    expect(result.stdout).not.toContain("Downloading Node.js");
    expect(readdirSync(f.home)).toEqual([]);
    expect(readdirSync(f.tmp)).toEqual([]);
  });

  test.skipIf(!HAS_EXPECT)("previews without system Node or npm using the verified temporary bundle", () => {
    const f = buildFixture({ compatibleNode: false });
    const systemPath = "/usr/bin:/bin";
    const tools = ["bash", "dirname", "env", "mktemp", "rm", "mkdir", "tar", "gzip", "uname", "awk", "cp", "shasum"];
    for (const tool of tools) {
      const path = execFileSync("/bin/sh", ["-c", 'command -v "$1"', "sh", tool], {
        env: { PATH: systemPath },
        encoding: "utf8",
      }).trim();
      symlinkSync(path, join(f.bin, tool));
    }
    f.env.PATH = f.bin;

    const result = runUnderExpect(f, ["setup", "--dry-run"]);

    expect(result.status, result.stdout).toBe(0);
    const checksum = result.stdout.indexOf("SHA-256 verified:");
    const npm = result.stdout.indexOf("fixture bundled npm");
    expect(checksum).toBeGreaterThan(-1);
    expect(npm).toBeGreaterThan(checksum);
    expect(result.stdout.slice(npm)).toContain(`fixture preview ${f.home}`);
    expect(readdirSync(f.home)).toEqual([]);
    expect(readdirSync(f.tmp)).toEqual([]);
  });

  test.skipIf(!HAS_EXPECT)("reuses a compatible Node and publishes an absolute, reusable launcher", () => {
    const f = buildFixture();
    const first = runUnderExpect(f);
    expect(first.status).toBe(0);

    const launcher = readFileSync(join(f.home, ".local", "bin", "suitup"), "utf8");
    expect(launcher).toContain("# suitup-managed launcher");
    expect(launcher).toContain(`exec "${join(f.bin, "node")}"`);
    expect(launcher).toContain(join(f.home, ".local", "share", "suitup", "app", "v2.0.0", "src", "cli.js"));
    expect(launcher).not.toContain('"$HOME"');
    expect(exists(join(f.home, ".local", "share", "suitup", "app", "v2.0.0", "node_modules"))).toBe(true);

    expect(readdirSync(f.home).sort()).toEqual([".local"]);
    expect(readFileSync(f.env.FAKE_NPM_LOG, "utf8").trim().split("\n")).toHaveLength(1);

    const second = runUnderExpect(f);
    expect(second.status).toBe(0);
    expect(readFileSync(f.env.FAKE_NPM_LOG, "utf8").trim().split("\n")).toHaveLength(1);
    expect(readdirSync(join(f.home, ".local", "share", "suitup", "app")).sort()).toEqual(["v2.0.0"]);
  });

  test.skipIf(!HAS_EXPECT)("removes failed app staging and writes no launcher", () => {
    const f = buildFixture({ failNpm: true });
    const result = runUnderExpect(f);

    expect(result.status).not.toBe(0);
    expect(() => readFileSync(join(f.home, ".local", "bin", "suitup"), "utf8")).toThrow();
    const appRoot = join(f.home, ".local", "share", "suitup", "app");
    expect(existsSync(appRoot)).toBe(true);
    expect(readdirSync(appRoot).filter((entry) => entry.startsWith(".staging"))).toEqual([]);
  });

  test.skipIf(!HAS_EXPECT)("refuses to clobber a launcher Suitup does not own", () => {
    const f = buildFixture();
    mkdirSync(join(f.home, ".local", "bin"), { recursive: true });
    write(join(f.home, ".local", "bin", "suitup"), "#!/bin/sh\necho mine\n", 0o755);

    const result = runUnderExpect(f);
    expect(result.status).toBe(1);
    expect(readFileSync(join(f.home, ".local", "bin", "suitup"), "utf8")).toBe(
      "#!/bin/sh\necho mine\n"
    );
    expect(() => readFileSync(f.env.FAKE_CURL_LOG, "utf8")).toThrow();
  });

  test.skipIf(!HAS_EXPECT)("installs and verifies the pinned official private Node LTS", () => {
    const f = buildFixture({ compatibleNode: false });
    const result = runUnderExpect(f);
    expect(result.status).toBe(0);

    const launcher = readFileSync(join(f.home, ".local", "bin", "suitup"), "utf8");
    expect(launcher).toContain(
      join(
        f.home,
        ".local",
        "share",
        "suitup",
        "runtime",
        `node-v26.13.1-${NODE_PLATFORM}`,
        "bin",
        "node"
      )
    );
    expect(
      exists(
        join(
          f.home,
          ".local",
          "share",
          "suitup",
          "runtime",
          `node-v26.13.1-${NODE_PLATFORM}`,
          "bin",
          "node"
        )
      )
    ).toBe(true);
  });

  test.skipIf(!HAS_EXPECT)("aborts on a private Node checksum mismatch before the app install", () => {
    const f = buildFixture({ compatibleNode: false, badChecksum: true });
    const result = runUnderExpect(f);

    expect(result.status).not.toBe(0);
    expect(() => readFileSync(join(f.home, ".local", "bin", "suitup"), "utf8")).toThrow();
    const downloads = readFileSync(f.env.FAKE_CURL_LOG, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean);
    expect(downloads.some((line) => line.includes("SHASUMS256.txt"))).toBe(true);
    expect(downloads.some((line) => line.includes("node-v26.13.1"))).toBe(true);
    expect(downloads.some((line) => line.includes("github.com"))).toBe(false);
  });
});

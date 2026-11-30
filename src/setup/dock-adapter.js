import { lstat, mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { runProcess } from "../steps/software/process.js";
import {
  DOCK_RELOAD_FAILED, macOSPreferenceGuide, macOSPreferenceOptions, readPreference, writePreference,
} from "./macos-preferences.js";
import { backupRoot } from "./state.js";

const DOMAIN = "com.apple.dock";
const DEFAULTS = "/usr/bin/defaults";
const PLUTIL = "/usr/bin/plutil";
const PREFERENCES = [
  { key: "persistent-apps", type: "array", value: "()", args: ["-array"] },
  { key: "persistent-others", type: "array", value: "()", args: ["-array"] },
  { key: "autohide", type: "boolean", value: "1", args: ["-bool", "true"] },
  { key: "show-recents", type: "boolean", value: "0", args: ["-bool", "false"] },
];

async function inspectPreferences(options, home) {
  const changes = [];
  let hasMissingPreference = false;
  for (const preference of PREFERENCES) {
    const { key, type, value } = preference;
    const current = await readPreference([DOMAIN], key, type, options);
    if (current === null) {
      changes.push(preference);
      hasMissingPreference = true;
      continue;
    }
    if (type === "array" ? !/^\([\s\S]*\)$/.test(current) : !/^[01]$/.test(current)) {
      throw new Error(`Could not interpret Dock preference "${key}".`);
    }
    if (current.replace(/\s/g, "") !== value) changes.push(preference);
  }

  if (hasMissingPreference) {
    // CFPreferences can report a missing key when it cannot load the stored
    // plist. A fresh profile may have no plist; an unreadable one is an error.
    const path = join(home, "Library", "Preferences", `${DOMAIN}.plist`);
    try {
      const info = await lstat(path).catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (info) {
        if (!info.isFile()) throw new Error("Not a regular file");
        await runProcess(PLUTIL, ["-lint", "-s", "--", path], options);
      }
    } catch {
      throw new Error("Could not validate the stored Dock preferences.");
    }
  }
  return changes;
}

async function saveBackup(context, options) {
  const root = backupRoot(context);
  let directory;
  try {
    const { stdout } = await runProcess(DEFAULTS, ["export", DOMAIN, "-"], options);
    if (!/<plist\b[^>]*>\s*<dict\s*\/?>/.test(stdout)) {
      throw new Error("Dock export did not contain a property-list dictionary");
    }
    await mkdir(root, { recursive: true, mode: 0o700 });
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    directory = await mkdtemp(join(root, `dock-${timestamp}-`));
    const path = join(directory, `${DOMAIN}.plist`);
    const file = await open(path, "wx", 0o600);
    try {
      await file.writeFile(stdout, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await runProcess(PLUTIL, ["-lint", "-s", "--", path], options);
    return path;
  } catch {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw new Error(`Could not save and verify the Dock backup in ${root}. No Dock preferences were changed.`);
  }
}

async function reloadDock(options) {
  const scope = ["-U", String(process.getuid()), "-x", "Dock"];
  try {
    await runProcess("/usr/bin/pkill", ["-TERM", ...scope], options);
  } catch (error) {
    if (error.exitCode !== 1 || error.stderr?.trim()) throw error;
    // A failed signal is harmless only if there's no user's Dock to reload.
    try {
      await runProcess("/usr/bin/pgrep", ["-q", ...scope], options);
    } catch (lookup) {
      if (lookup.exitCode === 1 && !lookup.stderr?.trim()) return;
      throw lookup;
    }
    throw error;
  }
}

export const dockAdapter = {
  async inspect(_entry, context) {
    let changes;
    try {
      changes = await inspectPreferences(macOSPreferenceOptions(context), context.home);
    } catch (error) {
      return {
        blocked: true,
        blockReason: error.message.replace(/\.$/, ""),
        details: [{ title: "Dock preferences", lines: [macOSPreferenceGuide("dock-config")] }],
      };
    }
    const configured = changes.length === 0;
    return {
      configured,
      preview: configured
        ? "No pins · auto-hide on · suggested and recent apps off"
        : "Clear pins · enable auto-hide · hide suggested and recent apps",
      details: [{
        title: "Dock preferences",
        lines: [
          "No pinned apps, folders, or documents. Auto-hide on; suggested and recent apps off.",
          "Finder, Trash, running apps, and items required by macOS or policy can still appear.",
          "Other Dock settings, apps, and files stay as they are.",
          configured
            ? "Already set. No backup or reload needed."
            : "Before changing anything, back up your Dock preferences; reload your Dock if running.",
        ],
      }],
    };
  },

  async apply(_row, context) {
    const options = macOSPreferenceOptions(context);
    const changes = await inspectPreferences(options, context.home);
    if (changes.length === 0) return;
    context.signal?.throwIfAborted();
    const backup = await saveBackup(context, options);
    context.signal?.throwIfAborted();
    context.log?.("stdout", `Dock preferences backup: ${backup}\n`);

    // Once started, finish the short write and verification sequence so
    // cancelling setup does not by itself leave only some keys changed.
    try {
      for (const { key, args } of changes) {
        try {
          await writePreference([DOMAIN], key, args, options);
        } catch {
          throw new Error(`Could not write Dock preference "${key}".`);
        }
      }
      const remaining = await inspectPreferences(options, context.home);
      if (remaining.length > 0) {
        throw new Error(`Dock preference "${remaining[0].key}" did not retain its new value.`);
      }
    } catch (error) {
      throw Object.assign(new Error(`${error.message} Changes may be partial.`), { backup });
    }

    try {
      await reloadDock(options);
    } catch {
      throw Object.assign(new Error(`${DOCK_RELOAD_FAILED}.`), { preferenceReason: DOCK_RELOAD_FAILED, backup });
    }
    return { backup };
  },
};

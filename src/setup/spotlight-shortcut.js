import { userInfo } from "node:os";
import { resolve } from "node:path";
import { runProcess } from "../steps/software/process.js";
import { macOSPreferenceGuide, MANAGED_PREFERENCE, OTHER_USER_PREFERENCE, SPOTLIGHT_RELOAD } from "./macos-preferences.js";

// Read the current user's live preferences again immediately before applying.
// Keep the property-list objects native so copies preserve their types and keys.
const SCRIPT = `
ObjC.import("Foundation");
ObjC.import("CoreFoundation");

function run(argv) {
  const domain = $("com.apple.symbolichotkeys");
  const key = $("AppleSymbolicHotKeys");
  const user = $.kCFPreferencesCurrentUser;
  const host = $.kCFPreferencesAnyHost;
  if ($.CFPreferencesAppValueIsForced(key, domain)) return "managed";

  // The JXA bridge describes CopyValue's result as a void pointer.
  // CopyMultiple returns a typed dictionary even when reading just one key.
  const preferences = $.CFPreferencesCopyMultiple($(["AppleSymbolicHotKeys"]), domain, user, host);
  if (ObjC.unwrap(preferences) == null) return "missing";
  const shortcuts = preferences.objectForKey(key);
  if (ObjC.unwrap(shortcuts) == null) return "missing";
  if ($.CFGetTypeID(shortcuts) !== $.CFDictionaryGetTypeID()) return "unrecognized";

  // 64 is Spotlight Search. Other shortcuts (including Finder search, 65) are untouched.
  const id = $("64");
  const spotlight = shortcuts.objectForKey(id);
  if (ObjC.unwrap(spotlight) == null) return "missing";
  if ($.CFGetTypeID(spotlight) !== $.CFDictionaryGetTypeID()) return "unrecognized";

  const enabledKey = $("enabled");
  const enabled = spotlight.objectForKey(enabledKey);
  if (ObjC.unwrap(enabled) == null) return "unrecognized";
  const type = $.CFGetTypeID(enabled);
  const isBoolean = type === $.CFBooleanGetTypeID();
  if (!isBoolean && type !== $.CFNumberGetTypeID()) return "unrecognized";
  const value = enabled.doubleValue;
  if (value === 0) return "disabled";
  if (value !== 1) return "unrecognized";
  if (argv[0] !== "disable") return "enabled";

  const updatedRecord = spotlight.mutableCopy;
  updatedRecord.setObjectForKey(
    isBoolean ? $.NSNumber.numberWithBool(false) : $.NSNumber.numberWithInt(0), enabledKey
  );
  const updatedShortcuts = shortcuts.mutableCopy;
  updatedShortcuts.setObjectForKey(updatedRecord, id);
  const updatedPreferences = $.NSDictionary.dictionaryWithObjectForKey(updatedShortcuts, key);
  $.CFPreferencesSetMultiple(updatedPreferences, $([]), domain, user, host);
  return $.CFPreferencesSynchronize(domain, user, host) ? "saved" : "save-failed";
}
`;

const PROBLEMS = {
  "other-user": OTHER_USER_PREFERENCE,
  managed: MANAGED_PREFERENCE,
  missing: "No saved Spotlight shortcut found",
  unrecognized: "Unexpected Spotlight preference format",
  inaccessible: "Could not read Spotlight preferences",
};

function preferenceError(status) {
  const preferenceReason = PROBLEMS[status] ?? PROBLEMS.inaccessible;
  return Object.assign(new Error(`${preferenceReason}.`), { preferenceReason });
}

export function createSpotlightShortcutAdapter({ run = runProcess, currentUser = userInfo } = {}) {
  function isCurrentUser({ platform, home }) {
    if (platform !== "darwin") return false;
    const user = currentUser();
    return user.uid > 0 && resolve(home) === resolve(user.homedir);
  }

  async function preference(operation) {
    const { stdout } = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, "--", operation]);
    return stdout.trim();
  }

  return {
    async inspect(_entry, context) {
      let status;
      try {
        status = isCurrentUser(context) ? await preference("inspect") : "other-user";
      } catch {
        status = "inaccessible";
      }
      if (status === "disabled") return { configured: true, preview: "Already disabled" };
      if (status !== "enabled") {
        const blockReason = PROBLEMS[status] ?? PROBLEMS.inaccessible;
        return {
          blocked: true,
          blockReason,
          details: [{ title: "Spotlight Search", lines: [macOSPreferenceGuide("spotlight-shortcut", blockReason)] }],
        };
      }
      return {
        preview: "Disable the Spotlight Search shortcut",
        details: [{
          title: "Spotlight Search",
          lines: [
            "Applies after all selected launchers are installed or reused.",
            "Spotlight Search and other shortcuts stay available. No launcher shortcut is assigned.",
            SPOTLIGHT_RELOAD,
          ],
        }],
      };
    },

    async apply(_row, context) {
      if (!isCurrentUser(context)) throw preferenceError("other-user");
      context.signal?.throwIfAborted();
      // Finish the read/write/verification once started, even if setup is interrupted.
      let status;
      try {
        status = await preference("disable");
      } catch {
        throw new Error("Could not update the Spotlight Search shortcut.");
      }
      if (status === "disabled") return;
      if (status !== "saved") {
        if (Object.hasOwn(PROBLEMS, status)) throw preferenceError(status);
        throw new Error("Could not save the Spotlight Search shortcut.");
      }
      let verified;
      try {
        // Verify in a fresh process, without relying on the writer's preference cache.
        verified = await preference("inspect");
      } catch {
        // Report a verification failure rather than claiming the setting was saved.
      }
      if (verified === "managed") throw preferenceError(verified);
      if (verified !== "disabled") throw new Error("Could not verify the saved Spotlight Search shortcut.");
      context.log?.("stdout", `Spotlight Search shortcut disabled. ${SPOTLIGHT_RELOAD}\n`);
      return { changed: true };
    },
  };
}

export const spotlightShortcutAdapter = createSpotlightShortcutAdapter();

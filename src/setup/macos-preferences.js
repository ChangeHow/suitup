import { runProcess } from "../steps/software/process.js";

const DEFAULTS = "/usr/bin/defaults";

const MANUAL_GUIDES = {
  "dock-config": "Remove pins with each item's Dock menu (Options → Remove from Dock). In System Settings → Desktop & Dock, turn on “Automatically hide and show the Dock” and turn off “Show suggested and recent apps in Dock”.",
  "cursor-size": "Enlarge the pointer with the slider in System Settings → Accessibility → Display → Pointer size.",
  "trackpad-tap-to-click": "Open System Settings → Trackpad → Point & Click and turn on Tap to click.",
  "trackpad-three-finger-drag": "Open System Settings → Accessibility → Pointer Control → Trackpad Options. Enable dragging and choose Three Finger Drag.",
  "spotlight-shortcut": "Open System Settings → Keyboard → Keyboard Shortcuts → Spotlight and uncheck Show Spotlight search.",
};

export const MANAGED_PREFERENCE = "Managed by macOS policy";
export const OTHER_USER_PREFERENCE = "Only available for the current macOS user";
export const DOCK_RELOAD_FAILED = "Dock preferences were saved, but the Dock did not reload";
export const SPOTLIGHT_RELOAD = "Sign out and back in for macOS to reload the shortcut.";

/** Only these built-in System choices are best-effort preferences. */
export function macOSPreferenceGuide(id, reason) {
  if (!Object.hasOwn(MANUAL_GUIDES, id)) return null;
  if (reason === MANAGED_PREFERENCE) return "Ask your Mac administrator about the policy.";
  if (reason === DOCK_RELOAD_FAILED) return "Sign out and back in to refresh the Dock.";
  if (reason === OTHER_USER_PREFERENCE) {
    return `Sign in to the macOS account you want to change first. ${MANUAL_GUIDES[id]}`;
  }
  return MANUAL_GUIDES[id];
}

export function macOSPreferenceOptions({ home, env, platform }) {
  if (platform !== "darwin") throw new Error("This preference is available only on macOS.");
  return { env: { ...env, HOME: home, LC_ALL: "C" } };
}

function preferenceArgs(action, scope, key) {
  return [...scope.slice(0, -1), action, scope.at(-1), key];
}

export async function readPreference(scope, key, type, options) {
  const result = await readTypedPreference(scope, key, [type], options);
  return result?.value ?? null;
}

export async function readTypedPreference(scope, key, types, options) {
  let actualType;
  try {
    const result = await runProcess(DEFAULTS, preferenceArgs("read-type", scope, key), options);
    actualType = result.stdout.trim();
  } catch (error) {
    // Distinguish a missing key from other failures with the same exit code.
    const suffix = `, ${key}) does not exist`;
    const diagnostic = error.stderr?.trim().split("\n").at(-1);
    if (error.exitCode === 1 && diagnostic?.startsWith("The domain/default pair of (") &&
        diagnostic.endsWith(suffix)) {
      return null;
    }
    throw new Error(`Could not read preference "${key}".`);
  }
  const type = types.find((candidate) => actualType === `Type is ${candidate}`);
  if (!type) {
    throw new Error(`Preference "${key}" has an unexpected type (expected ${types.join(" or ")}).`);
  }

  try {
    const result = await runProcess(DEFAULTS, preferenceArgs("read", scope, key), options);
    return { type, value: result.stdout.trim() };
  } catch {
    throw new Error(`Could not read preference "${key}".`);
  }
}

export function writePreference(scope, key, args, options) {
  return runProcess(DEFAULTS, [...preferenceArgs("write", scope, key), ...args], options);
}

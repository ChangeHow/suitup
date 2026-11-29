import { runProcess } from "../steps/software/process.js";

const DEFAULTS = "/usr/bin/defaults";

export function macOSPreferenceOptions({ home, env, platform }) {
  if (platform !== "darwin") throw new Error("This preference is available only on macOS.");
  return { env: { ...env, HOME: home, LC_ALL: "C" } };
}

function preferenceArgs(action, scope, key) {
  return [...scope.slice(0, -1), action, scope.at(-1), key];
}

export async function readPreference(scope, key, type, options) {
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
  if (actualType !== `Type is ${type}`) {
    throw new Error(`Preference "${key}" has an unexpected type (expected ${type}).`);
  }

  try {
    const result = await runProcess(DEFAULTS, preferenceArgs("read", scope, key), options);
    return result.stdout.trim();
  } catch {
    throw new Error(`Could not read preference "${key}".`);
  }
}

export function writePreference(scope, key, args, options) {
  return runProcess(DEFAULTS, [...preferenceArgs("write", scope, key), ...args], options);
}

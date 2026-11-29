import { macOSPreferenceOptions, readPreference, writePreference } from "./macos-preferences.js";

const POINTER_SETTINGS = "System Settings → Accessibility → Display → Pointer size";
const TRACKPAD_SETTINGS = "System Settings → Trackpad → Point & Click";
const DRAG_SETTINGS = "System Settings → Accessibility → Pointer Control → Trackpad Options";
const TRACKPAD_SCOPES = [
  ["com.apple.AppleMultitouchTrackpad"],
  ["com.apple.driver.AppleBluetoothMultitouch.trackpad"],
];
const CURRENT_HOST_GLOBAL = ["-currentHost", "NSGlobalDomain"];

function preference(scope, key, type, args, matches) {
  return { scope, key, type, args, matches };
}

async function pendingPreferences(preferences, options) {
  const pending = [];
  for (const item of preferences) {
    const current = await readPreference(item.scope, item.key, item.type, options);
    if (!item.matches(current)) pending.push(item);
  }
  return pending;
}

function inputAdapter({ preferences, preview, settings, notes = [], lane }) {
  return {
    lane,
    async inspect(_entry, context) {
      const options = macOSPreferenceOptions(context);
      let configured = false;
      let readNote = "";
      try {
        configured = (await pendingPreferences(preferences, options)).length === 0;
      } catch (error) {
        readNote = `${error.message} If it remains unavailable, adjust it in ${settings}.`;
      }
      return {
        configured,
        preview: configured ? `Already set: ${preview}` : preview,
        details: [{
          title: "Current-user preferences",
          lines: [
            ...notes,
            "Sign out and back in if the change isn't reflected. Suitup checks the stored preferences.",
            ...(readNote ? [readNote] : []),
          ],
        }],
      };
    },

    async apply(_row, context) {
      const options = macOSPreferenceOptions(context);
      let written = 0;
      try {
        const pending = await pendingPreferences(preferences, options);
        for (const item of pending) {
          context.signal?.throwIfAborted();
          await writePreference(item.scope, item.key, item.args, options);
          written += 1;
        }
        if (pending.length > 0) {
          const remaining = await pendingPreferences(preferences, options);
          if (remaining.length) throw new Error(`Preference "${remaining[0].key}" was not saved.`);
        }
      } catch (error) {
        const partial = written && preferences.length > 1 ? " Some trackpad settings may have changed." : "";
        throw new Error(`Could not apply and verify ${preview.toLowerCase()}.${partial} Adjust it in ${settings}.`, {
          cause: error,
        });
      }
    },
  };
}

export const cursorSizeAdapter = inputAdapter({
  preferences: [
    preference(["com.apple.universalaccess"], "mouseDriverCursorSize", "float", ["-float", "2.85"],
      (current) => current !== null && Math.abs(Number(current) - 2.85) < 0.01),
  ],
  preview: "Pointer size: 2.85×",
  settings: POINTER_SETTINGS,
});

export const tapToClickAdapter = inputAdapter({
  preferences: [
    ...TRACKPAD_SCOPES.map((scope) => preference(scope, "Clicking", "integer", ["-int", "1"], (current) => current === "1")),
    preference(CURRENT_HOST_GLOBAL, "com.apple.mouse.tapBehavior", "integer", ["-int", "1"], (current) => current === "1"),
  ],
  preview: "Tap to click: on",
  settings: TRACKPAD_SETTINGS,
  lane: "macos-trackpad",
});

export const threeFingerDragAdapter = inputAdapter({
  preferences: [
    ...TRACKPAD_SCOPES.map((scope) => preference(scope, "TrackpadThreeFingerDrag", "boolean", ["-bool", "true"], (current) => current === "1")),
    preference(CURRENT_HOST_GLOBAL, "com.apple.trackpad.threeFingerDragGesture", "boolean", ["-bool", "true"], (current) => current === "1"),
  ],
  preview: "Three-finger drag: on",
  settings: DRAG_SETTINGS,
  notes: [
    "Existing three-finger gestures and dragging settings are kept; they can conflict with dragging.",
  ],
  lane: "macos-trackpad",
});

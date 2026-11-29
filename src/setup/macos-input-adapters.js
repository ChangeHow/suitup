import { macOSPreferenceOptions, readTypedPreference, writePreference } from "./macos-preferences.js";

const POINTER_SETTINGS = "System Settings → Accessibility → Display → Pointer size";
const TRACKPAD_SETTINGS = "System Settings → Trackpad → Point & Click";
const DRAG_SETTINGS = "System Settings → Accessibility → Pointer Control → Trackpad Options";
const TRACKPAD_SCOPES = [
  ["com.apple.AppleMultitouchTrackpad"],
  ["com.apple.driver.AppleBluetoothMultitouch.trackpad"],
];
const CURRENT_HOST_GLOBAL = ["-currentHost", "NSGlobalDomain"];

function preference(scope, key, types, matches) {
  return { scope, key, types, matches };
}

async function pendingPreferences(preferences, options) {
  const pending = [];
  for (const item of preferences) {
    const types = Object.keys(item.types);
    const current = await readTypedPreference(item.scope, item.key, types, options);
    if (!item.matches(current?.value ?? null)) {
      pending.push({ ...item, args: item.types[current?.type ?? types[0]] });
    }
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
    preference(["com.apple.universalaccess"], "mouseDriverCursorSize", { float: ["-float", "2.85"] },
      (current) => current !== null && Math.abs(Number(current) - 2.85) < 0.01),
  ],
  preview: "Pointer size: 2.85×",
  settings: POINTER_SETTINGS,
});

// macOS versions and existing setups use both types for tap-to-click.
// Keep the stored type when changing it, and use integers for absent keys.
const TAP_TO_CLICK = { integer: ["-int", "1"], boolean: ["-bool", "true"] };
const THREE_FINGER_DRAG = { boolean: ["-bool", "true"] };
const isEnabled = (current) => current === "1";

export const tapToClickAdapter = inputAdapter({
  preferences: [
    ...TRACKPAD_SCOPES.map((scope) => preference(scope, "Clicking", TAP_TO_CLICK, isEnabled)),
    preference(CURRENT_HOST_GLOBAL, "com.apple.mouse.tapBehavior", TAP_TO_CLICK, isEnabled),
  ],
  preview: "Tap to click: on",
  settings: TRACKPAD_SETTINGS,
  lane: "macos-trackpad",
});

export const threeFingerDragAdapter = inputAdapter({
  preferences: [
    ...TRACKPAD_SCOPES.map((scope) => preference(scope, "TrackpadThreeFingerDrag", THREE_FINGER_DRAG, isEnabled)),
    preference(CURRENT_HOST_GLOBAL, "com.apple.trackpad.threeFingerDragGesture", THREE_FINGER_DRAG, isEnabled),
  ],
  preview: "Three-finger drag: on",
  settings: DRAG_SETTINGS,
  notes: [
    "Existing three-finger gestures and dragging settings are kept; they can conflict with dragging.",
  ],
  lane: "macos-trackpad",
});

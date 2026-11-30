import { createEngine } from "./engine.js";
import { dockAdapter } from "./dock-adapter.js";
import { ghosttyAdapters } from "./ghostty-adapters.js";
import { loadCatalog } from "./catalog.js";
import { extensionFilesAdapter } from "./extension-files.js";
import { cursorSizeAdapter, tapToClickAdapter, threeFingerDragAdapter } from "./macos-input-adapters.js";
import { spotlightShortcutAdapter } from "./spotlight-shortcut.js";
import { vimAdapters } from "../../setup/dotfiles/vim/init.js";
import { managedZshFiles, restoreZshStartup, zshAdapters } from "../../setup/dotfiles/zsh/init.js";
import * as ui from "./stages/session.js";

/**
 * Build the real engine and UI wiring for the public CLI.
 *
 * Loaded only after the interactive TTY check.
 */
export function createSetupRuntime({ context, extension = null }) {
  const engine = createEngine({
    context,
    adapters: {
      ...zshAdapters,
      ...ghosttyAdapters,
      ...vimAdapters,
      "dock-config": dockAdapter,
      "cursor-size": cursorSizeAdapter,
      "trackpad-tap-to-click": tapToClickAdapter,
      "trackpad-three-finger-drag": threeFingerDragAdapter,
      "spotlight-shortcut": spotlightShortcutAdapter,
      "extension-files": extensionFilesAdapter,
    },
  });

  return {
    engine,
    catalog: extension
      ? loadCatalog({ platform: context.platform, arch: context.arch, extension })
      : undefined,
    ui,
    managedZshFiles,
    restoreZshStartup,
  };
}

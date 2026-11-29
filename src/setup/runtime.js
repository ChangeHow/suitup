import { spawnSync } from "node:child_process";
import { createEngine } from "./engine.js";
import { dockAdapter } from "./dock-adapter.js";
import { ghosttyAdapters } from "./ghostty-adapters.js";
import { loadCatalog } from "./catalog.js";
import { extensionFilesAdapter } from "./extension-files.js";
import { cursorSizeAdapter, tapToClickAdapter, threeFingerDragAdapter } from "./macos-input-adapters.js";
import { spotlightShortcutAdapter } from "./spotlight-shortcut.js";
import {
  managedZshFiles,
  p10kConfigureResource,
  zshAdapters,
} from "../../setup/dotfiles/zsh/init.js";
import * as ui from "./stages/session.js";

function p10kInvocation(resource) {
  if (
    !resource ||
    typeof resource.command !== "string" ||
    !Array.isArray(resource.args)
  ) {
    throw new Error("Powerlevel10k has no runnable configure resource for this shell.");
  }

  return {
    command: resource.command,
    args: [...resource.args],
    env: resource.env,
    cwd: resource.cwd,
  };
}

async function runP10kWizard({ resource }) {
  const invocation = p10kInvocation(resource);
  const result = spawnSync(invocation.command, invocation.args, {
    stdio: "inherit",
    cwd: invocation.cwd,
    env: { ...process.env, ...(invocation.env ?? {}) },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${invocation.command} exited with status ${result.status}`);
  }
  return result;
}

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
    p10kConfigureResource,
    runP10kWizard,
  };
}

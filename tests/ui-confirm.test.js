import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";
import { chooseSetup, confirmAction } from "../src/setup/stages/session.js";
import { ChoiceView, ConfirmView } from "../src/setup/stages/options/reentry-view.js";
import { theme } from "../src/setup/shared/theme.js";
import { ghosttyThemePath } from "../src/setup/ghostty-theme.js";
import { runGhosttyTheme } from "../src/setup/theme-command.js";
import { visibleScreen } from "./helpers.js";

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (predicate(node)) return node;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findElement(child, predicate);
    if (found) return found;
  }
  return null;
}

function plain(value) {
  return String(value).replace(/\u001b\[[0-9;]*m/g, "");
}

function ttyStreams(columns = 80, rows = 24) {
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  return { stdin, stdout };
}

function sendAfter(stdin, input, delay) {
  setTimeout(() => stdin.write(input), delay);
}

const catalog = {
  entries: [
    {
      id: "ghostty-app",
      label: "Ghostty App",
      description: "app",
      group: "ghostty",
      defaultOnFresh: true,
      order: 0,
    },
  ],
  groups: [{ id: "ghostty", label: "Ghostty", selectable: false, order: 0 }],
};

describe("confirmation screen", () => {
  test("re-entry titles and descriptions share the content column at 80 and 100", () => {
    for (const columns of [80, 100]) {
      const props = {
        title: "Suitup",
        subtitle: "Suitup-managed configuration found.",
        choices: [
          { id: "previous", label: "Previous selections", description: "Review the last saved selection." },
          { id: "reselect", label: "Reselect", description: "Choose setup components again." },
        ],
        focusIndex: 0,
        columns,
      };
      const tree = ChoiceView(props);
      const row = findElement(tree, (element) => element.key === "previous");
      const [primary, secondary] = row.props.children;
      const output = plain(
        renderToString(createElement(ChoiceView, props), { columns })
      );
      const lines = output.split("\n");
      const titleLine = lines.find((line) => line.includes("Previous selections"));
      const descLine = lines.find((line) => line.includes("Review the last saved selection."));

      expect(row.props.backgroundColor).toBe(theme.focus);
      expect(primary.props.color).toBe(theme.focusText);
      expect(secondary.props.color).toBe(theme.focusMuted);
      expect(titleLine.indexOf("Previous selections")).toBe(2);
      expect(descLine.indexOf("Review the last saved selection.")).toBe(2);
    }
  });

  test("fits the full Ghostty preset at 80x24 and shows write/cancel choices", () => {
    const preset = Array.from({ length: 22 }, (_, index) => `palette = ${index}=#ffffff`);
    const output = renderToString(
      createElement(ConfirmView, {
        title: "Ghostty theme",
        description: [
          "Preset: suitup",
          "Path: ~/.config/ghostty/themes/suitup",
          "",
          "Suitup writes only the theme file.",
          "--- themes/suitup ---",
          ...preset,
        ],
        confirmLabel: "Write theme",
        columns: 80,
        rows: 24,
      }),
      { columns: 80 }
    );

    expect(output.split("\n").length).toBeLessThanOrEqual(24);
    expect(output).toContain("Ghostty theme");
    expect(output).toContain("Preset: suitup");
    expect(output).toContain("palette = 21=#ffffff");
    expect(output).toContain("Cancel");
    expect(output).toContain("Write theme");
  });

  test("choosing the confirm label returns true", async () => {
    const { stdin, stdout } = ttyStreams();
    sendAfter(stdin, "\u001b[B", 100);
    sendAfter(stdin, "\r", 200);

    expect(
      await confirmAction({
        title: "Ghostty theme",
        description: "Write it?",
        confirmLabel: "Write theme",
        stdin,
        stdout,
      })
    ).toBe(true);
  });

  test("ctrl+n and ctrl+p move the confirm focus like down and up", async () => {
    const confirm = async (keys) => {
      const { stdin, stdout } = ttyStreams();
      keys.forEach((key, index) => sendAfter(stdin, key, 100 + index * 100));
      return confirmAction({
        title: "Ghostty theme",
        description: "Write it?",
        confirmLabel: "Write theme",
        stdin,
        stdout,
      });
    };

    expect(await confirm(["\u000e", "\r"])).toBe(true);
    expect(await confirm(["\u000e", "\u0010", "\r"])).toBe(false);
  });

  test("Clean & Install shows files, backup, and restore before returning clean", async () => {
    const { stdin, stdout } = ttyStreams();
    let text = "";
    stdout.on("data", (chunk) => {
      text += chunk;
    });
    sendAfter(stdin, "\u001b[B", 100);
    sendAfter(stdin, "\r", 200);
    sendAfter(stdin, "\u001b[B", 300);
    sendAfter(stdin, "\r", 400);
    sendAfter(stdin, "\r", 500);

    const result = await chooseSetup({
      catalog,
      previous: null,
      hasManagedFiles: {
        files: ["~/.config/zsh/shared/tools.zsh"],
        backupDirectory: "~/.local/state/suitup/backups/run-1",
      },
      stdin,
      stdout,
    });

    expect(result).toEqual({ selectedIds: ["ghostty-app"], clean: true });
    expect(text).toContain("~/.config/zsh/shared/tools.zsh");
    expect(text).toContain("Backup: ~/.local/state/suitup/backups/run-1");
    expect(text).toContain("Restore: ~/.local/state/suitup/backups/run-1");
  });

  test("re-entry Previous selections returns the saved ids without reopening the picker", async () => {
    const { stdin, stdout } = ttyStreams();
    sendAfter(stdin, "\r", 100);

    const result = await chooseSetup({
      catalog,
      previous: { selectedIds: ["ghostty-app"] },
      hasManagedFiles: { files: ["~/.config/zsh/core/env.zsh"] },
      stdin,
      stdout,
    });

    expect(result).toEqual({ selectedIds: ["ghostty-app"], clean: false });
  });

  test("ctrl+n and ctrl+p move the re-entry focus before selecting", async () => {
    const { stdin, stdout } = ttyStreams();
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const frame = () => visibleScreen(text, 80, 24).join("\n");
    const pending = chooseSetup({
      catalog,
      previous: { selectedIds: ["ghostty-app"] },
      hasManagedFiles: { files: ["~/.config/zsh/core/env.zsh"] },
      stdin,
      stdout,
    });
    sendAfter(stdin, "\u000e", 100);
    sendAfter(stdin, "\u000e", 200);
    sendAfter(stdin, "\u0010", 300);
    sendAfter(stdin, "\r", 400);
    try {
      await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    } finally {
      stdin.write("\u0003");
    }
    await expect(pending).resolves.toBeNull();
  });

  // A complete first setup under a long sandbox path: 13 owned files whose full
  // paths wrap, which is what overflows the confirmation at 80x24.
  const LONG_HOME =
    "/var/folders/w3/wdx0702n4sn_82k5nhwz_rww0000gn/T/opencode/suitup-acceptance/runs/20261129-032246-clean_install_cancel_80x24.sandbox/home";
  const OWNED_TARGETS = [
    ".zshrc",
    ".zprofile",
    ".zshenv",
    ".config/zsh/shared/tools/_loader.zsh",
    ".config/zsh/shared/tools/fzf.zsh",
    ".config/zsh/shared/tools/runtime.zsh",
    ".config/zsh/shared/tools/atuin.zsh",
    ".config/zsh/shared/tools/bun.zsh",
    ".config/zsh/shared/completion.zsh",
    ".config/zsh/shared/highlighting.zsh",
    ".config/zsh/shared/prompt.zsh",
    ".config/zsh/shared/plugin-manager.zsh",
    ".config/zsh/shared/aliases.zsh",
  ];
  const TARGET_NAMES = [
    ".zshrc",
    ".zprofile",
    ".zshenv",
    "_loader.zsh",
    "fzf.zsh",
    "runtime.zsh",
    "atuin.zsh",
    "bun.zsh",
    "completion.zsh",
    "highlighting.zsh",
    "prompt.zsh",
    "plugin-manager.zsh",
    "aliases.zsh",
  ];
  const DISCLOSURE = "These files will be backed up and removed; selected items are rebuilt.";

  /**
   * Open the real Clean & Install confirmation and report what a terminal of
   * the given size shows right now, rather than everything ever written.
   */
  async function openCleanConfirm(columns, rows) {
    const { stdin, stdout } = ttyStreams(columns, rows);
    const chunks = [];
    stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), columns, rows).join("\n");
    const press = async (input) => {
      stdin.write(input);
      await new Promise((resolve) => setTimeout(resolve, 40));
    };
    const pending = chooseSetup({
      catalog,
      previous: { selectedIds: ["ghostty-app"] },
      hasManagedFiles: {
        files: OWNED_TARGETS.map((target) => `${LONG_HOME}/${target}`),
        backupDirectory: `${LONG_HOME}/.local/state/suitup/backups/2026-11-28T19-21-47-333Z`,
      },
      stdin,
      stdout,
    });
    await vi.waitFor(() => expect(frame()).toContain("Suitup-managed configuration found"));
    await press("\u001b[B\u001b[B");
    await press("\r");
    await vi.waitFor(() => expect(frame()).toContain("selected items are rebuilt"));

    return {
      frame,
      press,
      pending,
      /** Confirm the dialog and continue past the selection screen. */
      async confirm() {
        await press("\u001b[B");
        await press("\r");
        await vi.waitFor(() => expect(frame()).toContain("Select what Suitup should install"));
        await press("\r");
        return pending;
      },
    };
  }

  test("pages a long target list at 80x24 while title, disclosure, actions and keys stay visible", async () => {
    const dialog = await openCleanConfirm(80, 24);
    const first = dialog.frame();

    // The dialog owns the screen from the top: no re-entry menu is left above it.
    expect(first.split("\n")[0]).toBe("  Clean & Install");
    expect(first).toContain(DISCLOSURE);
    expect(first).toContain("The backup is restored if the rebuild or install fails.");
    expect(first).toContain("This cannot be undone without that backup.");
    expect(first).toContain(".zshrc .zprofile .zshenv");
    expect(first).not.toContain("Restore:");
    expect(first).toMatch(/… \d+ more lines below {2}· {2}tab\/shift\+tab scroll/);
    expect(first).toContain("Cancel   Clean & Install");
    expect(first).toContain("esc cancel");

    await dialog.press("\t");
    await vi.waitFor(() => expect(dialog.frame()).toContain("Restore:"));
    const last = dialog.frame();
    expect(last.split("\n")[0]).toBe("  Clean & Install");
    expect(last).toContain(DISCLOSURE);
    expect(last).toMatch(/… \d+ lines above {2}· {2}tab\/shift\+tab scroll/);
    expect(last).not.toContain("more lines below");
    expect(last).toContain("Cancel   Clean & Install");
    expect(last).toContain("esc cancel");

    // Every target is reachable, and paging back up returns to the first page.
    for (const name of TARGET_NAMES) expect(`${first}\n${last}`).toContain(name);
    await dialog.press("\u001b[Z");
    await vi.waitFor(() => expect(dialog.frame()).toContain("more lines below"));

    await expect(dialog.confirm()).resolves.toEqual({ selectedIds: ["ghostty-app"], clean: true });
  }, 15_000);

  test("shows the whole list without paging at 100x32 from the top of the screen", async () => {
    const dialog = await openCleanConfirm(100, 32);
    const frame = dialog.frame();

    expect(frame.split("\n")[0]).toBe("  Clean & Install");
    expect(frame).toContain(DISCLOSURE);
    for (const name of TARGET_NAMES) expect(frame).toContain(name);
    expect(frame).toContain("Backup:");
    expect(frame).toContain("Restore:");
    expect(frame).toContain("Cancel   Clean & Install");
    expect(frame).toContain("ctrl-c cancel");
    expect(frame).not.toContain("tab/shift+tab scroll");

    await expect(dialog.confirm()).resolves.toEqual({ selectedIds: ["ghostty-app"], clean: true });
  }, 15_000);

  test("paging leaves the focused action alone: enter after tab still cancels", async () => {
    const dialog = await openCleanConfirm(80, 24);

    await dialog.press("\t");
    await vi.waitFor(() => expect(dialog.frame()).toContain("Restore:"));
    await dialog.press("\r");
    await vi.waitFor(() => expect(dialog.frame()).toContain("Suitup-managed configuration found"));
    await dialog.press("\u0003");

    await expect(dialog.pending).resolves.toBeNull();
  }, 15_000);

  test("Ghostty theme shows preset colours above the paged raw preset at 80x24", async () => {
    const home = await mkdtemp(join(tmpdir(), "suitup-confirm-"));
    try {
      const { stdin, stdout } = ttyStreams(80, 24);
      const chunks = [];
      stdout.on("data", (chunk) => chunks.push(chunk));
      const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
      const press = async (input) => {
        stdin.write(input);
        await new Promise((resolve) => setTimeout(resolve, 40));
      };
      const context = { home, env: {}, platform: "darwin", arch: "arm64" };

      const result = runGhosttyTheme({ context, confirmAction, stdin, stdout });
      await vi.waitFor(() => expect(frame()).toContain("Write theme"));

      const first = frame();
      const firstLines = first.split("\n");
      expect(firstLines[0]).toBe("  Ghostty theme");
      expect(first).toContain("Preset: suitup");
      expect(first).toContain("Path: ~/.config/ghostty/themes/suitup");
      expect(first).toContain("Suitup will write only this theme file. It will not change your Ghostty");
      expect(first).toContain("behavior config, launch Ghostty, or alter saved setup choices.");
      // The preview and the raw preset share the same two-column inset.
      expect(firstLines.find((line) => line.includes("Appearance preview")).indexOf("Appearance preview")).toBe(2);
      expect(first).toContain("Suitup preset  Aa Bb Cc 123");
      expect(first).toContain("Selected text");
      expect(first).toContain("Split divider");
      expect(first).toContain("Palette");
      expect(first).toContain("--- themes/suitup ---");
      expect(first).toContain("# Generated by suitup (ghostty theme preset: suitup)");
      expect(first).toMatch(/background = #[0-9a-f]{6}/i);
      expect(first).not.toMatch(/palette = 0=#[0-9a-f]{6}/i);
      expect(first).not.toMatch(/palette = 15=#[0-9a-f]{6}/i);
      expect(first).toMatch(/… \d+ more lines below {2}· {2}tab\/shift\+tab scroll/);
      expect(first).toContain("Cancel   Write theme");
      expect(first).toContain("esc cancel");

      for (let page = 0; page < 4 && frame().includes("more lines below"); page += 1) {
        await press("\t");
      }
      await vi.waitFor(() => expect(frame()).not.toContain("more lines below"));
      const last = frame();
      expect(last.split("\n")[0]).toBe("  Ghostty theme");
      expect(last).toContain("Appearance preview");
      expect(last).toContain("Palette");
      expect(last).toContain("Path: ~/.config/ghostty/themes/suitup");
      expect(last).toContain("Suitup will write only this theme file.");
      expect(last).toMatch(/palette = 15=#[0-9a-f]{6}/i);
      expect(last).toContain("----------------------");
      expect(last).toContain("Cancel   Write theme");

      // Esc still only cancels: nothing is written.
      await press("\u001b");
      await expect(result).resolves.toEqual({ status: "cancelled" });
      await expect(readFile(ghosttyThemePath(context), "utf8")).rejects.toThrow();
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }, 15_000);
});

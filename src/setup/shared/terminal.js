import { createElement } from "react";
import { render } from "ink";

const ENTER_ALTERNATE_SCREEN = "\u001b[?1049h";
const CURSOR_HOME = "\u001b[H";

/**
 * Hand Ink a view of `stdout` that moves the cursor to the top-left each time
 * the alternate screen is entered.
 *
 * Switching buffers keeps the cursor wherever the primary screen left it
 * (xterm and Ghostty both copy it), and Ink draws its first frame at the
 * cursor. Without this, the session would start wherever earlier output
 * stopped, such as mid-pane after the curl installer's own messages, and every
 * later frame would inherit that origin. Only the cursor moves: the saved
 * primary cursor is untouched, so leaving the alternate screen still restores
 * the earlier output and the summary follows it.
 */
export function topLeftAlternateScreen(stdout) {
  const methods = new Map();
  const write = (chunk, ...rest) =>
    stdout.write(
      typeof chunk === "string"
        ? chunk.replaceAll(ENTER_ALTERNATE_SCREEN, ENTER_ALTERNATE_SCREEN + CURSOR_HOME)
        : chunk,
      ...rest
    );

  return new Proxy(stdout, {
    get(target, key) {
      if (key === "write") return write;
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      if (!methods.has(key)) methods.set(key, value.bind(target));
      return methods.get(key);
    },
  });
}

/**
 * Mount one Ink application and wait until it exits. `onDone` is supplied by
 * the caller and unmounts the app after storing the result.
 */
export function runInk(Component, props, { stdin, stdout, alternateScreen = false } = {}) {
  return new Promise((resolve, reject) => {
    let instance;
    let result;
    let settled = false;

    const done = (value) => {
      if (settled) return;
      settled = true;
      result = value;
      instance?.unmount();
    };

    try {
      instance = render(createElement(Component, { ...props, onDone: done }), {
        stdin,
        stdout: alternateScreen ? topLeftAlternateScreen(stdout) : stdout,
        // Suitup has already checked the controlling terminal at the CLI entry.
        interactive: true,
        exitOnCtrlC: false,
        patchConsole: false,
        alternateScreen,
      });
    } catch (error) {
      reject(error);
      return;
    }

    instance.waitUntilExit().then(
      () => resolve(result),
      (error) => reject(error)
    );
  });
}

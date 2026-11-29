import { createElement } from "react";
import { render } from "ink";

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
        stdout,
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

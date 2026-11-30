"use strict";

// Hold the completed installer result long enough to cancel before rebuild.
// The child is still the offline fixture, and has already written its sandbox.
const childProcess = require("node:child_process");
const { syncBuiltinESMExports } = require("node:module");
const spawn = childProcess.spawn;
childProcess.spawn = function (command, args, options) {
  const child = spawn.call(this, command, args, options);
  if (command === "/bin/bash" && args[0]?.endsWith("/install.sh")) {
    const on = child.on;
    child.on = function (event, listener) {
      return on.call(this, event, event === "close"
        ? (...values) => setTimeout(() => listener(...values), 2000)
        : listener);
    };
  }
  return child;
};
syncBuiltinESMExports();

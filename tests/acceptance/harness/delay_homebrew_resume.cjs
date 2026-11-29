"use strict";

// Delay the stdout flush callback after the first restored frame. This keeps
// the actual CLI in Preparing long enough for the PTY driver to deliver Ctrl-C.
const write = process.stdout.write.bind(process.stdout);
let alternateEntries = 0;
let delayed = false;

process.stdout.write = (chunk, ...args) => {
  if (typeof chunk === "string" && chunk.includes("\x1b[?1049h")) alternateEntries += 1;
  if (alternateEntries === 2 && !delayed && chunk === "" && typeof args[0] === "function") {
    delayed = true;
    return write(chunk, (...callbackArgs) => setTimeout(() => args[0](...callbackArgs), 2000));
  }
  return write(chunk, ...args);
};

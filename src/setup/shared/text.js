/** Truncate one terminal line without splitting a surrogate pair. */
export function truncate(text, max) {
  const value = String(text ?? "");
  if (max <= 0) return "";
  if (value.length <= max) return value;
  if (max === 1) return "…";
  return `${value.slice(0, max - 1)}…`;
}

/** Pad a line to an exact cell count for a full-width focus background. */
export function padTo(text, width) {
  const value = String(text ?? "");
  if (value.length >= width) return value;
  return value + " ".repeat(width - value.length);
}

/** Join a list of short values into terminal-width lines. */
export function wrapList(values, width, separator = "  ") {
  const lines = [];
  let line = "";

  for (const raw of values) {
    const value = String(raw);
    if (line.length === 0) {
      line = value;
    } else if (line.length + separator.length + value.length <= width) {
      line += separator + value;
    } else {
      lines.push(line);
      line = value;
    }
  }

  if (line.length > 0) lines.push(line);
  return lines;
}

/** Wrap one logical line to a terminal width, preserving empty lines. */
export function wrapLine(text, width) {
  const value = String(text ?? "");
  if (value.length === 0) return [""];
  const limit = Math.max(1, width);
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines = [];
  let line = "";

  for (let word of words) {
    if (word.length > limit) {
      if (line.length > 0) {
        lines.push(line);
        line = "";
      }
      while (word.length > limit) {
        lines.push(word.slice(0, limit));
        word = word.slice(limit);
      }
      line = word;
      continue;
    }
    if (line.length === 0) {
      line = word;
    } else if (line.length + 1 + word.length <= limit) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

/** Split a raw log chunk into display lines, keeping empty lines. */
export function toLines(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n");
}

import { createHash } from "node:crypto";
import { deepFreeze } from "./immutable.js";

const LIMIT = 256 * 1024;
const DOWNLOAD_TIMEOUT = 15_000;
const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const PATH_PART = /^[a-zA-Z0-9._-]{1,64}$/;
const EXECUTABLE = /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}$/;
const DISPLAY_CONTROL = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const EXTENSION_PREFIX = "extension:";

function invalid(location, expectation) {
  throw new Error(`Invalid setup extension: ${location} ${expectation}.`);
}

function fields(value, keys, location) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some((key) => !keys.includes(key))) {
    invalid(location, "has an unexpected shape");
  }
}

function text(value, limit, location) {
  if (typeof value !== "string" || !value.trim() || value.length > limit ||
      DISPLAY_CONTROL.test(value)) {
    invalid(location, `must be one line of text (up to ${limit} characters)`);
  }
  return value.trim();
}

function content(value, location) {
  // Keep the downloaded bytes as written in the JSON string. Literal LF and
  // tab are the only control characters allowed in Review and in the file.
  if (typeof value !== "string" || DISPLAY_CONTROL.test(value.replace(/[\n\t]/g, ""))) {
    invalid(location, "must be UTF-8 text with LF line endings");
  }
  return value;
}

function id(value, location) {
  if (typeof value !== "string" || !ID.test(value)) {
    invalid(location, "must be a lowercase identifier of up to 32 characters");
  }
  return value;
}

function filePath(value, location) {
  if (typeof value !== "string" || value.length > 180 || value.split("/").some(
    (part) => !PATH_PART.test(part) || part === "." || part === ".."
  )) {
    invalid(location, "must be a relative file path inside the extension directory");
  }
  return value;
}

function accountAction(account, location) {
  fields(account, ["requires", "script"], location);
  if (!Array.isArray(account.requires) || account.requires.length > 8 ||
      account.requires.some((name) => typeof name !== "string" || !EXECUTABLE.test(name))) {
    invalid(`${location}.requires`, "must list up to eight executable names without paths");
  }
  const script = content(account.script, `${location}.script`);
  if (!script.trim()) invalid(`${location}.script`, "must contain a shell script");
  return { requires: [...new Set(account.requires)], script };
}

function readPackage(body, host) {
  let document;
  try {
    document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    invalid("response", "must be a UTF-8 JSON package, not a login page");
  }
  fields(document, ["version", "id", "label", "entries"], "package");
  if (document.version !== 1) invalid("version", "must be 1");
  const namespace = id(document.id, "package.id");
  const label = text(document.label, 64, "package.label");
  if (!Array.isArray(document.entries) || document.entries.length < 1 || document.entries.length > 16) {
    invalid("entries", "must contain between one and sixteen entries");
  }

  const entryIds = new Set();
  const paths = new Set();
  const source = {
    namespace,
    host,
    sha256: createHash("sha256").update(body).digest("hex"),
  };
  const prefix = `${EXTENSION_PREFIX}${namespace}:`;
  const directory = `.config/suitup/extensions/${namespace}`;
  const entries = document.entries.map((entry, index) => {
    const location = `entries[${index}]`;
    fields(entry, ["id", "label", "description", "files", "account"], location);
    const entryId = id(entry.id, `${location}.id`);
    if (entryIds.has(entryId)) invalid(`${location}.id`, "must be unique");
    entryIds.add(entryId);

    const files = entry.files === undefined ? [] : entry.files;
    if (!Array.isArray(files) || files.length > 16) {
      invalid(`${location}.files`, "must list up to sixteen files");
    }
    const resources = files.map((file, fileIndex) => {
      const at = `${location}.files[${fileIndex}]`;
      fields(file, ["path", "content"], at);
      const path = filePath(file.path, `${at}.path`);
      const key = path.toLowerCase();
      if (paths.has(key)) invalid(`${at}.path`, "must be unique across the package");
      paths.add(key);
      return { target: `~/${directory}/${path}`, content: content(file.content, `${at}.content`) };
    });
    const account = entry.account === undefined ? null : accountAction(entry.account, `${location}.account`);
    if (!resources.length && !account) invalid(location, "must provide files or an account action");

    return {
      id: `${prefix}${entryId}`,
      label: text(entry.label, 64, `${location}.label`),
      description: text(entry.description, 180, `${location}.description`),
      group: `${EXTENSION_PREFIX}${namespace}`,
      source: "extension",
      installer: "extension-files",
      kind: resources.length ? "config" : "account",
      dependsOn: [],
      conflicts: [],
      platforms: [],
      available: true,
      selectable: true,
      defaultOnFresh: false,
      targets: resources.map((resource) => resource.target),
      resources,
      extension: { source, account },
    };
  });

  for (const path of paths) {
    const parts = path.split("/");
    parts.pop();
    while (parts.length) {
      if (paths.has(parts.join("/"))) invalid("files", "cannot use a file path as a parent directory");
      parts.pop();
    }
  }

  return deepFreeze({ namespace, label, entries });
}

/** Fetch one exact URL. Diagnostics never echo URLs, response bodies or fetch errors. */
export async function fetchExtension(url, signal) {
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const networkFailure = () => {
    signal?.throwIfAborted();
    throw new Error(timeout.aborted
      ? "The setup extension download timed out."
      : "Could not download the setup extension. Check network access and TLS trust.");
  };

  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: requestSignal,
    });
  } catch {
    networkFailure();
  }

  let responseError;
  if (response.status >= 300 && response.status < 400) {
    responseError = "The setup extension URL returned a redirect. Use the direct HTTPS asset URL.";
  } else if (!response.ok) {
    responseError = `The setup extension server returned HTTP ${response.status}.`;
  } else if (Number(response.headers.get("content-length")) > LIMIT) {
    responseError = "The setup extension exceeds 256 KiB.";
  }
  if (responseError) {
    await response.body?.cancel().catch(() => {});
    throw new Error(responseError);
  }
  if (!response.body) invalid("response", "must contain a UTF-8 JSON package");

  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > LIMIT) break;
      chunks.push(chunk);
    }
  } catch {
    networkFailure();
  }
  if (length > LIMIT) throw new Error("The setup extension exceeds 256 KiB.");
  return readPackage(Buffer.concat(chunks, length), url.host);
}

export function isExtensionSelection(id) {
  return id.startsWith(EXTENSION_PREFIX);
}

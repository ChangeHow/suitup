import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export async function withTempDirectory(name, run) {
  const directory = mkdtempSync(join(tmpdir(), `suitup-${name}-`));
  try {
    return await run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function verifyChecksum(path, expected) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error(`Checksum mismatch for ${basename(path)}`);
}

export async function extractArchive(archive, destination, context, deps) {
  mkdirSync(destination, { recursive: true });
  const { env, signal, log } = context;
  if (archive.endsWith(".tar.gz")) {
    return deps.runProcess("tar", ["-xzf", archive, "-C", destination], { env, signal, log });
  }
  if (context.platform === "darwin") {
    return deps.runProcess("/usr/bin/ditto", ["-x", "-k", archive, destination], { env, signal, log });
  }
  return deps.runProcess("unzip", ["-q", "-o", archive, "-d", destination], { env, signal, log });
}

/**
 * Run one program without a shell. Arguments are passed as an argv array, so
 * paths with spaces or shell metacharacters are never reinterpreted.
 *
 * @param {string} command
 * @param {string[]} [args]
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   cwd?: string,
 *   signal?: AbortSignal,
 *   log?: (stream: "stdout" | "stderr", text: string) => void,
 *   foreground?: boolean,
 * }} [options]
 */
export function runProcess(command, args = [], { env, cwd, signal, log = () => {}, foreground = false } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(`Command cancelled: ${command}`));
      return;
    }

    if (foreground) {
      // Open a separate terminal descriptor for the foreground command. The curl
      // launcher can give Ink its own /dev/tty descriptor on stdin; sharing
      // that descriptor with the child can stall Ink after the handoff.
      const tty = openSync("/dev/tty", "r+");
      let result;
      try {
        result = spawnSync(command, args, { cwd, env, stdio: [tty, tty, tty] });
      } finally {
        closeSync(tty);
      }
      const { error, status, signal: childSignal } = result;
      if (error) reject(error);
      else if (status !== 0) reject(exitError(command, status, childSignal));
      else resolve({ code: status, stdout: "", stderr: "" });
      return;
    }

    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      signal,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        error.command = command;
        reject(error);
      } else {
        resolve(result);
      }
    };

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      log("stdout", text);
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      log("stderr", text);
    });
    child.on("error", (error) => finish(error));
    child.on("close", (code, closeSignal) => {
      if (closeSignal || code !== 0) {
        finish(exitError(command, code, closeSignal));
        return;
      }

      finish(null, { code, stdout, stderr });
    });
  });
}

function exitError(command, code, signal) {
  const error = new Error(
    signal
      ? `Command interrupted (${signal}): ${command}`
      : `Command failed with exit code ${code}: ${command}`
  );
  error.exitCode = code;
  error.signal = signal;
  return error;
}

/**
 * Download a URL to a file using the runtime fetch implementation. Streaming
 * keeps large installers out of memory and propagates cancellation.
 *
 * @param {string} url
 * @param {string} destination
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} [options]
 */
export async function downloadFile(url, destination, { fetchImpl = globalThis.fetch, signal } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required to download files");
  }

  mkdirSync(dirname(destination), { recursive: true });
  const response = await fetchImpl(url, {
    redirect: "follow",
    signal,
    headers: { "user-agent": "suitup" },
  });

  if (!response.ok) {
    throw new Error(`Download failed (${response.status} ${response.statusText}): ${url}`);
  }

  if (!response.body) {
    throw new Error(`Download returned an empty body: ${url}`);
  }

  const body =
    typeof response.body.getReader === "function" ? Readable.fromWeb(response.body) : response.body;
  await pipeline(body, createWriteStream(destination, { mode: 0o600 }));
  return destination;
}

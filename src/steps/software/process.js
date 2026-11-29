import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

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
 * }} [options]
 */
export function runProcess(command, args = [], { env, cwd, signal, log = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(`Command cancelled: ${command}`));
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
        const error = new Error(
          closeSignal
            ? `Command interrupted (${closeSignal}): ${command}`
            : `Command failed with exit code ${code}: ${command}`
        );
        error.exitCode = code;
        error.signal = closeSignal;
        finish(error);
        return;
      }

      finish(null, { code, stdout, stderr });
    });
  });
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

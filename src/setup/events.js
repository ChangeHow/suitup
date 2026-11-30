import { deepFreeze } from "./immutable.js";

/** Literal task statuses consumed by every UI and by non-TTY output. */
export const TASK_STATUS = Object.freeze({
  pending: "pending",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
  skipped: "skipped",
});

/** Log streams carried in log events. */
export const LOG_STREAM = Object.freeze({
  stdout: "stdout",
  stderr: "stderr",
});

/**
 * Create an immutable task status record.
 * Additional detail fields are allowed after the stable fields.
 */
export function createStatusEvent({ taskId, status, ...details } = {}) {
  if (!Object.values(TASK_STATUS).includes(status)) {
    throw new TypeError(`Unknown task status: ${status}`);
  }

  return deepFreeze({ ...details, type: "status", taskId, status });
}

/**
 * Create an immutable task log record. Logs are records, not raw terminal
 * output, so a non-TTY consumer can route them without losing task identity.
 */
export function createLogEvent({ taskId, stream, text } = {}) {
  if (!Object.values(LOG_STREAM).includes(stream)) {
    throw new TypeError(`Unknown log stream: ${stream}`);
  }

  return deepFreeze({ type: "log", taskId, stream, text });
}

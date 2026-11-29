import { setImmediate as nextTurn } from "node:timers/promises";
import { createInstallStore, summarizeInstall } from "./install.js";

/**
 * Own one install run and the event store it feeds.
 *
 * The session keeps the view alive until the run has settled, including a
 * Clean & Install restore performed inside it. Ctrl-C aborts the engine and
 * marks the run interrupted; the returned summary is the actual task state.
 */
export function createInstallSession({ plan, run, signal, suspendTerminal, onTasksStart }) {
  const store = createInstallStore(plan);
  const controller = new AbortController();
  let closed = false;
  let cancelled = false;
  let runResult = null;
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const requestCancel = () => {
    if (cancelled || closed) return;
    cancelled = true;
    controller.abort();
    store.interrupt();
  };

  const finish = () => {
    if (closed) return;
    closed = true;
    const actual = summarizeInstall(store.getState(), { cancelled });
    resolveDone(
      !cancelled && runResult && typeof runResult === "object"
        ? { ...runResult, ...actual }
        : actual
    );
  };

  const onExternalAbort = () => requestCancel();
  if (signal) {
    if (signal.aborted) onExternalAbort();
    else signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const foreground = suspendTerminal && {
    requestCancel,
    async suspendTerminal(command) {
      // During the handoff the console is in cooked mode, so Ctrl-C arrives as
      // SIGINT instead of an Ink input event.
      process.on("SIGINT", requestCancel);
      try {
        await suspendTerminal(command);
      } finally {
        // Keep the cancellable Preparing screen active for input queued as
        // Ink reclaims the terminal, before the engine can begin other work.
        await nextTurn();
        process.off("SIGINT", requestCancel);
      }
    },
  };

  Promise.resolve()
    .then(() => run({
      onEvent: (event) => store.apply(event),
      signal: controller.signal,
      ...(foreground && { foreground, onTasksStart }),
    }))
    .then((result) => {
      runResult = result;
      finish();
    })
    .catch((error) => {
      if (cancelled || error?.name === "AbortError") {
        finish();
        return;
      }
      store.fail(error);
      finish();
    })
    .finally(() => {
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    });

  return { store, requestCancel, done };
}

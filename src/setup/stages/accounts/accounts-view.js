import { createElement as h, useState } from "react";
import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { theme } from "../../shared/theme.js";
import { padTo, wrapLine } from "../../shared/text.js";

function statusLabel(item) {
  if (item.kind === "extension" && item.status === "done") return "exited 0";
  if (item.status === "done") return "done";
  if (item.status === "needs-attention") return "needs attention";
  if (item.status === "skipped") return "skipped";
  if (item.kind === "ssh") return "read-only";
  if (item.kind === "shuttle") return "manual";
  return "info";
}

function statusColor(item) {
  if (item.status === "done") return theme.green;
  if (item.status === "needs-attention") return theme.yellow;
  if (item.status === "skipped") return theme.muted;
  return theme.faint;
}

function missingFields(item) {
  if (item.kind !== "git" || !item.git) return [];
  return [(!item.git.name && "name"), (!item.git.email && "email")].filter(Boolean);
}

function detailLines(item, width, maxLines) {
  const lines = wrapLine(item.detail ?? "", width);
  return lines.slice(0, Math.max(1, maxLines));
}

export function AccountsView({
  items,
  focusIndex = 0,
  editing = null,
  fields = { name: "", email: "" },
  fieldFocus = "name",
  busy = false,
  message = "",
  columns = 80,
  rows = 24,
}) {
  const width = Math.max(30, columns);
  const lineWidth = width - 4;
  const focused = items[Math.max(0, Math.min(focusIndex, items.length - 1))];
  const detailWidth = Math.max(20, lineWidth);
  const detailMax = Math.max(2, Math.min(4, rows - items.length - 10));
  const canAct =
    Boolean(focused) &&
    focused.status !== "done" &&
    ["git", "gh", "extension"].includes(focused.kind);
  const actionHint =
    focused && { git: "enter edit", gh: "enter sign in", extension: "enter run script" }[focused.kind];
  const maxItems = Math.max(1, rows - 10);
  const start = Math.max(0, Math.min(focusIndex - Math.floor(maxItems / 2), items.length - maxItems));
  const visibleItems = items.slice(start, start + maxItems);
  const listHint = [
    canAct ? actionHint : null,
    "s skip",
    "f finish",
    "esc / ctrl-c finish",
  ]
    .filter(Boolean)
    .join("  \u00b7  ");

  if (editing) {
    const item = items.find((candidate) => candidate.id === editing);
    const missing = missingFields(item);
    const fieldLabel = (key) => (key === "name" ? "Name" : "Email");

    return h(
      Box,
      { flexDirection: "column", paddingX: 2, paddingY: 1, width },
      h(Text, { bold: true, color: theme.accent }, "Git identity"),
      h(
        Text,
        { color: theme.muted },
        "Only missing global values are filled. Existing values are never shown or overwritten."
      ),
      h(
        Box,
        { flexDirection: "column", marginTop: 1 },
        ...missing.map((key) =>
          h(
            Box,
            {
              key,
              flexDirection: "row",
              width: lineWidth,
              backgroundColor: key === fieldFocus ? theme.focus : undefined,
            },
            h(
              Text,
              { color: key === fieldFocus ? theme.focusText : theme.text },
              `${fieldLabel(key)}: `
            ),
            h(
              Text,
              { color: key === fieldFocus ? theme.focusText : theme.text },
              fields[key] || ""
            ),
            h(
              Text,
              { color: key === fieldFocus ? theme.focusText : theme.text },
              key === fieldFocus ? "_" : ""
            )
          )
        )
      ),
      h(Text, { color: theme.faint, marginTop: 1 }, "tab next  \u00b7  enter save  \u00b7  esc back  \u00b7  ctrl-c finish"),
      message ? h(Text, { color: theme.yellow }, message) : null
    );
  }

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width },
    h(
      Text,
      { color: theme.muted },
      "Optional follow-ups. Suitup never signs in or grants permissions without your action."
    ),
    h(
      Box,
      { flexDirection: "column", marginTop: 1 },
      ...visibleItems.map((item, index) => {
        const focusedItem = start + index === focusIndex;
        const status = statusLabel(item);
        const labelWidth = Math.max(12, lineWidth - status.length - 2);
        return h(
          Box,
          {
            key: item.id,
            flexDirection: "row",
            width: lineWidth,
            backgroundColor: focusedItem ? theme.focus : undefined,
          },
          h(
            Text,
            { color: focusedItem ? theme.focusText : theme.text, wrap: "truncate" },
            padTo(item.title, labelWidth)
          ),
          h(
            Text,
            {
              color: focusedItem ? statusColor(item) : statusColor(item),
              wrap: "truncate",
            },
            status
          )
        );
      })
    ),
    focused && !busy
      ? h(
          Box,
          { flexDirection: "column", marginTop: 1 },
          ...detailLines(focused, detailWidth, detailMax).map((line, index) =>
            h(Text, { key: `detail:${index}`, color: theme.muted, wrap: "truncate" }, line)
          )
        )
      : null,
    busy
      ? h(Text, { color: theme.yellow, marginTop: 1 }, message || "Working\u2026")
      : h(Text, { color: theme.faint, marginTop: 1 }, listHint),
    message && !busy ? h(Text, { color: theme.yellow }, message) : null
  );
}

export function AccountsApp({
  accounts,
  initialPlan,
  onDone,
  columns: columnsOverride,
  rows: rowsOverride,
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;
  const { suspendTerminal } = useApp();
  const [items, setItems] = useState(() =>
    (initialPlan?.items ?? []).map((item) => ({ ...item }))
  );
  const [focusIndex, setFocusIndex] = useState(0);
  const [editing, setEditing] = useState(null);
  const [fields, setFields] = useState({ name: "", email: "" });
  const [fieldFocus, setFieldFocus] = useState("name");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const focused = items[Math.max(0, Math.min(focusIndex, items.length - 1))];

  const finish = (status) => onDone({ status, items });

  const updateItem = (id, changes) => {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...changes } : item))
    );
  };

  const skipFocused = () => {
    if (!focused) return;
    updateItem(focused.id, { status: "skipped" });
    setMessage(`${focused.title}: skipped.`);
    setFocusIndex((index) => Math.min(items.length - 1, index + 1));
  };

  const startGitEditor = () => {
    const missing = missingFields(focused);
    if (missing.length === 0) {
      setMessage("No missing Git identity fields.");
      return;
    }
    setFields({ name: "", email: "" });
    setFieldFocus(missing[0]);
    setEditing(focused.id);
    setMessage("");
  };

  const startGhLogin = async () => {
    setBusy(true);
    setMessage("Waiting for the official GitHub login\u2026");
    try {
      const result = await accounts.loginGh({ suspendTerminal });
      updateItem(focused.id, {
        status: result.authenticated ? "done" : "needs-attention",
        detail: result.authenticated
          ? "Already signed in."
          : "Sign-in did not complete. You can try again or skip.",
        gh: result,
      });
      setMessage(result.authenticated ? "GitHub CLI: signed in." : "GitHub CLI: needs attention.");
    } catch (error) {
      updateItem(focused.id, {
        status: "needs-attention",
        detail: "Sign-in did not complete. You can try again or skip.",
      });
      setMessage("GitHub CLI sign-in did not complete.");
    } finally {
      setBusy(false);
    }
  };

  const startExtensionAction = async () => {
    setBusy(true);
    setMessage("Running the reviewed extension script\u2026");
    try {
      await accounts.runExtensionAction(focused.id, { suspendTerminal });
      updateItem(focused.id, {
        status: "done",
        scriptFailed: false,
        detail: "Script exited with status 0. Suitup did not check sign-in.",
      });
      setMessage("Extension script exited with status 0.");
    } catch (error) {
      updateItem(focused.id, {
        status: "needs-attention",
        scriptFailed: true,
        detail: "Script did not complete. You can try again or skip.",
      });
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  const saveGitIdentity = async () => {
    const missing = missingFields(focused);
    if (missing.some((key) => !String(fields[key] ?? "").trim())) {
      setMessage("Enter a non-empty value for each missing field, or esc to go back.");
      return;
    }
    setBusy(true);
    setMessage("Saving missing Git identity fields\u2026");
    try {
      const identity = await accounts.saveGitIdentity({
        name: fields.name,
        email: fields.email,
      });
      updateItem(focused.id, {
        status: "done",
        detail: "Global Git identity is complete.",
        git: identity,
      });
      setEditing(null);
      setMessage("Git identity: saved missing fields.");
    } catch (error) {
      updateItem(focused.id, {
        status: "needs-attention",
        detail: "Could not save the missing Git identity fields.",
      });
      setMessage("Git identity: needs attention.");
    } finally {
      setBusy(false);
    }
  };

  useInput((input, key) => {
    if (busy) return;

    if (editing) {
      if (key.ctrl && input === "c") {
        finish("cancelled");
        return;
      }
      if (key.escape) {
        setEditing(null);
        setMessage("");
        return;
      }
      if (key.tab) {
        const missing = missingFields(items.find((item) => item.id === editing));
        if (missing.length > 1) {
          const current = missing.indexOf(fieldFocus);
          const next = (current + (key.shift ? -1 : 1) + missing.length) % missing.length;
          setFieldFocus(missing[next]);
        }
        return;
      }
      if (key.return) {
        saveGitIdentity();
        return;
      }
      if (key.backspace || key.delete) {
        setFields((current) => ({
          ...current,
          [fieldFocus]: String(current[fieldFocus] ?? "").slice(0, -1),
        }));
        return;
      }
      if (input && !key.ctrl && !key.meta && input >= " ") {
        setFields((current) => ({
          ...current,
          [fieldFocus]: `${current[fieldFocus] ?? ""}${input}`,
        }));
      }
      return;
    }

    if (key.ctrl && input === "c") {
      finish("cancelled");
      return;
    }
    if (key.escape) {
      finish("cancelled");
      return;
    }
    if (input === "f" || input === "F") {
      finish("completed");
      return;
    }
    if (input === "s" || input === "S") {
      skipFocused();
      return;
    }
    if (key.upArrow || (key.ctrl && input === "p")) {
      setFocusIndex((index) => Math.max(0, index - 1));
      setMessage("");
      return;
    }
    if (key.downArrow || (key.ctrl && input === "n")) {
      setFocusIndex((index) => Math.min(items.length - 1, index + 1));
      setMessage("");
      return;
    }
    if (key.return && focused) {
      if (focused.kind === "git") {
        startGitEditor();
        return;
      }
      if (focused.kind === "gh" && focused.status !== "done") {
        startGhLogin();
        return;
      }
      if (focused.kind === "extension") {
        if (focused.status !== "done") startExtensionAction();
        else setMessage("Script already exited with status 0. Suitup did not check sign-in.");
        return;
      }
      setMessage(
        focused.kind === "gh"
          ? "GitHub CLI is already signed in."
          : "This is a manual follow-up. Press s to skip or f to finish."
      );
    }
  });

  return h(AccountsView, {
    items,
    focusIndex,
    editing,
    fields,
    fieldFocus,
    busy,
    message,
    columns,
    rows,
  });
}

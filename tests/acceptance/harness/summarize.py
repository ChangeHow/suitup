#!/usr/bin/env python3
"""Consolidate PTY acceptance run reports into a summary.

Usage:
  python3 tests/acceptance/harness/summarize.py <out-root>            # full table
  python3 tests/acceptance/harness/summarize.py <out-root> --one tag  # one line
Reads <out-root>/runs/<ts>-<scenario>/report.json (newest per scenario@size).
Stdlib only; never mutates anything.
"""
import glob
import json
import os
import sys


def collect(out_root):
    rows = {}
    for path in glob.glob(os.path.join(out_root, "runs", "*", "report.json")):
        try:
            r = json.load(open(path))
        except Exception:
            continue
        if not isinstance(r, dict) or "scenario" not in r:
            continue
        key = f"{r['scenario']}@{r['size']}"
        prev = rows.get(key)
        if prev is None or os.path.getmtime(path) > os.path.getmtime(prev["path"]):
            r["path"] = path
            r["dir"] = os.path.dirname(path)
            rows[key] = r
    return rows


def line_for(r):
    tag = "PASS" if r["ok"] else "FAIL"
    flags = []
    if r.get("timed_out"):
        flags.append("TIMED_OUT")
    if r.get("child_stuck_exiting"):
        flags.append("STUCK_EXIT")
    out = (f"{tag}  {r['scenario']}@{r['size']}  exit={r['exit_code']} "
           f"(want {r['expected_exit_code']})  {' '.join(flags)}").rstrip()
    for s in r.get("steps", []):
        if not s.get("ok"):
            out += (f"\n      step-fail: {s.get('op')} "
                    f"{str(s.get('pattern') or s.get('path') or s.get('keys'))[:70]} "
                    f"{str(s.get('error', ''))[:70]}")
    out += f"\n      evidence: {r['dir']}"
    return out


def main():
    out_root = sys.argv[1]
    rows = collect(out_root)
    if "--one" in sys.argv:
        tag = sys.argv[sys.argv.index("--one") + 1]
        r = next((v for k, v in rows.items() if k == tag or k.startswith(tag + "@")), None)
        print(line_for(r) if r else f"DRIVER-ERROR  {tag}: no report.json found")
        return
    ok = sum(1 for r in rows.values() if r["ok"])
    lines = [f"TOTAL {len(rows)} runs, {ok} pass, {len(rows) - ok} fail", ""]
    for key in sorted(rows):
        lines.append(line_for(rows[key]))
    summary = "\n".join(lines)
    print(summary)
    with open(os.path.join(out_root, "matrix-summary.json"), "w") as fh:
        json.dump({k: {kk: vv for kk, vv in r.items() if kk != "steps"}
                   for k, r in rows.items()}, fh, indent=2)


if __name__ == "__main__":
    main()

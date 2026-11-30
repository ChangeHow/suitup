#!/usr/bin/env python3
"""True-CLI PTY acceptance driver for suitup.

Runs the real `node src/cli.js` inside a pseudo-terminal at a fixed size
(100x32 or 80x24 only), inside a disposable sandbox (HOME, XDG dirs, npm
cache/config), with offline doubles on PATH and an offline fetch preload.
Scripted keystrokes are sent once expected screen text is observed; raw
output is recorded as asciinema v2 (.cast) plus a plain-text log, and every
run produces a machine-readable report.json.

Standard library only. Python >= 3.9. No network access is performed.

Usage:
  python3 tests/acceptance/harness/pty_drive.py --list
  python3 tests/acceptance/harness/pty_drive.py --scenario <name> \
      [--size 100x32|80x24] [--out DIR] [--repo DIR] [--keep]
"""

import argparse
import fcntl
import sys as _sys

_sys.dont_write_bytecode = True  # keep the repo free of __pycache__ artifacts
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import sys
import termios
import time

ALLOWED_SIZES = {"100x32": (100, 32), "80x24": (80, 24)}

KEYS = {
    "up": b"\x1b[A",
    "down": b"\x1b[B",
    "right": b"\x1b[C",
    "left": b"\x1b[D",
    "enter": b"\r",
    "esc": b"\x1b",
    "space": b" ",
    "tab": b"\t",
    "shift-tab": b"\x1b[Z",
    "ctrl-c": b"\x03",
}

DEFAULT_GLOBAL_TIMEOUT = 120.0
SEND_SETTLE_S = 0.25  # pause after each keystroke so Ink can repaint

ANSI_RE = re.compile(
    r"\x1b\[[0-9;?]*[A-Za-z]"      # CSI sequences
    r"|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?"  # OSC (titles)
    r"|\x1b[()][0-9A-B]"           # charset selection
    r"|[\x00-\x08\x0b-\x1f]"       # control chars except \t \n
)


def plain_text(raw):
    return ANSI_RE.sub("", raw)


# ---------------------------------------------------------------- sandbox

def build_sandbox(root):
    """Create a disposable offline sandbox and return (env, paths)."""
    home = os.path.join(root, "home")
    dirs = {
        "home": home,
        "xdg_config": os.path.join(home, ".config"),
        "xdg_cache": os.path.join(home, ".cache"),
        "xdg_data": os.path.join(home, ".local", "share"),
        "local_bin": os.path.join(home, ".local", "bin"),
        "state": os.path.join(home, ".local", "state", "suitup"),
        "applications": os.path.join(root, "Applications"),
        "npm_cache": os.path.join(root, "npm-cache"),
        "npm_prefix": os.path.join(root, "npm-prefix"),
        "tmp": os.path.join(root, "tmp"),
    }
    for d in dirs.values():
        os.makedirs(d, exist_ok=True)
    # empty npm user config so the CLI never sees a real one
    npmrc = os.path.join(root, "npmrc")
    with open(npmrc, "w") as fh:
        fh.write("update-notifier=false\n")

    harness = os.path.dirname(os.path.abspath(__file__))
    doubles_dir = os.path.join(harness, "doubles")
    brew_prefix = os.path.join(root, "brew-fixture")
    brew_bin = os.path.join(brew_prefix, "bin")
    brew_library = os.path.join(brew_prefix, "Library", "Homebrew")
    os.makedirs(brew_bin, exist_ok=True)
    os.makedirs(brew_library, exist_ok=True)
    shutil.copy2(os.path.join(doubles_dir, "brew"), os.path.join(brew_bin, "brew"))
    for name in ("brew.sh", "brew.rb"):
        with open(os.path.join(brew_library, name), "w") as core_file:
            core_file.write("# Homebrew layout fixture\n")
    node_bin = shutil.which("node")
    if not node_bin:
        raise SystemExit("node not found on PATH; cannot run the CLI")

    env = {
        k: v for k, v in os.environ.items()
        if not k.startswith(("SUITUP_", "npm_", "XDG_"))
        and k not in ("HOME", "ZDOTDIR", "FNM_DIR", "FNM_MULTISHELL_PATH",
                      "NVM_DIR", "VOLTA_HOME", "NODE_OPTIONS", "NODE_ENV",
                      "FORCE_COLOR", "CI")
    }
    env.update({
        "HOME": home,
        "TMPDIR": dirs["tmp"],
        "XDG_CONFIG_HOME": dirs["xdg_config"],
        "XDG_CACHE_HOME": dirs["xdg_cache"],
        "XDG_DATA_HOME": dirs["xdg_data"],
        "npm_config_cache": dirs["npm_cache"],
        "npm_config_prefix": dirs["npm_prefix"],
        "npm_config_userconfig": npmrc,
        # restricted PATH: doubles first, then system dirs only, so real
        # Homebrew/fnm/node-manager shims can never be reached by the CLI
        "PATH": doubles_dir + ":/usr/bin:/bin:/usr/sbin:/sbin",
        "SHELL": "/bin/zsh",
        "TERM": "xterm-256color",
        "LANG": "en_US.UTF-8",
        "LC_ALL": "en_US.UTF-8",
        "NO_NETWORK": "1",
        "HOMEBREW_PREFIX": brew_prefix,
        "SUITUP_APPLICATIONS_DIR": dirs["applications"],
        "SUITUP_DOUBLES_LOG": os.path.join(root, "doubles.log"),
        "SUITUP_FETCH_LOG": os.path.join(root, "fetch.log"),
        "SUITUP_FETCH_FIXTURES": os.path.join(harness, "fetch-fixtures"),
        "NODE_OPTIONS": "--require " + os.path.join(harness, "fetch_stub.cjs"),
        # keep argv[0] absolute: PATH no longer contains node
        "SUITUP_NODE_BIN": node_bin,
    })
    return env, dirs


# ---------------------------------------------------------------- scenario ops

def run_scenario(scenario, repo, size_name, out_root, keep=False, reuse=None):
    cols, rows = ALLOWED_SIZES[size_name]
    run_id = time.strftime("%Y%m%d-%H%M%S") + "-" + scenario["name"]
    run_dir = os.path.join(out_root, "runs", run_id)
    os.makedirs(run_dir, exist_ok=True)
    sbx_root = run_dir + ".sandbox"
    if reuse:
        prev = os.path.join(out_root, "runs")
        cands = sorted(d for d in os.listdir(prev)
                       if reuse in d and os.path.isdir(os.path.join(prev, d + ".sandbox")))
        if not cands:
            raise SystemExit(f"--reuse {reuse}: no prior sandbox found under {prev}")
        shutil.copytree(os.path.join(prev, cands[-1] + ".sandbox"), sbx_root, symlinks=True)
    else:
        build_sandbox(sbx_root)  # create layout once before env build
    env, dirs = build_sandbox(sbx_root)

    # Per-scenario env (e.g. HOMEBREW_PREFIX, fixture delays), with $HOME filled in.
    for key, value in scenario.get("env", {}).items():
        env[key] = value.replace("$HOME", dirs["home"])
    if scenario.get("delay_homebrew_resume"):
        preload = os.path.join(os.path.dirname(os.path.abspath(__file__)), "delay_homebrew_resume.cjs")
        env["NODE_OPTIONS"] += " --require " + json.dumps(preload)

    # Per-scenario PATH narrowing: omit selected doubles so inspect() cannot
    # see them and the real installer path has to run (served offline).
    omit = set(scenario.get("omit_doubles", []))
    if omit:
        doubles_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "doubles")
        kept = [name for name in sorted(os.listdir(doubles_dir))
                if name not in omit and os.path.isfile(os.path.join(doubles_dir, name))]
        env["PATH"] = ":".join([os.path.join(doubles_dir, n) for n in kept]) \
            + ":/usr/bin:/bin:/usr/sbin:/sbin"

    node_bin = env.pop("SUITUP_NODE_BIN")
    argv = [node_bin] + [a.replace("$REPO", repo) for a in scenario["argv"]]
    if scenario.get("reopen_stdin"):
        # The curl installer reopens stdin on /dev/tty before launching Node.
        # Do the same here without running the bootstrap or installing files.
        argv = ["/bin/sh", "-c", 'exec 3<>/dev/tty; exec "$@" <&3', "suitup-test"] + argv

    pre_steps = []
    for pre in scenario.get("pre", []):
        if pre["op"] == "write_file":
            path = pre["path"].replace("$HOME", dirs["home"])
            os.makedirs(os.path.dirname(path), exist_ok=True)
            mode = pre.get("mode", "a")
            with open(path, mode) as fh:
                fh.write(pre["bytes"].replace("$HOME", dirs["home"]))
            if pre.get("executable"):
                os.chmod(path, 0o700)
            pre_steps.append({"op": "write_file", "path": pre["path"],
                              "mode": mode, "ok": True})

    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

    cast_path = os.path.join(run_dir, scenario["name"] + ".cast")
    log_path = os.path.join(run_dir, scenario["name"] + ".log")
    cast = open(cast_path, "w", buffering=1)
    log = open(log_path, "w", buffering=1)
    start = time.monotonic()

    def ts():
        return round(time.monotonic() - start, 6)

    cast.write(json.dumps({
        "version": 2, "width": cols, "height": rows, "timestamp": time.time(),
        "env": {"TERM": env["TERM"], "SHELL": env["SHELL"]},
        "command": " ".join(argv), "scenario": scenario["name"], "size": size_name,
    }) + "\n")

    pid = os.fork()
    if pid == 0:  # child: make pty the controlling terminal, exec CLI
        os.setsid()
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
        os.dup2(slave, 0); os.dup2(slave, 1); os.dup2(slave, 2)
        if slave > 2:
            os.close(slave)
        os.close(master)
        os.chdir(repo)
        os.execve(argv[0], argv, env)

    os.close(slave)

    buf = ""            # decoded raw
    plain = ""          # ansi-stripped, for matching
    steps = []
    global_deadline = time.monotonic() + scenario.get("timeout", DEFAULT_GLOBAL_TIMEOUT)
    pending = list(scenario["steps"])
    step_started = [None]
    mark_base = [0]  # plain[] offset: expects only match text rendered after the mark
    exit_code = None
    timed_out = False
    stuck_exit = False

    def wait_quiet(quiet_s=0.25, max_s=5.0):
        """Wait until the child stops writing for quiet_s (paint churn settled)."""
        nonlocal buf, plain
        deadline = time.monotonic() + max_s
        last = time.monotonic()
        while time.monotonic() < deadline:
            r, _, _ = select.select([master], [], [], 0.05)
            if master in r:
                try:
                    chunk = os.read(master, 65536)
                except OSError:
                    return
                if not chunk:
                    return
                text = chunk.decode("utf-8", errors="replace")
                buf += text
                pl = plain_text(text)
                plain += pl
                cast.write(json.dumps([ts(), "o", text]) + "\n")
                log.write(pl)
                last = time.monotonic()
            elif time.monotonic() - last >= quiet_s:
                return

    def send_keys(name, repeat=1):
        """Write keys; return how many presses reached the pty (fewer once the CLI exited)."""
        data = KEYS.get(name)
        if data is None:
            data = name.encode("utf-8")  # literal text
        wait_quiet()
        delivered = 0
        for _ in range(max(1, repeat)):
            try:
                os.write(master, data)
            except OSError:
                break  # slave side gone: the CLI exited before this press
            delivered += 1
            time.sleep(0.3 if data.startswith(b"\x1b[") else 0.12)
        if delivered:
            # asciinema v2: rows whose third column is "i" record what we typed
            cast.write(json.dumps([ts(), "i", data.decode("utf-8", "replace")
                                   + (f" x{delivered}" if delivered > 1 else "")]) + "\n")
        return delivered

    while True:
        if time.monotonic() > global_deadline:
            timed_out = True
            break
        if pending:
            step = pending[0]
            op = step.get("op")
            if op == "mark":
                pending.pop(0)
                mark_base[0] = len(plain)
                steps.append({"op": "mark", "at": mark_base[0], "ok": True})
                continue
            if op == "expect":
                since = plain[mark_base[0]:]
                if re.search(step["pattern"], since):
                    pending.pop(0)
                    step_started[0] = None
                    steps.append({"op": "expect", "pattern": step["pattern"],
                                  "since_mark": mark_base[0] > 0, "ok": True})
                    # Ink activates raw mode slightly after first paint; keys
                    # sent too early are flushed by setRawMode's TCSAFLUSH.
                    time.sleep(0.35)
                    continue
                if step_started[0] is None:
                    step_started[0] = time.monotonic()
                elif time.monotonic() - step_started[0] > step.get("timeout", 30):
                    steps.append({"op": "expect", "pattern": step["pattern"],
                                  "ok": False, "error": "expect timeout",
                                  "screen_tail": plain_text(buf)[-2000:]})
                    pending = []
                    timed_out = True
                    break
            elif op == "send":
                pending.pop(0)
                wanted = step.get("repeat", 1)
                delivered = send_keys(step["keys"], wanted)
                # Presses written after the CLI exited never reached it. Redundant presses
                # are fine, but a step marked require_alive means "the CLI must still be
                # running to receive this" (e.g. a repeated ctrl-c mid-drain).
                steps.append({
                    "op": "send", "keys": step["keys"], "repeat": wanted, "delivered": delivered,
                    "ok": delivered > 0 if step.get("require_alive") else True,
                    **({} if delivered == wanted
                       else {"error": f"the CLI exited before {wanted - delivered} press(es)"}),
                })
                time.sleep(SEND_SETTLE_S)
                continue
            elif op == "sleep":
                pending.pop(0)
                time.sleep(step.get("ms", 200) / 1000.0)
                steps.append({"op": "sleep", "ok": True})
                continue
            elif op == "assert_file":
                pending.pop(0)
                path = step["path"].replace("$HOME", dirs["home"])
                exists = os.path.exists(path)
                ok = exists == step.get("exists", True)
                content = None
                if ok and exists and step.get("contains") is not None:
                    with open(path, "r", errors="replace") as fh:
                        content = fh.read()
                    ok = step["contains"] in content
                if ok and exists and step.get("contains_not") is not None:
                    with open(path, "r", errors="replace") as fh:
                        content = fh.read()
                    ok = step["contains_not"] not in content
                steps.append({"op": "assert_file", "path": step["path"],
                              "exists": exists, "ok": ok})
                continue
            elif op == "assert_absent":
                # negative screen assertion over the whole recording: the
                # pattern must never have been rendered (not-run mandatory)
                pending.pop(0)
                hit = re.search(step["pattern"], plain)
                steps.append({"op": "assert_absent", "pattern": step["pattern"],
                              "ok": hit is None,
                              **({} if hit is None else {"error": "pattern appeared"})})
                continue
            else:
                steps.append({"op": op, "ok": False, "error": "unknown op"})
                pending.pop(0)
                continue

        fdmax = master
        r, _, _ = select.select([master], [], [], 0.15)
        if master in r:
            try:
                chunk = os.read(master, 65536)
            except OSError:
                chunk = b""
            if not chunk:
                # child closed its side. Text steps may already be satisfied by
                # output that arrived just before the exit; evaluate them once
                # against the buffer before declaring anything "not run".
                still_pending = []
                for step in pending:
                    if step.get("op") == "expect" and re.search(step["pattern"], plain):
                        step_started[0] = None
                        steps.append({"op": "expect", "pattern": step["pattern"],
                                      "since_mark": mark_base[0] > 0, "ok": True})
                    else:
                        still_pending.append(step)
                pending = still_pending
                break
            text = chunk.decode("utf-8", errors="replace")
            buf += text
            pl = plain_text(text)
            plain += pl
            # raw bytes go to the recording; stripped text goes to the log
            cast.write(json.dumps([ts(), "o", text]) + "\n")
            log.write(pl)
        else:
            # idle: reap the child if it exited and no expects remain
            done, status = os.waitpid(pid, os.WNOHANG)
            if done == pid and not pending:
                exit_code = os.waitstatus_to_exitcode(status)
                break

    if exit_code is None:
        try:  # stop the child first; a hung PTY child must not block us
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        for _ in range(50):  # bounded; a kernel-stuck (E-state) child never reaps
            done, status = os.waitpid(pid, os.WNOHANG)
            if done == pid:
                exit_code = os.waitstatus_to_exitcode(status)
                break
            time.sleep(0.1)
        else:
            stuck_exit = True

    os.close(master)
    cast.close()
    log.close()

    # A step the CLI never gave the scenario time to run (it exited or closed
    # the pty first) is a failure, not an implicit pass.
    for step in pending:
        steps.append({"op": step.get("op"), "pattern": step.get("pattern"),
                      "keys": step.get("keys"), "ok": False,
                      "error": "not run: the CLI exited before this step"})

    expected = scenario.get("exit_code")
    exit_ok = (
        expected is None or exit_code == expected
        or (isinstance(expected, (list, tuple)) and exit_code in expected)
    )
    all_ok = (not timed_out) and (not stuck_exit) \
        and all(s.get("ok") for s in steps) \
        and exit_ok
    report = {
        "scenario": scenario["name"],
        "size": size_name,
        "command": " ".join(argv[1:]),
        "exit_code": exit_code,
        "expected_exit_code": expected,
        "timed_out": timed_out,
        "child_stuck_exiting": stuck_exit,
        "ok": all_ok,
        "sandbox": sbx_root if keep else None,
        "steps": pre_steps + steps,
        "cast": cast_path,
        "log": log_path,
        "doubles_log": env["SUITUP_DOUBLES_LOG"],
        "fetch_log": env["SUITUP_FETCH_LOG"],
    }
    for name in ("doubles.log", "fetch.log"):
        src_log = os.path.join(sbx_root, name)
        if os.path.exists(src_log):
            shutil.copy(src_log, os.path.join(run_dir, name))
    with open(os.path.join(run_dir, "report.json"), "w") as fh:
        json.dump(report, fh, indent=2)
    if not keep:
        shutil.rmtree(sbx_root, ignore_errors=True)
    return report, buf


# ---------------------------------------------------------------- entry

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    acc = os.path.dirname(here)
    repo = os.path.dirname(os.path.dirname(acc))
    sys.path.insert(0, os.path.join(acc, "scenarios"))
    import scenarios as sc

    ap = argparse.ArgumentParser(description="suitup true-CLI PTY acceptance driver")
    ap.add_argument("--scenario")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--size", choices=sorted(ALLOWED_SIZES), default=None)
    ap.add_argument("--out", default=os.path.join(
        os.environ.get("TMPDIR", tempfile_dir()), "suitup-acceptance"))
    ap.add_argument("--repo", default=repo)
    ap.add_argument("--keep", action="store_true", help="keep sandbox for --reuse")
    args = ap.parse_args()

    if args.list:
        for s in sc.SCENARIOS:
            print(f"{s['name']:32s} default_size={s.get('size', '80x24')}  {s.get('purpose','')}")
        return

    scen = next((s for s in sc.SCENARIOS if s["name"] == args.scenario), None)
    if scen is None:
        ap.error(f"unknown scenario {args.scenario!r}; try --list")
    size = args.size or scen.get("size", "80x24")
    os.makedirs(args.out, exist_ok=True)
    keep = args.keep or scen.get("keep", False)
    report, _ = run_scenario(scen, args.repo, size, args.out, keep=keep,
                             reuse=scen.get("reuse"))
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["ok"] else 1)


def tempfile_dir():
    import tempfile
    return tempfile.gettempdir()


if __name__ == "__main__":
    main()

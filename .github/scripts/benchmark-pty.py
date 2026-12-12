"""Measure warm ZLE input latency in the workflow's prepared login shells."""

import errno
import fcntl
import json
import os
from pathlib import Path
import select
from statistics import median
import struct
import subprocess
import sys
import termios
from time import monotonic


def expect(fd, marker):
    deadline = monotonic() + 20
    output = bytearray()
    while marker not in output:
        if not select.select([fd], [], [], max(0, deadline - monotonic()))[0]:
            raise TimeoutError(f"Waiting for {marker!r}: {output[-500:]!r}")
        try:
            chunk = os.read(fd, 8192)
        except OSError as error:
            if error.errno != errno.EIO:  # Linux signals PTY EOF via EIO.
                raise
            chunk = b""
        if not chunk:
            raise RuntimeError(f"Shell closed before {marker!r}: {output[-500:]!r}")
        output.extend(chunk)


def echo_time(fd, start, character):
    # ZLE enables bracketed paste after taking over the tty. Sending earlier
    # could measure the kernel's line discipline echo instead of the editor.
    expect(fd, b"\x1b[?2004h")
    os.write(fd, character)
    expect(fd, character)
    return (monotonic() - start) * 1000


def sample(home):
    env = {
        "HOME": str(home), "ZDOTDIR": str(home), "PATH": os.environ["PATH"],
        "TERM": "xterm-256color", "LANG": "C.UTF-8",
        "SUITUP_STARTUP_REPORT_THRESHOLD_MS": "999999",
    }
    master, slave = os.openpty()
    try:
        with os.fdopen(slave, "rb") as tty:
            fcntl.ioctl(tty, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
            start = monotonic()
            shell = subprocess.Popen(
                ["zsh", "-il"], cwd=home, env=env, stdin=tty, stdout=tty, stderr=tty,
                start_new_session=True, preexec_fn=lambda: fcntl.ioctl(0, termios.TIOCSCTTY, 0),
            )
        try:
            startup = echo_time(master, start, "甲".encode())
            os.write(master, b"\x15reload-zsh")  # erase the probe with Ctrl-U
            expect(master, b"reload-zsh")
            start = monotonic()
            os.write(master, b"\r")
            reload = echo_time(master, start, "乙".encode())

            # The success token must come from execution, never the echoed input.
            os.write(master, (
                b"\x15[[ $? == 0 && $SUITUP_BENCH_LOADS == 2 && -o login ]] && "
                b"(( __p9k_enabled && $+functions[p10k] )) && "
                b"print -r -- SUITUP_''OK; exit $?\r"
            ))
            expect(master, b"SUITUP_OK")
            if shell.wait(timeout=10) != 0:
                raise RuntimeError(f"Zsh exited with {shell.returncode}")
            return {"startup_ms": startup, "reload_ms": reload}
        finally:
            if shell.poll() is None:
                shell.kill()
                shell.wait()
    finally:
        os.close(master)


def main():
    runs = 10
    results = {}
    report = [
        "### Warm interactive login (`zsh -il`, PTY)", "",
        f"Median of {runs} runs to first character echo, from launch or from Enter on `reload-zsh`.", "",
        "| Revision | New shell | Reload |", "| --- | ---: | ---: |",
    ]
    for label, revision in zip(("current", "main", "previous"), sys.argv[1:], strict=True):
        home = Path(os.environ["RUNNER_TEMP"]) / f"home-{label}"
        print(f"Measuring {revision}", flush=True)
        sample(home)  # warm up the interactive prompt and history
        samples = [sample(home) for _ in range(runs)]
        medians = {key: median(row[key] for row in samples) for key in samples[0]}
        results[revision] = {"median": medians, "samples": samples}
        report.append(f"| {revision} | {medians['startup_ms']:.1f} ms | {medians['reload_ms']:.1f} ms |")

    Path("pty-benchmark.json").write_text(json.dumps(results, indent=2) + "\n")
    Path("pty-benchmark.md").write_text("\n".join(report) + "\n")


if __name__ == "__main__":
    main()

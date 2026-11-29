# Process doubles

Deterministic, offline stand-ins placed first on `PATH` by the PTY driver.
Each double appends `name args...` to `$SUITUP_DOUBLES_LOG` so reports can
prove what the CLI tried to run. None of them touch the network, real
package managers, or the user's environment. `defaults` and `killall`
exist so the Dock step can never rewrite the real Dock plist or kill the
user's Dock during a run.

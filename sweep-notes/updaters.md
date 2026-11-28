# Launch sweep: updaters and commands

All brain-only; tests in `brain/test/updates-runs.test.ts` and `brain/test/commands-closed.test.ts`. Each updater test
was run against the old code too (patch reversed) and failed there.

### updaters-publish-during-run
A publish while the old source ran got the old run's result, and the new source waited a whole cadence (the old run's
end set `ranAt` and cleared `fresh`). `runUpdate` now remembers the hash a run is of: a caller arriving after the
source changed waits for that run and gets the new one's, and the end of a stale run clears `ranAt` and runs the new
source at once. Test "a source published while the old one runs…".

### updaters-follows-change-lost
A change to a followed file during a run started by publish, the clock or ⌘R set `again`, which only a run started by
`changed()` read. The end of every run (`runUpdate`'s finally) now reads `again`. Test "a followed file that changes
during a run started by anyone…".

### updaters-describe-sticks
An updater whose describe failed once (a timeout on a busy start) stayed invalid until republished. A run the person
asks for (`why: "asked"`: Try again, ⌘R, run_update) now describes an invalid updater again first (`describeAgain`).
Test "an updater that could not be read is read again…".

### updaters-new-key-no-rerun
Storing a key did nothing for the updater failing for want of it. `setSecret` tells listeners (`onSecretSet` in
`secrets.ts`), and `updates.ts` reruns each failing, unpaused updater that names that secret. Covers Settings › Keys
and the agent's secret card. Test "storing the secret a failing updater names runs it again".

### updaters-clock-back
Times kept while the clock was ahead put every run off until the clock caught up, and showed "updated in the future".
`tick()` sets any kept time later than now to now (`settleClock`), then schedules as before. Test "times from a clock
that was ahead are now".

### updaters-missing-folder-message
A command in a space whose folder was moved failed as "could not start: spawn /bin/zsh ENOENT". `runCommand` checks
the folder first and refuses with "The folder … of this space is gone. Move it back, or change the space's folder.",
which the Command button shows where it shows any refusal. Test "a command whose folder is gone…".

### updaters-windows-stop
`stop()` signalled a process group (`process.kill(-pid)`), which Windows refuses, so Stop and timeouts did nothing
there. On Windows it now runs `taskkill /pid <pid> /T /F` (falling back to killing the child). Read only: not tried on
the PC.

# Conditional Schedules for Paseo

Run code on a cron schedule. Use the exit code to decide whether to start an agent, run another command or send a notification.

![Dashboard showing example jobs](assets/screenshot.png)

## Set up

On the daemon host with Paseo 0.22.3 or later and npm, review the code and run

```sh
paseo plugin install git:haar09/paseo-conditional-schedules
```

## Manage jobs in Paseo

Open **Conditional schedules** in the sidebar. Select **New job** to create a schedule or **Edit** on a job to change it. Changes take effect when saved. New jobs start active at the next scheduled time. You can pause an existing job before editing. Deleting a job requires confirmation and leaves any linked native Paseo schedule intact.

![Editing a conditional job](assets/editor.png)

For a first check on a POSIX host, choose a 15-minute cadence. Enter `test` as the check executable and add `-f` and `build.ready` as two separate arguments. Choose a notification and enter `Build is ready`. Save, then press **Run now**. The check skips unless the file exists in the daemon user's home.

### File configuration

The editor saves to `$PASEO_HOME/plugin-data/conditional-schedules/jobs.json` (normally under `~/.paseo`). If you edit that file manually, run `paseo plugin reload conditional-schedules`. The editor checks for file changes and stale forms before writing. Wait for a running job to finish before changing or deleting it.

## Trigger a prompt conditionally

1. Create a Paseo schedule containing the prompt, model and working directory. Find its ID with `paseo schedule ls`.
2. Run `paseo schedule pause <id>` to prevent the original cadence from also launching agents.
3. Choose **New job**, set a check executable and select **Paseo schedule** as the action. Enter the native schedule ID. Here is the equivalent entry in the file’s `jobs` array.

```json
{
  "id": "queue",
  "name": "Review failed builds",
  "cron": "*/15 * * * *",
  "check": ["/opt/checks/queue-has-work"],
  "timeoutSeconds": 3600,
  "action": { "schedule": "abc12345" }
}
```

The action calls `paseo schedule run-once <id> --json` using the daemon environment. A CLI timeout can leave the agent running. Check the original schedule's logs before retrying.

## Job reference

- Use a unique alphanumeric ID, with optional hyphens and underscores. Use five cron fields and an IANA timezone (default UTC).
- `check` is optional. Exit 0 passes, 1 skips and other codes fail. A missing executable or timeout fails closed.
- Set `"onChange": true` to require nonempty output from a passing check. The first value passes. Later runs compare trimmed stdout with the last successful action's SHA-256 digest.
- Choose one action. `{"command":["/opt/tools/archive","--daily"]}` runs a program. `{"schedule":"abc12345"}` runs a native schedule. `{"notify":"New release {{output}}"}` includes the check output in a Paseo notification. Only use that placeholder with public data.
- Commands are argument arrays with no shell expansion. Set `cwd` to override the daemon user's home. The default timeout is 300 seconds per process, configurable from 1 to 86400. Keep stdout under 65536 characters. Stderr is discarded.
- The sidebar shows status and allows pause, resume and confirmed manual runs. Pause prevents future starts. Resume schedules the next future tick. Manual runs still evaluate conditions.
- State lives beside the configuration in `state.json`. One instance per daemon home is supported. A job skips overlapping ticks. After downtime, one overdue run per active job is attempted. Interrupted actions are not automatically replayed. Use idempotent scripts for external side effects.
- A malformed job prevents loading the entire configuration. Check `paseo plugin logs conditional-schedules`. Use a new ID when replacing an unrelated job.

## Trust and development

Paseo plugins run unsandboxed. Protect the jobs file and executables. Only install on hosts where all connected clients are trusted to read job arguments, edit commands and run programs as the daemon user. Keep secrets in host-managed credentials. Git installation runs npm ci for the locked Croner runtime dependency with install scripts disabled. A directory install requires installing dependencies yourself.

```sh
npm ci --legacy-peer-deps --ignore-scripts
npm test
npm run typecheck
```

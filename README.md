# Conditional Schedules for Paseo

Run code on a cron schedule. Use the exit code to decide whether to start an agent, run another command or send a notification.

![Dashboard showing example jobs](assets/screenshot.png)

## Set up

On the daemon host with Paseo 0.22.3 or later and npm, review the code and run

```sh
paseo plugin install git:haar09/paseo-conditional-schedules
```

Open **Conditional schedules** in the sidebar. It shows the path to the host configuration, normally `~/.paseo/plugin-data/conditional-schedules/jobs.json`. The plugin starts empty. Create that file as the daemon user with permissions 0600. For a first check on a POSIX host, use

```json
{
  "jobs": [
    {
      "id": "ready",
      "name": "Build ready",
      "cron": "*/15 * * * *",
      "timezone": "Europe/Istanbul",
      "check": ["test", "-f", "build.ready"],
      "action": { "notify": "Build is ready" }
    }
  ]
}
```

Run `paseo plugin reload conditional-schedules` after editing. Press **Run now** to check immediately. This example skips unless a file named `build.ready` exists in the daemon user's home. It sends a notification each time the file is present.

## Trigger a prompt conditionally

1. Create a Paseo schedule containing the prompt, model and working directory. Find its ID with `paseo schedule ls`.
2. Run `paseo schedule pause <id>` to prevent the original cadence from also launching agents.
3. Add a job like this to the array. Replace the ID and executable with your own.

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

Paseo plugins run unsandboxed. Protect the jobs file and executables. Clients can trigger configured jobs. Keep secrets in host-managed credentials. Git installation runs npm ci for the locked Croner runtime dependency with install scripts disabled. A directory install requires installing dependencies yourself.

```sh
npm ci --legacy-peer-deps --ignore-scripts
npm test
npm run typecheck
```

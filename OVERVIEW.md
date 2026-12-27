Run a local check on a timer. If it passes, start an existing Paseo schedule, run a command or send a notification. For example, check a build queue every 15 minutes and start an agent only when work is waiting.

Open Conditional schedules in the sidebar to see the last outcome and next run, pause or resume a job, or run its check now. Create and edit jobs in the same screen. Saves apply immediately. Deletion requires confirmation. Each job has a five-field cron expression and an optional IANA time zone. Change detection can suppress repeated results across daemon restarts.

Requires Paseo 0.22.3 or later and npm. Git installation uses npm to install the locked Croner dependency with lifecycle scripts disabled. Schedule actions need the Paseo CLI on the daemon's PATH. Pause the original schedule to prevent independent runs.

Commands run with the daemon user's permissions and environment. Protect the configuration file and use only trusted scripts. Connected clients can read job arguments and schedule arbitrary host commands. Use this plugin only with trusted clients. Keep credentials outside job arguments. The plugin stores timing, status and optional output hashes locally. A notification can include check output if explicitly configured. Scheduled agents can send prompts and tool results to their configured providers.

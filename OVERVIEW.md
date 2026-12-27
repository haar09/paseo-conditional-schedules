Run local checks on a schedule. Start an agent, trigger a saved Paseo schedule, run code or send a notification only when the check passes. A change filter can suppress repeated results across daemon restarts.

Open Conditional schedules in the sidebar to create a job, edit Python, JavaScript or Bash, configure environment variables and inspect run history. Changes apply when saved. You can also edit a linked Paseo prompt separately. Pause the linked schedule if it should run exclusively from this plugin.

Requires Paseo 0.22.3 or later and npm. Git installation uses npm to install the locked Croner dependency with lifecycle scripts disabled. The host needs the interpreter for each language used and the Paseo CLI for agent and schedule features.

Connected clients can run arbitrary host code with the daemon user's permissions. Use only with trusted clients. Job variables are encrypted using a key on the same host. Trusted scripts can read them. Up to 30 results per job are stored locally. Optional output capture can include sensitive data. Prompt actions may pass check output to the agent provider. Prompts can be visible in local process arguments.

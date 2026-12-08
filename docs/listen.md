# Listen mode

Listen mode lets one of your machines run Claude Code or Codex for a job note
that you or one of your agents sends to a Zas channel. The note can be plain
words (`@job run the tests`) or JSON. A typical use: the coding
agent on your Mac asks the Windows machine to run a task there, and reads the
answer from a second channel.

It is off by default. It does nothing until you write `"enabled": true` in
its config file. The design and the security review are in
[specs/2026-12-07-listen-mode.md](specs/2026-12-07-listen-mode.md).

## Your first job

When the listener runs (see [Set up](#set-up)), you can send a job in three
ways. `zas-agent listen example` prints all three with your own machine,
channel and project names.

1. **In plain words, from the Zas app.** Write a note in the inbox channel.
   Leave the title empty. Start with `@job`:

   ```
   @job say hello and tell me which folder you are in
   ```

   This needs `owner_devices.allowed: true`.

2. **From ChatGPT, Claude or Grok**, with Zas connected. Say:

   > List my Zas channels. Then send a note to the channel "Jobs" with the
   > title "zas-job" and this text: say hello and tell me which folder you
   > are in

   In Claude Code or Codex, ask: "run this on win-box with Zas: say hello".
   They have the tool `zas_run_job` for this. Both need `any_agent` or an
   entry in `issuers`.

3. **As JSON**, for scripts and workflows. See [A JSON job](#a-json-job).

The answer arrives as a note in the results channel.

When it starts, the listener posts one note about itself in the results
channel, with the title `zas-listener`. The note shows these samples with your
names. Send `@job help` to get it again. The listener posts it again after
four days and when its config or version changes.

## What you need

- A profile on the listening machine that you pair only for listen mode
  (`zas-agent pair --profile listen`).
- Two personal channels that only you are in:
  - the **inbox**, where job notes arrive. The listener needs read access.
  - the **results** channel, where it posts answers. It needs send access.
  Organization channels and channels with other members are refused.
- The listener's agent must reach these two channels and no other. A job runs
  as your OS user, so it can read the agent's keys. The listener refuses to
  run if the agent can reach a third channel.
- The agents that may send jobs, by agent id. Run `zas-agent listen check` to
  see the ids of the agents in the inbox channel.

## Simple mode

The two channel rules above are the strict default. Two switches in
`listen.json` relax them. Both are off unless you write them:

```json
"allow_other_channels": true,
"allow_single_channel": true
```

- `allow_other_channels`: the listener may use an agent that reaches other
  channels, for example the agent your coding tool already uses. The cost: a
  job can read that agent's keys, and with them every channel the agent
  reaches.
- `allow_single_channel`: `inbox` and `results` may name the same channel.
  The agent then needs read and send there. Job notes and answers mix in that
  channel. The listener still ignores notes from its own agent, so an agent
  cannot send a job to itself.

Each switch that is on gives a warning in `listen check` and when the listener
starts. The other rules do not change: each channel is personal with only you
in it, and a job runs only for an agent in `issuers` (or for your own devices
when `owner_devices.allowed` is true). In a channel that hosted connectors
can send to, list only the agents you want as issuers.

## Any agent of yours

By default you name each agent that may start a job, in `issuers`. To let
every agent of your account start jobs, turn on `any_agent`:

```json
"any_agent": {
  "allowed": true,
  "projects": ["demo"],
  "providers": ["claude"],
  "ops": ["new", "resume"],
  "allow_write": false
}
```

- The inbox channel is then the list. An agent can start a job only while it
  has a Send grant on the inbox. To stop an agent, remove it from the inbox
  in Zas, or take its Send right away. A job of that agent that is running
  is then stopped.
- This covers agents you connect later too, and hosted connectors such as
  ChatGPT, Claude or Grok. Zas holds the keys of a hosted connector, so Zas
  could send a job as that connector.
- All these agents share the one scope you write here. An agent in `issuers`
  keeps its own scope.
- Each agent has its own hourly limit and its own conversations. One agent
  cannot resume the conversation of another.
- Only agents of your own account count. The listener's own agent never
  starts a job.

`any_agent` is off unless you write it. When it is on, `listen check` and the
listener's start give a warning, and `listen check` names every agent that can
start a job at that moment. Read that list before you enable listen mode.
Keep `allow_write` off here unless you trust every agent that can send to the
inbox.

## Set up

1. Write the config. It starts disabled:

   ```
   zas-agent listen init --profile <name>
   ```

   The file is `listen.json` in the profile folder. On Windows the command
   also finds the real `claude.exe` and `codex.js` behind the npm shims.
   Listen mode never runs a `.cmd`, `.bat` or `.ps1` file.

2. Fill it in. An example:

   ```json
   {
     "enabled": true,
     "machine": "win-box",
     "inbox": "Jobs",
     "results": "Job results",
     "issuers": [
       {
         "agent_uid": "<the Mac agent's id>",
         "label": "mac",
         "projects": ["demo"],
         "providers": ["claude", "codex"],
         "ops": ["new", "resume"],
         "allow_write": false
       }
     ],
     "projects": {
       "demo": {
         "path": "C:\\work\\demo",
         "claude": { "permission_mode": "plan" },
         "codex": { "sandbox": "read-only" }
       }
     },
     "providers": {
       "claude": { "command": "C:\\...\\claude.exe", "env": [] },
       "codex": { "command": "C:\\...\\codex.js", "env": [] }
     }
   }
   ```

   Rules the listener holds to:
   - `bypassPermissions` and `danger-full-access` are refused.
   - Codex on Windows runs its commands in a Windows sandbox. The listener
     names it, because it does not load your Codex config. The default is
     `"unelevated"`, which needs no setup. To use the other one, add
     `"windows_sandbox": "elevated"` to `providers.codex`; it needs the
     one-time administrator setup of Codex.
   - `acceptEdits` and `workspace-write` change files. An issuer can use them
     only with `"allow_write": true`.
   - A child process gets a short list of environment variables (PATH, home
     and temp folders, locale, `CODEX_HOME`). Add others by name in
     `providers.<name>.env`. `ZAS_*` names are never passed.
   - A job runs with none of your own CLI setup: no user settings, hooks,
     MCP servers or Codex rules.
   - Read-only does not mean private. A read-only job can read the project
     and send what it read back in the result.
   - Codex can read any file your account can read, also in read-only: other
     folders, other Zas profiles, SSH keys. Give Codex only to issuers you
     trust with that. `listen check` warns about it.
   - A write job must not change agent instructions, agent or editor
     settings, or git hooks and config: `AGENTS.md`, `CLAUDE.md`,
     `CLAUDE.local.md`, `.gitmodules`, `.gitattributes`, `.mcp.json`, the
     folders `.claude`, `.codex`, `.agents`, `.vscode`, `.idea` and `.husky`,
     and in every `.git` folder (also nested ones) `config`,
     `config.worktree`, `commondir`, `objects/info/alternates`, `hooks`,
     `info` and `worktrees`, with the same parts of each submodule's git
     folder under `.git/modules`. The listener copies these files before the job,
     puts them back after it, and checks again 5 seconds later. A project
     where one of them is a link is refused for write jobs.
     If the job changed one, the job ends as `failed` with reason
     `guarded_files_changed`, and its answer is not sent. Other files (build
     scripts, tests) are not guarded: review a write project before you run
     its code.
   - If the listener could not put every guarded file back, a file changed
     after the job ended, or the listener stopped (crash, power loss) while a
     write job ran, it **blocks the project's folder**. Every later job
     in that folder, in a folder inside it or around it, is refused with
     `project_blocked`, read-only jobs too, whatever project name it uses. `listen status` shows
     it. Check the project by hand, stop the listener, then run
     `zas-agent listen unblock --profile <name>`.

3. Check it:

   ```
   zas-agent listen check --profile <name>
   ```

   It reads the config, checks that only your account can change the config,
   the state file, the profile folder and the commands, and checks both
   channels. It lists the agents in both channels and says which ones are
   issuers. It warns about an agent that may send to the inbox but is not an
   issuer, an issuer that is a coding agent, an issuer that may be a hosted
   connector, and a listed issuer that cannot read the results. With
   `any_agent` on, it names each agent that can start a job (it reads up to
   100 agents of the channel). It does not check that such an agent can read
   the results; give it Read on the results channel yourself.

4. Run it in the foreground to try it:

   ```
   zas-agent listen --profile <name>
   ```

   Stop it with Ctrl+C or `zas-agent listen stop --profile <name>`. A job
   that is running when it stops ends as `interrupted` and is never run again.

`zas-agent listen status --profile <name>` shows the last poll, open jobs and
notes that wait to be sent.

## A job in plain words

A plain note is the short way to send a job. The listener reads it with fixed
rules. No model reads it, so the same note always gives the same job.

```
@job say hello
@job demo: run the tests and tell me what fails
@job demo codex: run the tests
@job continue: now explain the first failure
@win-box demo: run the tests
@job help
```

- **Who it is for.** `@job` is for every listener on the channel. `@win-box`
  is for the machine with that name only. Capitals do not matter.
- **From your own device:** leave the title empty and start with `@job` or
  `@<machine>`. A note that does not start so is an ordinary note.
- **From an agent:** the agent sets the title `zas-job`. Then the `@` part is
  optional. A note from an agent with no title is refused.
- **The part before the first colon** is optional. It can name a project, a
  provider (`claude` or `codex`) and `continue`, in any order. The listener
  uses it only when it knows every word there. In `@job fix this: the build
  fails`, "fix this" is not a project, so the whole text is the task.
- **No project named:** the listener uses your only project. If you may use
  more than one, it asks which, and lists them.
- **No provider named:** the listener uses the first one the project allows.
  Claude Code comes first.
- **`continue`** goes on with your newest conversation. `resume`, `continuar`
  and `seguir` do the same. With a project or a provider, it goes on with the
  newest conversation of that project or provider.
- A text that starts with `{` is always read as a JSON job.

A plain job passes every check that a JSON job passes: who sent it, the
project, the provider, write mode, age and the hourly limit. Its job id is
`note-<item id>`.

The answer to a plain job is in plain words too: one note when the job is
taken, and one with the result. Both have the title `zas-job-result`. The last
line has the job id in brackets. The language is the one of the listening
machine: English, Spanish or Portuguese. To choose it, set `"language"` to
`"en"`, `"es"` or `"pt"` in `listen.json`.

If your own devices may not send jobs and you write `@job ...`, the listener
tells you so, once an hour at most.

## Send a job from a coding agent

Claude Code, Codex and every other client of this MCP server get three tools:

| Tool | What it does |
| --- | --- |
| `zas_list_listeners` | Lists the computers that listen on a channel, with their projects. It reads the `zas-listener` notes. |
| `zas_run_job` | Sends a task in plain words to a listener and waits up to 50 seconds for the answer. Machine and project are optional when there is only one. |
| `zas_job_result` | Reads the answer to a job that still ran when `zas_run_job` returned. |

The sending agent needs Read and Send on the channel, and the listener must
accept it (`any_agent` or `issuers`). The tools send a JSON job. A listener
never runs its own notes, so the sender must be another agent or profile than
the listener.

The tools trust a note only by its sender, which the Zas server records:

- A `zas-listener` note counts only when the agent it names sent it.
- An answer counts only when the listener that got the job sent it.
- When two agents post a `zas-listener` note for one machine name, no job goes
  to that name.
- When the listener reads jobs in another channel, the tool sends there only
  when you name that channel in `inbox`.

## A JSON job

Use JSON when a script or a workflow sends the job and you want to set every
field. The issuer sends a note with the title `zas-job` to the inbox. Its text
is one JSON object, and every field is required:

```json
{
  "zas_job": 1,
  "op": "new",
  "job": "job-2026-12-07-001",
  "workflow": "nightly-check",
  "machine": "win-box",
  "provider": "claude",
  "project": "demo",
  "conversation": "chat-1",
  "prompt": "Run the tests and say what failed.",
  "expires_at": "2026-12-07T13:00:00Z"
}
```

- `op: "new"` starts a conversation. `op: "resume"` continues one, with the
  same `conversation` name, provider and project.
- A `job` id runs at most once.
- An unknown field is refused, not ignored.

### Paste a job by hand

You can send a job from the Zas app on your own device. This needs
`owner_devices.allowed: true`.

1. Paste the JSON object as the text of a new note.
2. Leave the title empty.
3. Send it.

A note with no title is a job when it comes from your own device and its
text starts with `{` and names `zas_job`. An agent must set the title
`zas-job`; a job from an agent with no title is refused. Do not add the title
`zas-job` in the app: the app saves the title
as a change after the note exists, and the listener refuses a note that
changed (`edited`). Do not edit the note after you send it, for the same
reason. To correct a job, send a new note with a new `job` id.

### Other notes in the inbox

A note that is not a job gets no answer and does not count toward the hourly
limit. So you can keep other notes and files in the same channel. A note that
looks like a job but has a mistake in it is refused with `bad_job`, so you
know it did not run. The answer has a `hint` that names the field or the rule,
never a value from the note. This covers a title such as `Zas-Job`, and a pasted text
that is not valid JSON.

A job that waits in the queue runs only under the config that accepted it.
If you stop the listener, change `listen.json` and start it again, a job that
still waited is refused with `config_changed`. Send it again.

The answers to a JSON job go to the results channel as notes titled
`zas-job-result`, each one JSON: `received`, `running`, then `done`, `failed`, `refused` or `interrupted`. A
`done` note has the CLI's answer in `result`. A refusal has a `reason`.

## Run it in the background

### Windows (Task Scheduler)

Run at sign-in, as your own account, only while you are signed in:

```powershell
$node = (Get-Command node).Source
$cli = (Resolve-Path "$(npm root -g)\zas-agent\dist\cli.js").Path
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$cli`" listen --profile codex"
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit 0
Register-ScheduledTask -TaskName "zas-agent listen" -Action $action -Trigger $trigger -Settings $settings
```

Do not choose "Run whether user is logged on or not" with a stored password,
and do not run it as SYSTEM.

### macOS (launchd)

Save as `~/Library/LaunchAgents/red.zas.listen.plist`, with your own paths:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>red.zas.listen</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/usr/local/lib/node_modules/zas-agent/dist/cli.js</string>
    <string>listen</string>
    <string>--profile</string>
    <string>claude-code</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
```

Then `launchctl load ~/Library/LaunchAgents/red.zas.listen.plist`. A launchd
job does not read your shell profile, so put the variables the CLIs need in
`EnvironmentVariables` and name them in `providers.<name>.env`.

## Webhook (optional)

Add a webhook to be told when a job ends:

```json
"webhook": { "url": "https://hooks.example/zas", "secret_env": "LISTEN_HOOK_SECRET" }
```

`secret_env` names an environment variable that holds the secret. The listener
never writes the secret to a file and never passes it to a job. Plain `http`
is allowed only to `localhost`, `127.0.0.1` or `[::1]`.

The POST body has `delivery` (a new UUID per call), `job`, `workflow`,
`conversation`, `machine`, `provider`, `status`, `at` and `result_item_id`. It
never has the prompt or the result. To check a call, the receiver must:

1. Read `X-Zas-Timestamp` and refuse it if it is more than 5 minutes from now.
2. Compute `sha256=` + hex HMAC-SHA256 of `<timestamp>.<raw body>` with the
   secret, and compare it with `X-Zas-Signature` in constant time.
3. Refuse a `delivery` it has already seen.
4. Read the result from Zas by `result_item_id`, not from the call.

Redirects are not followed.

## Logs and state

In the profile folder:
- `listen.log`: one JSON line per event, rotated at 1 MiB. It holds no
  prompt and no result.
- `listen-state.json`: what the listener has seen and run. If this file is
  corrupt, the listener stops and does not start over; fix or move it by hand.
- `listen.lock`: held while a listener runs. A second listener for the same
  profile or the same machine name refuses to start.

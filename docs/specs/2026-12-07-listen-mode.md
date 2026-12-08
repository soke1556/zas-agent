# Listen mode: start and resume local Claude Code and Codex sessions from Zas

Status: spec, revision 3 (after security review passes 1 and 2, and a final
self-check). Local branch
`feat/listen`. Source: the draft issue "Add an opt-in listener to start and
resume local Claude Code and Codex sessions", posted to the Zas channel
"Claude Code" on 2026-12-07. The issue is not published on GitHub.

## 1. Goal

A person asks a trusted issuer (for example Grok through the hosted Zas
connector) to start a Claude Code session on one machine, start a Codex task on
another machine, and later continue either conversation by name. No terminal
window stays open. Only `zas-agent listen` runs between jobs.

Existing MCP use does not change. `zas-agent` (serve) never polls and never
runs a job. Listen mode starts only when the person runs `zas-agent listen` and
the local config says `"enabled": true`.

## 2. Facts this design relies on (checked in code on 2026-12-07)

- Only the Zas API writes item rows (`firestore.rules`: `links` has
  `allow write: if false`). `POST /links` and the v2 upload commit stamp
  `sender` (the owner account) and, for an agent caller, `agent` (the agent
  uid) from the caller's credential. An upload session is bound to the agent
  that opened it.
- `PATCH /links/:cid/:id` lets the channel owner, the sending account, or the
  agent named in `agent` re-seal an item. An agent caller is its own uid, so an
  agent can re-seal only its own items. A PATCH keeps `agent` and changes
  `updateTime`.
- The overwrite route replaces `sender` with the caller and deletes `agent`.
  It also changes `updateTime`.
- Accepted drop-off and request uploads carry `sender` set to an organization
  pool, and the fields `outside`, `dropoff_id` or `pedido_id`.
- The channel's agent roster `accounts/<owner>/channels/<cid>/agents/<uid>` is
  readable by anyone who may read the channel (agents and human members). It
  holds `status` (`pending|active|refused|revoked`), `send`, `read`, `name`,
  `kind`.
- Revocation is not atomic. The agent's own document turns `revoked` first;
  the grant rows follow in chunked batches. `remove` deletes the grant rows.
  The agent document is owner-only, so a listener cannot read it.
- An agent may read the channel document (`organization_managed`) and its
  `members` list.
- **A hosted issuer is sealed by the Zas service.** For Grok, ChatGPT and
  Claude web, the Zas custodian holds the issuer's keys and seals its notes on
  the server. For those issuers, "the server cannot change sealed content" is
  false: the Zas service is the issuer.
- `claude -p` (2.1.322) accepts `--session-id <uuid>`, `--resume <id>`,
  `--output-format json`, `--permission-mode`, `--setting-sources ""`,
  `--strict-mcp-config`, `--mcp-config <json>` and `--settings <file>`, and
  reads the prompt from stdin (all accepted in a probe on 2026-12-07). On
  Windows the npm `claude.cmd` shim calls a native `claude.exe`.
- `codex exec` (0.167.1) accepts `-s <sandbox>`, `--ignore-user-config`,
  `--ignore-rules`, `--skip-git-repo-check`, `--json`, `-` (prompt from
  stdin) and `codex exec resume <id>`. Its JSONL output starts with a
  `thread.started` event that names the thread id. The npm `codex.cmd` shim
  runs `node codex.js`. Checked with the real CLI on 2026-12-07:
  - `exec resume` has no `-s` option of its own. `-s` belongs to `exec`, so it
    must come before `resume`: `exec -s <sandbox> resume <id> ...`.
  - With `--ignore-user-config`, Codex does not know the folders the person
    trusted, and refuses a folder that is not a git repository. The listener
    passes `--skip-git-repo-check`: the project list in `listen.json` is the
    trust list.
  - A `new` job and then a `resume` of its thread kept the conversation.
  - Codex read-only can read files outside the project.

## 3. Trust model

A job runs only if every check below passes. Each check fails closed.

1. **Local opt-in.** The config file exists, parses, has `enabled: true`, and
   has the same hash as when the listener started (a changed file stops new
   launches until restart).
2. **Right channel.** The row is in the configured inbox channel. At start the
   listener checks that the inbox and the results channel are two different
   channels (unless `allow_single_channel` is on, see section 5), each owned by this agent's `owner_uid`, not managed by an
   organization, and with no member other than the owner. It checks again
   every 10 minutes and pauses launches if one fails.
3. **Plain metadata first.** Before decrypting, the row is dropped if it has
   any of `outside`, `overwrite_from`, `nearby_delivery_id`, `dropoff_id` or
   `pedido_id`.
4. **Server-attested issuer.** The row's `sender` equals `owner_uid`. Then
   either:
   - the row's `agent` is a uid in `issuers`, and it is not this listener's
     own uid; or
   - (0.13.3) the row's `agent` is any other uid that is not this listener's
     own, and `any_agent.allowed` is true. Default: false. The server sets
     `agent` and `sender`, so this is an agent of the same account. The uid
     must have the form of an agent uid (6 to 128 letters, digits, `_` or
     `-`); any other value is dropped, so it can never equal `owner`, the
     issuer id of a person's device, which skips check 13. Check 13
     then decides: the agent's own grant on the inbox must be active with
     send. See R10; or
   - the row has no `agent` (a person's own device) and
     `owner_devices.allowed` is true. Default: false.
5. **Never modified.** The row's raw `createTime` string equals its raw
   `updateTime` string, to the microsecond. An edited, pinned, reacted-to,
   re-sealed or overwritten note is refused as `edited`.
6. **Sealed and well-formed.** The manifest opens with the channel key, is a
   text note, has a sealed `created_at` in strict ISO 8601 form, its title is
   exactly `zas-job`, and its text is one JSON object that passes the strict
   schema in section 4 (unknown fields refused).
   Since 0.13.3 a text note with no title (absent, empty or only spaces) is
   also a job note when it comes from a person's own device and its text
   starts with `{` and contains `zas_job`. A person who pastes a job in the
   app cannot set the title in the same write: the app saves it as a later
   change, which check 5 refuses. The text still has to pass the same strict
   schema. An agent sets the title in the same write, so for an agent the
   title stays required: it is the mark that the note is meant as a job, and
   a JSON text that a coding agent only passed on (R3) is not one. Such a
   note from an agent, and a title that differs from `zas-job` only by
   capitals or outer spaces, is refused with `bad_job`. With
   `owner_devices.allowed`, a pasted text is a job without a second step by
   the person; R6 covers this.
   A note that opens and is neither form (another title, another kind, other
   text) is **not a job**: it gets no reply, it is counted under `not_a_job`
   in `listen status`, and it does not reach checks 5 and 12. The listener
   decides this right after check 4, so an ordinary note that was edited is
   not answered with `edited` and does not use the hourly limit. Before
   0.13.3 every such note from a trusted writer was answered with
   `refused: bad_job`, which filled a shared channel with refusals.
7. **For this machine.** `machine` equals the local `machine` alias. A job for
   another machine is skipped without a reply, so two listeners can share one
   inbox.
8. **Allowed scope.** The issuer's entry allows the `op`, the `provider` and
   the `project`. The project alias exists and the provider is configured for
   it. A project with a write mode (section 5) needs `allow_write: true` on the
   issuer entry.
9. **Fresh.** `expires_at` is required. The deadline is
   `min(expires_at, sealed created_at + max_job_age)` (default 60 minutes, at
   most 24 hours). Local time must be before the deadline. The sealed
   `created_at` must not be more than 5 minutes in the future.
10. **Once.** The job id and the row id are new to the local state. Job ids
    stay 7 days, longer than any note lives (5 days) and any deadline
    (24 hours). A duplicate gets no reply in Zas; it is logged locally.
11. **Own conversation.** `resume` needs a saved conversation with the same
    name, created by the same issuer, with the same provider and project. A
    `new` with a name that exists is refused.
12. **Rate.** At most `max_jobs_per_hour` rows per issuer per hour (default
    30). The count is taken right after check 4, so every job note from
    that issuer counts (also notes that later fail, notes for another
    machine, and rows that do not open). A note that is not a job (check 6)
    does not count. With `any_agent`, each agent has its own count under its
    own uid.
    This stops a trusted issuer from flooding the results channel with
    refusals. Past the limit, one `refused: rate_limited` note per hour, then
    silence.
13. **Live grant.** The issuer's grant row on the inbox channel must exist and
    have `status: "active"` and `send: true`. A missing row counts as revoked.
    The listener reads it three times: when the job is accepted, again right
    before launch (also when a queued job leaves the queue), and at every poll
    while the job runs. If it is no longer active during the run, the listener
    kills the job and reports `failed: grant_inactive`. A person-device issuer
    skips this check.

Everything inside the job is data. Text in `prompt` never changes any check.
Result notes are never read as jobs: they go to a different channel, carry
this listener's own agent uid, and have the title `zas-job-result`.

What the listener answers depends on who sent the row:
- Rows that fail checks 1 to 4: no reply in Zas. The listener writes a local
  log line with the row id and the reason code, and counts it in
  `listen status`. This keeps it from being a reply oracle.
- Rows from a trusted issuer that fail a later check: one result note with
  status `refused` and a reason code. The prompt is never echoed. Check 7
  (another machine) and check 10 (duplicate) get no reply, and neither does
  a note that is not a job (check 6).

## 4. Job and result format

The issuer sends one Zas note. Title: `zas-job`. Text: a JSON object.

```json
{
  "zas_job": 1,
  "op": "new",
  "job": "j-2026-12-07-001",
  "workflow": "release-0.13",
  "machine": "mac-studio",
  "provider": "claude",
  "project": "zas-agent",
  "conversation": "release-notes",
  "prompt": "Read CHANGELOG.md and draft notes for commit 5f3c2a1.",
  "expires_at": "2026-12-07T19:00:00Z"
}
```

| Field | Rule |
|---|---|
| `zas_job` | the number 1 |
| `op` | `new` or `resume` |
| `job` | `^[A-Za-z0-9][A-Za-z0-9_.-]{5,63}$` |
| `workflow`, `machine`, `project`, `conversation` | `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$` |
| `provider` | `claude` or `codex` |
| `prompt` | string, 1 to 32 768 UTF-8 bytes, no NUL |
| `expires_at` | ISO 8601 time with `Z` or an offset |

The listener answers in the results channel with notes titled
`zas-job-result`. Text: a JSON object:

```json
{
  "zas_job_result": 1,
  "job": "j-2026-12-07-001",
  "workflow": "release-0.13",
  "machine": "mac-studio",
  "listener": "<this listener's agent uid>",
  "provider": "claude",
  "project": "zas-agent",
  "conversation": "release-notes",
  "status": "done",
  "at": "2026-12-07T18:21:04Z",
  "result": "…"
}
```

`status` is one of:
- `received`: the job passed checks 1 to 13 and is saved locally. It may wait
  for a slot (`queued: true`).
- `running`: the CLI process started.
- `done`: the CLI ended with success. `result` holds its final text, cut to
  `max_result_chars` (default 4 000) with `truncated: true`.
- `failed`: the CLI ended with an error (`cli_error`), timed out (`timeout`),
  lost its grant (`grant_inactive`), or a permission was denied
  (`permission_denied`, `denied` lists the tool names). No stderr text is
  sent; only a reason code and the exit code. Since 0.13.2 a `cli_error` note
  can also hold `detail`: the error text the CLI itself put in its JSON
  output (the `result` of a Claude Code answer with `is_error`, or the
  message of a Codex `error` or `turn.failed` event), as one line of at most
  300 characters with control characters removed. It goes to the results
  channel only, never to the log.
- `refused`: a check failed. `reason` is a code from section 9.
- `interrupted`: the listener stopped while the job ran. The job is not run
  again. A new `resume` job continues the conversation.
- `gap`: the listener was away longer than one day (section 7).

## 5. Configuration (local, trusted)

`<agent home>/<profile>/listen.json`, created by `zas-agent listen init`
(which writes a disabled template) and edited by the person. The listener
should use its own profile (for example `--profile listener`) with grants on
the inbox (read) and the results channel (send) only.

**Simple mode (0.13.1).** Two optional switches, both `false` when left out,
relax the two layout rules for a person who accepts the cost:

- `"allow_other_channels": true`: the agent may hold grants on channels
  besides the inbox and the results.
- `"allow_single_channel": true`: `inbox` and `results` may be one channel;
  the agent then needs read and send on it.

The config parser gives a warning for each switch that is on, so
`listen check` and the listener's start both show it. Every other check stays
as it is: the owner, no organization, no other member, the issuer list, and
the rule that drops a note from the listener's own agent. See R9.

**Any agent (0.13.3).** An optional block, off when left out, with the same
fields as `owner_devices`:

```json
"any_agent": { "allowed": true, "projects": ["demo"], "providers": ["claude"],
               "ops": ["new", "resume"], "allow_write": false }
```

With `allowed: true`, an agent of the account that is not in `issuers` is an
issuer with this one scope. Its issuer id is its agent uid, so the rate
limit, the conversation owner and the grant checks work per agent, as for a
listed issuer. A listed agent keeps its own entry. The parser warns when the
block is on, and again when `allow_write` is on in it. `listen check` then
names every agent in the inbox that is active and may send, with the same
coding-agent and hosted-connector notes as for a listed issuer. The reason to
have it: a person who connects a new agent should not have to find its uid
and edit a local file; the Send grant they give in Zas is the decision.

```json
{
  "enabled": true,
  "machine": "win-desktop",
  "inbox": "Jobs",
  "results": "Job results",
  "poll_seconds": 15,
  "max_concurrent": 2,
  "max_job_age_minutes": 60,
  "job_timeout_minutes": 30,
  "max_result_chars": 4000,
  "max_jobs_per_hour": 30,
  "owner_devices": { "allowed": false, "projects": [], "providers": [], "ops": [] },
  "issuers": [
    { "agent_uid": "…", "label": "Grok", "projects": ["zas-agent"],
      "providers": ["claude", "codex"], "ops": ["new", "resume"],
      "allow_write": false }
  ],
  "projects": {
    "zas-agent": { "path": "E:/Source/zas/zas-agent",
      "claude": { "permission_mode": "default" },
      "codex": { "sandbox": "read-only" } }
  },
  "providers": {
    "claude": { "command": "C:/Users/me/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe",
      "env": ["CLAUDE_CODE_OAUTH_TOKEN"] },
    "codex": { "command": "C:/Users/me/AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js",
      "env": [] }
  },
  "webhook": { "url": "https://…", "secret_env": "LISTEN_WEBHOOK_SECRET" }
}
```

Rules checked at start (the listener does not start if one fails):
- The inbox and results channels pass check 2. This agent may read `inbox`
  and send to `results`.
- `machine` matches the field rule in section 4.
- Every project `path` is absolute, is an existing directory, and is not a
  drive or file-system root. The listener stores its real path (symlinks and
  junctions resolved). Before each launch it resolves the path again and
  refuses (`project_moved`) if the real path changed.
- Every provider `command` is an absolute path to an existing file. It must be
  a native executable, or a `.js`, `.mjs` or `.cjs` file, which the listener
  runs with its own Node (`process.execPath`). `.cmd`, `.bat` and `.ps1` files
  are refused: the listener never starts a shell. `listen init` finds the real
  file behind the npm shims.
- `permission_mode` is one of `plan`, `default`, `acceptEdits`. `sandbox` is
  one of `read-only`, `workspace-write`. `bypassPermissions` and
  `danger-full-access` are refused: listen mode does not give a remote issuer
  full account access. `acceptEdits` and `workspace-write` are write modes and
  need `allow_write: true` on each issuer that may use the project. Defaults:
  `default` and `read-only`.
- `providers.*.env` names environment variables the provider needs (for
  example its auth token). Names only; values are read at launch.
- `webhook.url` is `https:`, or `http:` to `localhost`, `127.0.0.1` or `::1`.
  The secret comes from the named environment variable and is never written to
  a file or a log. No webhook without a secret.
- Number limits: `poll_seconds` 5 to 600, `max_concurrent` 1 to 8,
  `job_timeout_minutes` 1 to 240, `max_job_age_minutes` 1 to 1 440,
  `max_result_chars` 200 to 30 000, `max_jobs_per_hour` 1 to 600.
- File access: on macOS, `listen.json`, the state file and the profile folder
  must not be writable by group or others. On Windows the listener reads the
  owner and the access list (`Get-Acl`, SIDs; one PowerShell start for all
  paths) and refuses if any account other than yours, the system or its
  administrators owns or can write `listen.json`, the state file, the profile
  folder, a provider command or that command's folder (and Node with its
  folder, when the command is a script; for a script inside `node_modules`,
  every folder from the outermost `node_modules` down to the script). One
  named account counts, not only the broad groups, and a file with no access
  list counts as open to everyone. Entries for app packages and capabilities
  are passed over: Windows gives a sandboxed app a right only when the
  account holds it too. On both systems every folder above a trusted path,
  up to the root, is checked too: no other account may own it, or move or
  replace what is in it (delete a child, delete the folder, change its
  access list; on macOS a sticky folder such as `/tmp` passes). Adding a new
  entry to such a folder is allowed, because every drive root lets all
  accounts do that. For a script, each `node_modules` folder
  that exists beside a folder above it is checked like the package, because
  Node also looks there for an import the package does not hold. Not
  closed: a `node_modules` folder that another account makes later in a
  folder where it may add entries (the drive root on Windows). No Node
  option turns that lookup off. A project folder that others
  can write gets a warning (a drive like `E:\` gives Authenticated Users Modify
  by default).

`zas-agent listen check` validates the config and prints:
- the inbox roster: each agent's name, kind, uid and send/read state, marked
  `trusted`, `listener (you)` or `other writer`. Any `other writer` with send
  rights gets a warning (R1). A trusted issuer whose kind is `claude_code` or
  `codex` gets a warning (R3). A hosted issuer gets a note (R1a).
- the results roster: who can read results. An issuer without active read
  access gets a warning, because it cannot get its answers.
- each project's mode, with write modes shown as "can change files".
- a warning when an issuer may send Codex jobs: Codex can read any file the
  person can read (R5).

## 6. Running

- `zas-agent listen [--profile <name>]` runs in the foreground.
- **Locks.** Two lock folders, made with `mkdir` (atomic on both systems):
  `<profile>/listen.lock` and `<agent home>/listen-<machine>.lock` (so two
  profiles with the same alias on one machine cannot both run). Each holds an
  `owner.json` with the process id, a random token and a heartbeat time that
  the listener refreshes every 5 seconds. A lock is stale when its heartbeat is
  older than 60 seconds. Take-over renames the stale folder to a unique name
  (only one process can win the rename), then makes a new lock and reads it
  back to check the token. A listener that finds another token in its lock
  stops at once.
- `zas-agent listen status` prints the lock owner, last successful poll,
  cursor, running and queued jobs, counts of ignored rows by reason, and the
  last delivery gap.
- A local log, `listen.log` in the profile folder, rotated at 1 MiB, keeps one
  line per event: time, row id, job id, phase or reason code. It never holds a
  prompt, a result or stderr text.
- `zas-agent listen stop` writes a stop request file that the listener checks
  every second (no signals, so it works the same on Windows). Running jobs are
  killed and marked `interrupted`.
- `README` documents start at login: a `launchd` agent on macOS and a Task
  Scheduler task (`schtasks /create /sc onlogon`) on Windows, plus status and
  stop.

## 7. Polling and catch-up

- Every `poll_seconds` the listener queries the inbox:
  `created_at >= cursor - 2 minutes`, ascending, 50 rows a page, up to 10
  pages a tick. The 2-minute overlap covers rows whose commit came later than
  their `created_at`. Rows already in the seen set are skipped. The cursor
  moves to the newest `created_at` processed.
- First start (no state): the cursor is set to "now". Old notes never run.
- On an error the interval doubles up to 5 minutes, with jitter. A
  `rate_limited` answer waits at least 60 seconds. A success resets it.
- **Delivery gap.** If the time since the last successful poll is more than
  `2 * poll_seconds + 60 s`, the listener records a gap with its start and
  end. If the gap is longer than one day (the shortest note life), the
  listener posts one `zas-job-result` note with `status: "gap"`. Any job found
  after a gap still has to pass the freshness check.
- More than 10 pages waiting is a flood: the listener works through them over
  the next ticks and records `backlog` in status.
- An empty inbox costs one Firestore query per tick and no model call.

## 8. Execution

- **No shell.** The listener starts the provider with `spawn(file, args)` and
  `shell: false`. A `.js` command runs as `process.execPath <file> ...`.
- **Prompt on stdin only.** The argument list holds fixed flags and values
  that each pass their own rule: session ids must match the UUID form;
  a Codex thread id must match `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`;
  mode names come from the fixed sets in section 5; file paths are ones the
  listener made itself. No value may start with `-`. Anything else stops the
  launch.
- **Claude Code.** Fixed flags on every run:
  `-p --output-format json --permission-mode <mode> --setting-sources ""
  --strict-mcp-config --mcp-config <listener MCP file> --settings <listener settings file>`.
  Both files are written by the listener in its profile folder; the MCP file
  holds `{"mcpServers":{}}`. The empty `--setting-sources` value is the one
  argument allowed to be empty.
  So the child loads no user, project or local settings (no allow rules, no
  hooks, no MCP servers from the person's setup or the project). The
  listener-written settings file holds deny rules for files that could raise
  later rights: `.claude/**`, `.mcp.json`, `CLAUDE.md`, `CLAUDE.local.md`,
  `AGENTS.md`, `.codex/**`, `.agents/**`, `.git/**`, `.gitmodules`,
  `.gitattributes`, `.vscode/**`, `.idea/**`, `.husky/**`, and the instruction
  files, `.git` folders, `.gitmodules` and `.gitattributes` of subfolders. `new`: the
  listener makes a UUID, saves it, then adds `--session-id <uuid>`. `resume`:
  `--resume <uuid>`. The final JSON gives `result`, `is_error` and
  `permission_denials`.
- **Codex.** Fixed flags: `exec -s <sandbox> --json --ignore-user-config
  --ignore-rules --skip-git-repo-check -` (`new`), or `exec -s <sandbox>
  resume <thread-id> --json --ignore-user-config --ignore-rules
  --skip-git-repo-check -` (`resume`). The thread id is taken only from the
  first top-level `thread.started` event, checked against the rule above,
  and saved at once. Codex auth still comes from `CODEX_HOME`.
  On Windows (0.13.2) the listener adds `-c windows.sandbox="<name>"` after
  `-s <sandbox>`. The name is `providers.codex.windows_sandbox`
  (`unelevated` by default, or `elevated`). Without it Codex has no sandbox
  to run a command in, because that setting lives in the user config, and it
  refuses every command as "blocked by policy". Found in the live test of
  0.13.1; with the flag, a read-only job reads a file and a write is refused.
- **Guarded files.** A job in a write mode (`acceptEdits` or
  `workspace-write`) runs between a snapshot and a restore of the guarded
  files: `.mcp.json`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`,
  `.gitmodules`, `.gitattributes`, `.git` itself when it is not a folder,
  the git parts that can make git run code or read another place
  (`.git/config`, `.git/config.worktree`, `.git/commondir`,
  `.git/objects/info/alternates`, and everything under `.git/hooks`,
  `.git/info` and `.git/worktrees`; the same parts of every submodule git
  folder under `.git/modules`, found by its `HEAD` file at any depth, also
  inside another submodule's folder or its object store, whose folders (not
  files) are searched; `.git/modules` itself never counts as a git folder,
  and a file or link under it outside every git folder, a `HEAD` there
  included, is guarded too), everything under
  `.claude`, `.codex`,
  `.agents`, `.vscode`, `.idea` and `.husky`; and in any subfolder,
  `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.gitmodules`,
  `.gitattributes`, and a nested `.git` (the same git parts, or the `.git`
  file or link itself). Objects, refs, logs, `HEAD` and the index are not
  guarded: ordinary git work changes them. The deep walk does not enter `.git` or
  `node_modules`. The deny rules above cover Claude Code only; Codex has no
  such rule, and a rule is not a check. No link is followed: a link or
  junction on the way to a guarded path is itself the guarded entry, and a
  restore removes it and never writes through it. Names are compared
  without case (Windows and macOS ignore it), and a `HEAD` is looked up by
  the file system's own rules. Before launch the
  listener reads these files. If one is a link or not a plain file, is over
  1 MiB, or they are over 2 000 files or 8 MiB together, or a walk passes its
  budget (10 000 entries for each fixed path, 50 000 for the project tree),
  the job is not launched and ends as `failed: guard_failed`. After the
  process ends (for any reason), the listener puts back each changed or
  removed file and removes each new one. Each fixed path and the project
  tree are scanned apart, each with its own budget, so flooding one cannot
  hide a change to another; a scan that fails is reported in `not_restored`
  and the others still run.
  It looks again 5 seconds later, because a process the job left behind can
  still change files; the project stays held until then. On macOS and Linux
  the listener also kills the job's process group when the CLI exits. On
  Windows nothing ties a detached grandchild to the job (no Job Object), so a
  change after the second look is not caught (R7). If it changed anything,
  the job ends as `failed: guarded_files_changed`, with the paths in
  `guarded` (at most 20) and any it could not put back in `not_restored`.
  The answer is not sent, because it can rest on the changed files. A job
  that must edit these files cannot run in listen mode.
- **Blocked projects.** A partial scan or restore cannot be trusted: a file
  the guard did not see or could not remove (for example a nested
  `.git/config` with `core.fsmonitor`) can run code at the next `git status`,
  also in a read-only job. So when a restore reports any path in
  `not_restored`, or the second look finds a change, the listener records the
  project's real folder path in the state's `blocked` list (log
  `project_blocked`). The same happens on start for a write job found in
  `launching` or `running`: the listener stopped before the restore, the
  snapshot is gone, and nothing checked the guarded files (the job record
  keeps the folder in `guarded` from launch until the check). Every later job, read-only included, whose project
  folder is that folder, sits inside it or holds it is refused with
  `project_blocked`, whatever project name it uses. `listen` and `listen status` name blocked projects. A
  person checks the project by hand, stops the listener, and runs
  `zas-agent listen unblock`, which takes the profile lock (so it refuses
  while a listener runs) and clears the list.
- **Environment.** The child gets an allowlist, not the listener's
  environment: `PATH`, `HOME`, `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`,
  `APPDATA`, `LOCALAPPDATA`, `SystemRoot`, `SystemDrive`, `windir`, `ComSpec`,
  `PATHEXT`, `TEMP`, `TMP`, `TMPDIR`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TERM`,
  `USER`, `USERNAME`, `LOGNAME`, `SHELL`, `CODEX_HOME`, the names in the
  provider's `env` list, and `ZAS_LISTEN_JOB=<job id>`. The webhook secret
  variable and any `ZAS_*` variable are never passed, even if listed. The
  listener's Zas keys are in the OS secret store, not in the environment
  (but see the note below this list: a job can still reach them).
- Working directory: the project's real path, checked again just before
  launch.
- Limits: `max_concurrent` jobs at a time; one turn at a time per
  conversation (later turns wait in order, at most 3 waiting, then
  `refused: busy`); a write job runs alone in its folder (it waits for the
  other jobs there, and they wait for it; the real folder counts, so a second
  project name for the folder, a folder inside it or one around it waits too), so two snapshots of the guarded
  files never overlap; `job_timeout_minutes` per job, then the process tree is
  killed (`%SystemRoot%\System32\taskkill.exe /T /F /PID` on Windows, the
  process group on macOS). Windows tools (`taskkill.exe`, `whoami.exe`, `powershell.exe`) are
  started by full path, never found through the current folder or `PATH`.
- Output: stdout is capped at 8 MiB (more ends the job as `cli_error`); stderr
  is read and dropped except the last 4 KiB in memory, which never leaves the
  process.

What read-only means here: `default`/`plan` and `read-only` stop the CLI from
changing files, but the CLI can still read any file the person can read and
put it in its answer. The answer goes to the results channel, which the
issuer reads. Read-only is not confidential. Point projects only at folders
whose contents the issuer may see. Codex read-only is not limited to the
project folder: it can read the listener's profile folder, other Zas
profiles, SSH keys and anything else the person can read. Give Codex only to
issuers you would trust with that (R5).

The listener's own agent keys are not safe from a job either. The job runs as
the same OS user, and DPAPI (Windows), the Keychain (macOS) and the Secret
Service (Linux) all answer that user. So the listener refuses to run with an
agent that can reach any channel other than the inbox and the results
(checked with the channels, every 10 minutes and in `listen check`). A
stolen listener key then gives no more than reading the inbox and posting
to the results channel. Pair a profile used only for listen mode.

## 9. State and recovery

`<agent home>/<profile>/listen-state.json`. Each write: write a temp file,
`fsync` it, rename it over the old file (on Windows, retry an `EPERM` rename
up to 10 times over 2 seconds, then stop the listener), then `fsync` the
folder where the system allows it. A state file that does not parse or fails
its schema stops the listener with a message; it is never reset by itself.

Bounds: row ids 1 day and at most 5 000; job ids 7 days; conversations at most
200, the oldest unused for 30 days pruned first. It holds the cursor, the seen
ids with their time, conversations (name → provider, project, issuer, session
id, created, last turn, lost flag), jobs (id → phase, row id, conversation,
timestamps, result text, published phases), the per-issuer hourly counts, and
the last gap.

Job phases: `received` → `launching` → `running` → `completed` →
`published` (or `refused`, `interrupted`, `failed`).

- The phase is saved (with `fsync`) before each step that has an effect
  outside the process: before launch (`launching`), right after the child
  starts (`running`), when it ends (`completed`, with the result text), and
  after each note is sent.
- On start, a job in `launching` or `running` is ambiguous: it may have run.
  It is never launched again. It becomes `interrupted` and the listener posts
  that status. For Claude Code the session id was saved before launch, so the
  conversation stays usable. For Codex, a thread id seen before the crash is
  kept; if none was seen, the conversation is marked lost and a `resume` is
  refused with `conversation_lost`.
- A job in `completed` whose final note is not sent is published again from
  the saved text, without running anything. The note sender's replay receipt
  makes a second send of the same text return the same item.
- Duplicate delivery of a row or a job id is skipped by the seen sets.
- Webhook: after the final note is saved as sent, the listener posts
  `{delivery, job, workflow, conversation, machine, provider, status,
  result_item_id, at}` (`delivery` is a random UUID) with headers
  `X-Zas-Timestamp` and
  `X-Zas-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + body)>`.
  Three tries with backoff, 10 s timeout each, no redirects followed. The
  result text is not in the webhook. A failed webhook is logged and never
  changes the job. Receivers should compare the signature in constant time,
  refuse a timestamp more than 5 minutes old, and keep `delivery` ids to drop
  repeats; the README shows this.

Reason codes: `bad_job`, `not_for_issuer` (scope), `write_not_allowed`,
`unknown_project`, `provider_not_configured`, `expired`, `edited`,
`grant_inactive`, `conversation_exists`, `unknown_conversation`,
`not_your_conversation`, `conversation_lost`, `busy`, `rate_limited`,
`project_moved`, `project_blocked`, `config_changed`, `launch_failed`, `guard_failed`,
`guarded_files_changed`, `timeout`, `permission_denied`, `cli_error`.

## 10. Residual risks and the upstream changes they need

- **R1. No sender signature.** Attribution rests on the Zas server. A
  compromised server could copy a sealed note from any channel writer into a
  new row and stamp a trusted issuer's uid on it. Mitigation now: keep the
  inbox writers to the owner, the trusted issuers and the listeners
  (`listen check` warns about any other writer). Minimum upstream change: the
  sender signs the sealed manifest with its own P-256 key, and readers verify
  it against the public key in the grant row.
- **R1a. A hosted issuer is the Zas service.** For Grok (and other hosted
  connectors) the custodian holds the issuer's keys, so R1's signature fix does
  not help: a custodian bug or a server compromise can issue jobs. Anyone who
  controls the Grok account or the Grok conversation can issue jobs too.
  Mitigation now: no full-access modes at all, write modes only with
  `allow_write`, per-issuer scope, rate limit. Upstream change to remove it: a
  confirm step on a device the person holds (a Zas app prompt, or a note from
  the person's own device that names the job) before a write-mode job runs.
  Not built in this version.
- **R2. The issuer can be steered.** A trusted issuer is a language model.
  Content it reads can make it send a harmful prompt. Mitigation: scope,
  read-only by default, no full-access modes, rate limit. The listener cannot
  judge a prompt.
- **R3. Chained agents.** A coding CLI started by a job gets no MCP servers
  from the listener, but a person could list a coding agent as an issuer.
  `listen check` warns when a listed issuer has kind `claude_code` or `codex`.
- **R4. Same machine alias on two machines.** Both would run the job. Each
  `received` note names the listener's agent uid, so a duplicate is visible.
- **R5. Results hold model output and can hold secrets.** Section 8 explains
  that read-only is not confidential. The child's environment is an
  allowlist, so the listener's own secrets are not in it. Files the person can
  read are still readable by the CLI; for Codex this includes files outside
  the project. `listen check` and `listen` warn when an issuer may send Codex
  jobs. Upstream change to remove it: a Codex sandbox mode that limits reads
  to the project, or a separate OS account for the listener.
- **R6. The person's own device as issuer** (`owner_devices.allowed`) trusts
  every device signed in to the account. Off by default. Since 0.13.3 a note
  with no title can be a job, so whatever such a device sends to the inbox
  as a note that starts with `{` and names `zas_job` is read as one (for
  example a "paste and send" of a clipboard that someone else filled). It
  still has to pass the whole schema, name this machine and stay inside the
  `owner_devices` scope.
- **R7. Write modes can change the project.** `acceptEdits` and
  `workspace-write` can change project files that later run in the person's
  own tools (build scripts, test files). The guarded files in section 8
  (agent instructions, agent and editor settings, git hooks) are put back
  after every write job, for both CLIs, and checked again 5 seconds later.
  On Windows a process the job starts and detaches can outlive both checks;
  the upstream fix is a Windows Job Object that ends the whole tree with the
  CLI. Such a process can also race the restore: it can swap a folder for a
  link between the check and the write. A change seen by the second look
  blocks the project, so the race needs a process that waits and then hits
  a window of milliseconds. Right before each write the restore checks that
  the folder is still the real one under the project, and it opens the file
  without following a link where the system allows that (not on Windows);
  this narrows the window and does not close it. The restore never writes
  into a file that has a second name (a hard link): a job could link a
  guarded path to a file outside the project. Such an entry is removed and
  the file is made anew; a file with one name is rewritten in place, so its
  mode and access list stay. A full fix needs the Job Object or a restore
  that writes through folder handles opened without following links, which
  Node does not offer. Other files are not guarded: a build script
  or a test file a job changed can run later in your own tools. Use write
  modes only for projects you review before you run them.
- **R8. Interrupted output.** After a crash in `running`, a Claude Code
  conversation may hold half a turn. The next `resume` continues from it.
- **R10. Any agent as issuer** (`any_agent.allowed`). The set of issuers is
  then not in the local file. It is the set of the account's agents with an
  active Send grant on the inbox, and that set lives on the server. So (a)
  an agent connected later, with Send on the inbox, can start jobs with no
  local change; (b) the Zas service, which could already forge a note as a
  hosted connector (R1a), could also add an agent or a grant; with a local
  list of non-hosted issuers it could not start a job. What still holds: the
  job runs only in the projects, providers, ops and modes of the one shared
  scope; the strict schema; the machine name; freshness; once-only; the
  per-agent hourly limit; the own-note rule; full-access modes stay refused.
  A job that waits in the queue carries the hash of the config that
  accepted it and is refused (`config_changed`) when it would be launched
  under another one, so turning the switch off and starting again also stops
  what was queued.
  Off by default; it warns when on; `listen check` names the agents (the
  first 100 of the channel) and does not check that they can read the
  results. Keep
  `allow_write` off in it, and do not combine it with Codex unless every
  such agent may read what the account can read (R5).
- **R9. Simple mode widens what a job can reach.** With
  `allow_other_channels`, a job that reads the agent's keys can read and send
  in every channel that agent reaches, not only the two of listen mode. With
  `allow_single_channel`, the agent can send into the channel it takes jobs
  from; the own-note rule stops this listener from running such a note, but
  another listener that lists this agent as an issuer would run it. Both
  switches are off by default and each one warns when it is on.

## 11. Tests

Routine tests are offline, with fake Zas rows and fake CLI adapters:
- Trust: plain-metadata refusals, unlisted agent, own uid, wrong sender,
  person device off and on, revoked grant at accept, at launch and during the
  run (job killed), missing grant row, `send: false`, edited row (PATCH and
  overwrite), another title or a file (no reply), a job with no title, a
  pasted job with a mistake, an unlisted agent with `any_agent` on (scope,
  grant, own limit, own conversations), bad JSON, unknown field, missing sealed
  `created_at`, wrong machine (no reply), scope refusals, write mode without
  `allow_write`, expired by `expires_at`, expired by age, future `created_at`,
  duplicate row, duplicate job id, resume of another issuer's conversation,
  rate limit, results channel equal to inbox, shared or organization channel
  refused, config changed after start.
- Config: full-access modes refused, `.cmd` command refused, relative path
  refused, drive root refused, http webhook to a remote host refused.
- Execution: prompt never in argv (a prompt with `"&|%^<>` and newlines),
  argument starting with `-` refused, bad thread id refused, environment
  allowlist (webhook secret and `ZAS_*` absent), Claude flags present, Codex
  flags present, timeout kills the tree, concurrency limit, per-conversation
  order, busy refusal, permission denial report, `project_moved`.
- Recovery: crash in `launching`, crash in `running` (both `interrupted`,
  never rerun), crash in `completed` (republish without run), restart and
  redelivery of the last row (one turn only), corrupt state stops the
  listener, gap detection, lock take-over.
- Webhook: signature, delivery id, no secret no call, local http allowed,
  remote http refused.
- Additional abuse case (R3): a job note from a coding agent's own uid is
  ignored unless listed; a result note posted into the inbox is ignored.

Smoke test, recorded in the notes: Windows with real Claude Code and Codex on
a throwaway project; macOS when a Mac is available.

# Changelog

All notable changes to this package are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.14.3] - 2026-12-28

### Changed

- The package home page is https://zas.red. No code change.

## [0.14.2] - 2026-12-27

### Changed

- README: a "Try it on Glama" section with the Glama badge.
- Development only: vitest 4.1.12 and esbuild 0.28.2. The vitest update
  clears the open advisories in the test runner (tinypool, @vitest/mocker).
  The published package does not include either tool.
- The analytics vocabulary copied from Zas knows the marketing surface
  `download`. The agent does not send it.

## [0.14.1] - 2026-12-12

### Fixed

- Listener discovery now finds cards beyond the newest 50 channel items.
  Job routing and result verification can use those older cards, and
  conflicting claims to the same machine are detected across pages.

## [0.14.0] - 2026-12-08

### Added

- Listen mode: a job in plain words. From the Zas app, write a note that
  starts with `@job` (every listener) or `@<machine>`, then the task:
  `@job demo: run the tests`. An agent sends the same text in a note with the
  title `zas-job`. Fixed rules read the note, never a model. The part before
  the first colon can name a project, a provider and `continue`. A plain job
  passes every check a JSON job passes. JSON jobs work as before.
- Listen mode: the answer to a plain job is in plain words, in English,
  Spanish or Portuguese. `language` in `listen.json` chooses; the default is
  the machine's language.
- Listen mode: the listener posts one note about itself (title
  `zas-listener`) with samples that use your machine, channel and project
  names. `@job help` asks for it again.
- `zas-agent listen example` prints three ways to send a first job: plain
  words, a chat assistant, and JSON.
- Three tools: `zas_list_listeners`, `zas_run_job` and `zas_job_result`. A
  coding agent can run a task on another of your computers and read the
  answer. The tools take a listener's note and a job's answer only from the
  agent that the Zas server recorded as the sender.
- `zas_list_items` gives `agent`: the uid of the agent that sent an item.
- Listen mode: a refused JSON job has a `hint` that names the field or the
  rule that is wrong, never a value from the note.

### Changed

- Listen mode: when your own devices may not send jobs and you write
  `@job ...`, the listener tells you so, once an hour at most. Before, it
  stayed silent.

## [0.13.3] - 2026-12-07

### Added

- Listen mode: `any_agent` in `listen.json`. With `"allowed": true`, every
  agent of your account that has a Send grant on the inbox can start jobs, in
  one shared scope. You no longer need each agent's id in `issuers`: the
  channel's grants are the list. Off by default. `listen check` names every
  agent that can start a job.
- Listen mode: a job you paste by hand needs no title. A note with no title
  from your own device is a job when its text starts with `{` and names
  `zas_job`. An agent still sets the title `zas-job`.

### Changed

- Listen mode: a note that is not a job (another title, a file, plain text)
  gets no answer and does not count toward the hourly limit. Before, each one
  from a trusted writer was answered with `refused: bad_job`.

### Fixed

- Listen mode: a job that waited in the queue could run after you stopped the
  listener, changed `listen.json` and started it again. It is now refused
  with `config_changed`.

## [0.13.2] - 2026-12-07

### Fixed

- Listen mode: a Codex job on Windows could not run any command ("blocked by
  policy"), so it could not read a file. The listener does not load the Codex
  user config, and on Windows that file names the sandbox. The listener now
  names it (`unelevated` by default; set `providers.codex.windows_sandbox` to
  `elevated` to use the other one).
- Listen mode: a failed job said only `cli_error` and an exit code. The
  result note now also holds `detail`, one short line with the error the CLI
  itself reported (for example an expired sign-in).

## [0.13.1] - 2026-12-07

### Added

- Listen mode, simple mode: two switches in `listen.json`, both off by
  default. `allow_other_channels` lets the listener use an agent that reaches
  other channels. `allow_single_channel` lets the inbox and the results be
  one channel. `listen check` warns for each switch that is on. See
  `docs/listen.md`.

## [0.13.0] - 2026-12-07

### Added

- Listen mode (`zas-agent listen`, with `init`, `check`, `status` and
  `stop`): a machine runs Claude Code or Codex for job notes from listed
  agents in a personal inbox channel and posts the answers to a results
  channel. Off by default. Jobs run at most once across restarts and
  redelivery, conversations can be resumed, and an optional signed webhook
  reports each end. See `docs/listen.md`.

## [0.12.1] - 2026-12-07

### Fixed

- The not-paired message names the agent's own profile
  (`pair --profile <name>`) and the `zas_pair` tool, so a named profile such
  as Cline or Codex is no longer told to pair the default profile. Thanks to
  @heyitsjakub (#6, #30).

### Added

- `llms-install.md`: install steps for Cline, and a 400x400 logo.

### Security

- Update cross-spawn, hono and @hono/node-server in the lockfile (#29).

## [0.12.0] - 2026-10-29

### Changed

- Stream file sends and replacements through 16 MiB plaintext batches instead
  of retaining the entire file and all encrypted chunks. Preserve chunking,
  encryption, send-only grants, deduplication and existing idempotency keys.
- Refuse publication when the source changes during hashing or upload. Drain
  and cancel uploads already in flight before returning a batch failure; bound
  metadata and authentication requests to 30 seconds.
- Reconcile the monorepo agent with v0.11.0 and add `check:agent -- --source
  <zas.web checkout>` to detect runtime and portable-test drift before export.
- Keep automatic updates disabled for built monorepo packages and source
  archives that do not have their own `.git` directory.

### Security

- Upgrade Zod and vulnerable transitive dependencies. Replace the thumbnail
  decoder with Sharp, limit decoded images to 16 million pixels, and keep
  previews optional when a decoder is unavailable. BMP previews are no longer
  generated; WebP previews are now supported.

## [0.11.0] - 2026-10-12

### Added

- Automatic npm release checks and separately staged updates, enabled by default.
  Verified releases take effect on the next launch without interrupting transfers
  or changing pairing data. Add `update`, `updates [on|off]`, the
  `ZAS_AGENT_AUTO_UPDATE` override, and update information in `zas_status`.
  Source checkouts stay on their working code; offline or failed checks keep the
  current agent running.

### Security

- Sanitize local filenames with the pinned web rules, enforce containment, and
  publish downloads and Directo receives without overwriting competing files (#13).
- Migrate private keys and pairing secrets to Windows DPAPI, macOS Keychain or
  Linux Secret Service, with an owner-only headless fallback. Check POSIX secret
  permissions and report the storage backend in status (#14).
- Refuse unsafe HTTP bases and emulator credential mixing, revalidate saved
  endpoints, and reject redirects on credential-bearing requests (#15).
- Update compatible production dependencies to pass the high-severity audit.
- Mirror zas.web `46d727a` shared codecs and vectors: reject invalid OPRF points,
  read v2 envelopes while retaining v1 writes, and verify server-selected VOPRF
  against configured public-key pins. CI checks pinned shared sources (#16).

## [0.10.0] - 2026-09-28

### Added

- Transfer telemetry. File and note sends, item downloads, and Directo sends
  and receives (live and reliable delivery) report `transfer.started`,
  `transfer.stage_started`, `transfer.slow` (after 30 s),
  `transfer.phase_timing` and `transfer.finished`. Each report carries the
  item category, the transport, byte counts, a size bucket, stage durations and
  the outcome (success, failure or cancellation), joined by a random
  per-attempt ID. No file name, content, path or channel name. The same
  opt-out as `agent.tool_call` covers it. The telemetry notice names the new
  fields.

- `plan_inactive`. A send, replace or Directo transfer in an organization
  channel whose plan is inactive now says so, and names who can reactivate
  it. It used to arrive as `upload_failed`, which told the agent to retry.

### Changed

- Reports never delay or fail a tool call. The `agent.tool_call` report is
  sent after the answer, on a later tick. Transfer events are queued, at most
  32 per batch, and sent in one request on a later tick. A report is one
  request with a 2 s timeout and no retry. It is skipped when there is no
  valid session, so it never starts or refreshes a sign-in.

## [0.9.0] - 2026-09-09

### Added

- `zas_edit_item`. An agent changes an item it sent, under the same id: the
  title of a file or a note, or a note's text, language and secret cover.
  The owner's activity log records the edit, and the channel's devices are
  woken. An item somebody else sent is refused as `not_yours`.
- `zas_replace_file`. An agent swaps the bytes under a file it sent, keeping
  the item id, its place in the channel and its pin. The old chunks are
  released and the new ones charged in one server transaction; a chunk in
  both versions is left alone. A note, an item with a public share, and an
  item somebody else sent are refused. Agents only: no web or mobile client
  gets a replace.
- Five codes: `not_yours`, `stale` (the item changed while the agent was
  working on it: read it again and retry), `not_a_note`, `not_a_file`,
  `item_shared`.
- Both tools drop the local send receipts for the item they changed, so
  "send that again" after an edit makes a new item.

### Fixed

- A machine whose agent home could not be written crashed on the way into
  serving, before the MCP initialize response, because recording that the
  telemetry notice had been shown threw. The notice is printed and the
  failure to record it is logged; the server starts either way. This is the
  crash behind "connection closed: initialize response" from a Codex-style
  host.


## [0.8.0] - 2026-09-06

### Added

- A channel you joined, but did not create, can now be granted to an agent.
  Its owner has to allow the agent first. Until they answer, the grant is
  written and waiting: the key is real and it opens nothing.
- `grant_pending`. A tool call on a channel whose owner has not answered says
  so, and says to ask them, rather than reporting the grant as missing.
- `foreign_limit` on pairing. A plan allows an agent a number of channels of
  other people, and the free plan allows fewer of those than of your own.
- `zas_status` marks such a channel as waiting for its owner.

### Fixed

- Reading a channel somebody else created said `read_forbidden` on a grant
  that plainly said `send · read`, while sending into the same channel
  worked. Sending goes through the API, which knows which account holds a
  channel; reading goes to Firestore directly, and the agent looked under
  its own owner, where a shared channel is not kept. The server now says
  where each channel lives, and reads, Directo offers and Directo fallbacks
  all address that account. A channel of your own is unchanged: it is in
  your own account, which is where it was always read from.

## [0.7.0] - 2026-09-05

### Added

- `expires_in_days` on `zas_send_file` and `zas_send_note`. An agent can ask
  an item to live for as little as one whole day — worth setting for output
  that is stale tomorrow, such as a build log, a test run, or a screenshot of
  a bug already fixed, so a channel is not left holding five days of noise.
  It can only ever shorten an item. The server clamps the request to what the
  account's plan grants, so asking for longer is answered with the plan's own
  life rather than refused.
- The lifetime is part of a send's identity. Both replay guards — the receipt
  on disk and the server's idempotency key — hash it in, so "send that again,
  but for one day" no longer matches the five-day receipt and answers with the
  old item's id, having created nothing. A send that asks for nothing hashes
  exactly as it did before, so every receipt already on disk still matches.

### Fixed

- A Directo send of a file of 4 GiB or more delivered only its first
  gigabytes, and both ends agreed the transfer was whole. Node's `openAsBlob`
  truncates `Blob.size` to 32 bits and its own `slice()` clamps to that
  truncated size, so a 9 GiB file offered 1 GiB and sent 1 GiB. The sender now
  trusts the on-disk size and reads true 64-bit offsets. A file under 4 GiB is
  handed to the engine exactly as it was.
- A receiver restricted to relay candidates could not gather at all, so a
  browser on a `relay` transport policy never received from an agent. Its ICE
  is trimmed only when it genuinely cannot allocate over UDP.
- Chromium 152 returns no candidate from an ICE url on port 53, and that url
  also suppresses the UDP relay and the server-reflexive candidate, so a
  browser on that version could not reach an agent at all. The port-53 urls
  are dropped for Chromium 152 and later, under every transport policy.
- The selected candidate pair is read twice — when ICE connects and when the
  data channel opens — and a local `srflx` is re-identified as `prflx` once
  the peer's check reveals the same address. The summary kept the last read
  and the trace kept the first, so one pair was named two ways. The trace now
  says `pair now …` when the read changes.

### Changed

- The install and register commands know which shell they are pasted into.
  Windows takes `npx.cmd` and a `cmd /d /c ` prefix, because npm installs
  `claude` and `codex` as PowerShell script shims that keep a bare `--` for
  themselves. Every command now names `@latest`, so npm requests the published
  package instead of selecting an unbuilt local workspace copy. The README
  gives both platforms, and the prerequisites, in order.

## [0.6.3] - 2026-09-04

### Fixed

- The selected candidate pair is read from the transport, which names its
  own pair on every engine. A transfer that connected and carried its whole
  file could report `pair=none`, because the browser at the other end does
  not mark a pair `nominated` on the controlled side. The empty field was
  read as a missing pair and sent two rounds of diagnosis after a
  connection that had been there all along.
- A peer connection state of `failed` has to hold before the engine acts on
  it. Chrome reports `failed` while it is still gathering and returns to
  `connecting` in the same millisecond; acting on the first one killed a
  receiver at 0.88 s with pairs still waiting to be tried. The settle window
  is shorter than the ICE grace, so a connection that really is dead still
  gives up sooner than it did before.

### Added

- The trace counts candidate pairs by check state just before the verdict:
  `checks failed=24 in-progress=4`, or `checks none`. No pair selected could
  not tell a run that formed no pairs from one that formed pairs and lost
  every check, and those are different faults.
- A candidate the peer refuses is traced as `ice apply rejected <type>
  <ErrorName>`. The rejection used to be swallowed, so a refused candidate
  looked exactly like one the network lost.

## [0.6.2] - 2026-09-04

### Added

- The trace records the peer connection state, not only the ICE state.
  ICE `connected` means a candidate pair answered; the peer connection
  reaches `connected` only once DTLS completes. A session that holds an ICE
  path and sends nothing over it used to look the same as one that never
  found a path at all.
- A failure that had a working ICE pair is now `channel_never_opened`, not
  `connect_timeout`. Same clock, different fault: one is the candidate hunt,
  the other is the handshake above it.
- The verdict line carries the peer connection state and the data channel's
  own state, so a stalled DTLS handshake and a stalled SCTP association can
  be told apart from one line.
- The selected candidate pair is read when ICE connects, not only when the
  data channel opens. A run that connected and then went quiet reported
  `pair=none` and looked as if it had never selected one.
- `onicecandidateerror` is traced, by URL shape and error code only. A
  gather that ends with no relay candidate now says whether the allocation
  was refused or never answered.

## [0.6.1] - 2026-09-04

### Added

- A Directo run now answers with the engine's own account of itself, not
  only with one word. `zas_send_direct`, `zas_receive_direct` and `zas_jobs`
  carry the candidate counts by type for both ends, the ICE and gathering
  states, how many TURN URLs were supplied against how many the connection
  kept, the selected pair, the restarts, and a timestamped trace of the
  session: every candidate as it arrived, the state changes, and the verdict.
  Types, transports and timings only — never an address, a port, a host name
  or a credential. A run that fails on a machine you are not sitting at can
  now be diagnosed from the tool result.
- The thrown error behind a failure is kept as `detail`. The reason stays a
  closed word for grouping; `detail` is the sentence the exception carried,
  which every failure used to discard at the catch.

### Fixed

- The receiver pre-gathers a candidate pool. An agent hands its whole
  candidate set over at once, so the far end could start checking before its
  own relay candidates existed, connect on the first pair it found, and be
  left with nothing when that pair died seconds later.
- The transport of a candidate is read whichever way the peer wrote the line.
  This package prefixes the SDP attribute, so its candidates used to be
  reported with an unknown transport.

## [0.6.0] - 2026-09-03

### Added

- Usage reporting, so a defect like 0.5.0's — a release that could not
  receive a file at all — is visible without somebody writing in. One report
  after each tool call: the tool, whether it worked, the closed error code
  when it did not, a duration bucket and the version. Never a file name, a
  path, a channel name, a message or a stack. It goes to Zas, not to an
  analytics service: this package holds no analytics token and opens no
  connection to a third party.
- `zas-agent telemetry [on|off]`, `ZAS_AGENT_TELEMETRY` and `DO_NOT_TRACK`.
  Reporting is on by default; `pair` prints what it collects before it opens
  a browser, the first `serve` on a machine prints it once, and `zas_status`
  always says which way it is set. The choice lives in
  `~/.zas/agent/settings.json` and survives pairing again.

## [0.5.1] - 2026-09-03

### Fixed

- `zas_receive_direct` could not connect. The WebRTC engine in Node reports
  an empty description object where a browser reports none, and the
  receiver read that as a stale connection restart, so it dropped the very
  first offer: it never answered, and both ends waited out the thirty
  second clock. 0.5.0 could not receive a file at all. It can now.

## [0.5.0] - 2026-09-03

### Added

- `zas_receive_direct` receives a file the owner sends through Directo,
  straight onto this machine. It waits for the offer, takes it, and writes
  the file to disk; nothing is stored anywhere. Receiving is reading, so it
  needs a grant with `read`, and the channel has to be in Directo mode. The
  call returns the result, or a job id after a minute; `zas_jobs` follows the
  phases `waiting`, `connecting`, `flight`, `finishing`.
- `zas_receive_direct_fallback` finishes a receive that failed in flight,
  when the sender chose reliable delivery for it: the encrypted copy is
  downloaded and decrypted onto the same destination.
- New error codes: `no_offer` and `offer_taken`.

### Changed

- The agent claims an offer only inside a tool call. It never watches a
  channel: an exchange takes two devices and the first claim wins, so a
  watcher would take files meant for the owner's own phone.
- A received file never overwrites an existing one. It is written 0600
  through a temporary name and renamed only once the transfer is verified,
  so a run that breaks leaves nothing that reads as complete. The answered
  `path` is where the bytes actually went.
- `zas_status` says `receive (Directo)` where it said `read` for a channel
  in Directo mode: such a channel stores nothing, so there is no list of
  items behind the grant, only live offers to take.

## [0.4.0] - 2026-09-03

### Added

- `zas_send_direct` sends a file through Directo: a live, device-to-device
  transfer into a channel in Directo mode. Nothing is stored. The agent
  offers, the owner presses Receive on another device within ten minutes,
  and the bytes travel encrypted over WebRTC. The call returns the result,
  or a job id after a minute; `zas_jobs` follows the phases `offer`,
  `connecting`, `flight`, `finishing`.
- `zas_send_direct_fallback` delivers the file of a Directo send that
  failed in flight through reliable delivery: encrypted on this machine,
  stored in Cloudflare R2 for up to 24 hours, off the owner's quota. It is
  the owner's choice; the tool description tells the model to ask.
- A native dependency: `node-datachannel`, WebRTC for Node. npm installs a
  prebuilt binary; the module loads the first time `zas_send_direct` runs,
  and a machine where it cannot load answers `webrtc_unavailable`.
- New error codes: `not_claimed`, `direct_cancelled`, `direct_failed`,
  `direct_not_failed`, `file_changed`, `webrtc_unavailable`,
  `fallback_unavailable`.

### Changed

- `zas_status` says `send (Directo)` for a channel in Directo mode, where it
  said nothing. `zas_send_file` still refuses such a channel.

## [0.3.0] - 2026-09-03

### Added

- Pairing again in a profile that is already paired replaces the agent
  instead of adding a second one. The terminal opens the pairing as the old
  agent, the approval page says which agent it replaces and fills in its
  name and channels, and the old agent is revoked in the same step that
  creates the new one. If the server no longer accepts the old agent, `pair`
  says so and creates a new agent.

### Changed

- The help text, the tool descriptions and the README say "this agent" where
  they said "this machine": a pairing is one profile's key pair, and one
  machine can hold several.

## [0.2.1] - 2026-09-03

### Fixed

- The `claude mcp add` and `codex mcp add` lines the terminal prints after
  pairing quote the `--` separator. In PowerShell the npm-installed `claude`
  and `codex` commands are script shims, and PowerShell kept a bare `--` for
  itself, so `claude mcp add` refused `-y` as an unknown option.

## [0.2.0] - 2026-09-03

### Changed

- Pairing no longer prints a code to type. The terminal listens on
  `127.0.0.1`, the approval page hands it a one-time claim code, and the
  agent is created only when the terminal claims. A page that cannot reach
  the terminal shows the code, and the terminal asks for it. `pair` opens
  the browser; `--no-open` and `ZAS_NO_OPEN=1` keep it closed.
- `zas_pair` takes an optional `code` for the case where the page shows one.
- Older servers are not supported by this release: the claim route is
  required. Older CLIs keep working against the server.

## [0.1.1] - 2026-09-02

### Changed

- Every line the agent prints and every tool result is in English. The pairing
  prompt, the status report and the error sentences were in Spanish.
- The README opens with what Zas is. The README, the package keywords and the
  registry entry no longer call the design end-to-end encryption: the
  product's own privacy page does not, because a separate service derives
  account keys.

## [0.1.0] - 2026-09-02

### Added

- First release.
- Pairing: the agent mints its own key pair on the machine and proves it holds
  the private half by signing a P-256 challenge; the owner approves it from the
  web app and compares a fingerprint before they do.
- `zas_send_file` and `zas_send_note`: send a file or a note into a granted
  channel, end-to-end encrypted on this machine.
- `zas_list_items` and `zas_get_item`: list a channel's recent items and fetch
  one, where the grant includes reading.
- Per-channel grants: the agent holds one channel key per granted channel and
  no key for any other, and the owner can add or drop a channel at any time.
- `--profile`, so one machine can run a Claude Code agent and a Codex agent as
  two separate identities that cannot read each other's keys.
- Install snippets for Claude Code and Codex, printed by `zas-agent pair`.

[Unreleased]: https://github.com/soke1556/zas-agent/compare/v0.14.3...HEAD
[0.14.3]: https://github.com/soke1556/zas-agent/compare/v0.14.2...v0.14.3
[0.14.2]: https://github.com/soke1556/zas-agent/compare/v0.14.1...v0.14.2
[0.14.1]: https://github.com/soke1556/zas-agent/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/soke1556/zas-agent/compare/v0.13.3...v0.14.0
[0.13.3]: https://github.com/soke1556/zas-agent/compare/v0.13.2...v0.13.3
[0.13.2]: https://github.com/soke1556/zas-agent/compare/v0.13.1...v0.13.2
[0.13.1]: https://github.com/soke1556/zas-agent/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/soke1556/zas-agent/compare/v0.12.1...v0.13.0
[0.12.1]: https://github.com/soke1556/zas-agent/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/soke1556/zas-agent/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/soke1556/zas-agent/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/soke1556/zas-agent/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/soke1556/zas-agent/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/soke1556/zas-agent/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/soke1556/zas-agent/compare/v0.6.3...v0.7.0
[0.6.3]: https://github.com/soke1556/zas-agent/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/soke1556/zas-agent/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/soke1556/zas-agent/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/soke1556/zas-agent/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/soke1556/zas-agent/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/soke1556/zas-agent/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/soke1556/zas-agent/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/soke1556/zas-agent/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/soke1556/zas-agent/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/soke1556/zas-agent/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/soke1556/zas-agent/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/soke1556/zas-agent/releases/tag/v0.1.0

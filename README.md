# zas-agent

An MCP server that lets a coding agent — Claude Code, Codex, or anything that
speaks MCP — send files and notes into your [Zas](https://zas.red) channels, and
read items back out of them.

[![npm](https://img.shields.io/npm/v/zas-agent)](https://www.npmjs.com/package/zas-agent)
[![CI](https://github.com/soke1556/zas-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/soke1556/zas-agent/actions/workflows/ci.yml)
[![CodeQL](https://github.com/soke1556/zas-agent/actions/workflows/codeql.yml/badge.svg)](https://github.com/soke1556/zas-agent/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/soke1556/zas-agent/badge)](https://scorecard.dev/viewer/?uri=github.com/soke1556/zas-agent)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-soke1556-zas-agent-bedc75d0/badge.svg)](https://www.tensorblock.co/mcp/servers/github-soke1556-zas-agent-bedc75d0)


## What is Zas

[Zas](https://zas.red) moves things between your devices and the people you
choose: files, photos, text, code. You put something into a channel on one
device and use it on another. Whatever you do not pin leaves on its own after a
few days, so there is nothing to tidy up later. Everything is encrypted on the
device before it is uploaded: the database and the object storage receive
encrypted bytes, not filenames, content or previews.

This package is the piece that lets a coding agent use your channels the way
your other devices do, under an identity of its own that you approve, that you
scope to the channels you choose, and that you can revoke.

## What it does

Your coding agent gets sixteen tools. It can send a file or a note into a channel
you picked, send or receive a file live through Directo, list what is in that
channel, pull one item back onto disk, and change what it sent: an item's
title or text, or the bytes under a file, keeping the item id.
Everything it sends is encrypted on your machine before it leaves, lands in your
account, and is marked in the channel as sent by that agent. The agent has an
identity of its own and never holds your account key: pairing mints a key pair
here, you approve it from the web app, and from then on it signs a challenge to
get a short-lived session.

## Install

Install [Node.js LTS](https://nodejs.org/en/download) (22 or newer) and your
agent's command-line tool first. Reopen your terminal after installing.
Run these commands on the computer where you use the agent.

Choose your agent and pair it. On Windows (PowerShell or CMD):

**Codex**

```
npx.cmd -y zas-agent@latest pair --profile codex
```

**Claude Code**

```
npx.cmd -y zas-agent@latest pair --profile claude-code
```

Open the printed link, approve the channels, and enter the code in the terminal
if the page shows one. Leave the terminal open until pairing finishes.
Then run the matching registration command:

**Codex**

```
cmd /d /c codex mcp add zas "--" npx.cmd -y zas-agent@latest --profile codex
```

**Claude Code**

```
cmd /d /c claude mcp add zas "--" npx.cmd -y zas-agent@latest --profile claude-code
```

On macOS, Linux, or WSL, use `npx` in place of `npx.cmd` and omit
`cmd /d /c `. Pair and register in the same environment. Restart your agent
and ask it to send something to Zas.

For Cline or another MCP client that reads a JSON settings file, see
[llms-install.md](llms-install.md).

If a command is not recognized, install Node.js or the named agent's CLI and
reopen the terminal. The first download needs internet access and may take a
few minutes. Use `@latest` as shown so npm requests the published package
instead of selecting an unbuilt local workspace.

### What pairing does

`zas-agent pair` mints the key pair, registers the public halves, opens the
approval page in your browser, and waits. The terminal shows:

```
Open this page signed in to your Zas account:
  https://zas.red/agents/pair?p=...#port=53211
Fingerprint: 1a2b 3c4d 5e6f 7a8b
Waiting for approval… (expires in 10 minutes)
```

Signed in, name the agent and tick the channels it may use — sending is the
default, reading is a separate switch — and approve. Approval creates
nothing by itself: the page hands a one-time claim code to this terminal
over `127.0.0.1` (the port in the link), and the agent exists only once the
terminal claims with that code and the secret it holds. A link that reached
somebody else is approved on their machine, where nothing listens, and
expires with nothing created.

If the browser cannot reach the terminal — the link was opened on a phone,
or the browser refused the local connection — the page shows the code and
the terminal asks for it. Type it there and nowhere else: with that code,
another terminal that started a pairing could claim it. Pass `--no-open` or
set `ZAS_NO_OPEN=1` to keep the browser closed; the link is printed either
way. The pairing is good for ten minutes before approval and five after;
past that, run the command again.

You can also start the flow from the coding agent with the `zas_pair` tool:
the first call hands back the URL, a later call says whether the approval
landed, and if the page shows a code, a call with `code` claims with it.

## Updates

Automatic updates are on by default in published installations. While serving,
the agent checks npm's `latest` stable release in the background, at most once
per day. It installs newer releases in a separate directory and verifies that
the installed executable reports the expected version. The next agent launch
uses that release. Restart the MCP connection (or your coding agent) to apply it;
running transfers are never restarted by the updater. Pairing and channel grants
stay in place, and an offline or failed update leaves the current version usable.

```sh
zas-agent updates       # show the setting and any release ready to use
zas-agent updates off   # disable automatic downloads and staged launch selection
zas-agent updates on    # enable them again
zas-agent update        # check and stage a release now
```

Use `npx -y zas-agent@latest` in place of `zas-agent` if you have no global
installation. `zas_status` also reports the running version and staged update.
`ZAS_AGENT_AUTO_UPDATE=0` disables the built-in updater; `1` enables it, overriding
the saved setting. An explicit `update` command can still download a release while
updates are off, but it will not be selected until updates are enabled again.
For a pinned installation, use an exact version in the launch command and disable
automatic updates. The documented `npx ...@latest` command still asks npm for the
latest package even when the built-in updater is off.

Updates require npm and install the official `zas-agent` package from
`https://registry.npmjs.org`, including its normal dependency installation scripts
and npm integrity checks. No administrator access is needed. Staged packages live
under `~/.zas/agent/.updates` (or `ZAS_AGENT_HOME/.updates`); old installations are
retained and can be removed with the agent stopped. Source checkouts and prerelease
builds do not update themselves. Existing installations need to upgrade once to a
release containing this updater before these controls are available.

## Why you can trust it

Every line here is a fact. The ones about this package you can check in this
repository. Where a property is enforced by the Zas server, which is not open
source, the sentence says so.

- **The agent has an identity of its own.** `zas-agent pair` generates two key
  pairs on your machine — X25519 to receive channel keys, P-256 to sign
  sign-ins — and the private halves never leave it. The agent never holds your
  account key, and the key-derivation service refuses account-key derivation to
  an agent *(server-side)*.
- **You approve it, and you choose the channels.** Pairing never
  auto-approves. The approval page shows the harness, the host and the key
  fingerprint, and nothing exists until the terminal that started the
  pairing claims it with a code only the approving page received
  *(server-side)*. A pairing link sent to you by someone else creates
  nothing on your account.
- **It holds one key per granted channel, and no key for any other.** Each
  grant carries that channel's key sealed to the agent's X25519 public key. A
  channel you did not grant has no key here to decrypt with, and the server
  checks the live grant on every request *(server-side)*.
- **No password and no API key.** Signing in is a signed challenge traded for a
  one-hour token. There is no password, no API key and no refresh token on
  disk: the agent re-signs from its P-256 key when the token ages out.
- **Everything it sends is visible as its work.** Every item carries the `>_`
  agent mark and the agent's name, in the channel, on every device you read Zas
  from.
- **You can revoke it at any time.** Settings → Agents → the agent → Revoke.
  The session stops, its refresh tokens are revoked *(server-side)*, and the
  next tool call answers "the owner revoked this agent". What it already sent
  stays where it is. You can also drop a single channel and keep the rest.
- **Content is encrypted on your machine before it leaves, the same way the
  app does it.** The
  chunking, the manifest and the envelope formats under `src/shared/` are the
  same modules the Zas web app ships. The server stores ciphertext and never
  sees a channel key, a channel name or item plaintext *(server-side)*.
- **The source is here, and the releases are built from it.** Every npm release
  is published by the `release.yml` workflow in this repository, with npm
  provenance, so the tarball on npm can be traced back to a commit and a
  workflow run.

## What it cannot do

The package refuses some of these on its own, before a request is made. The
ones marked *(server-side)* are enforced by the Zas server.

- **No channel you did not grant.** Not by name, not by id.
- **No shared channel you joined, unless its owner allows it.** You can grant
  a channel you joined, but the grant stays `grant_pending` until that
  channel's owner allows this agent in Zas. The plan also caps how many of
  these channels one agent holds: 2 on Free *(server-side)*.
- **No workspace channel, unless the organization allows agents.** A channel
  an organization manages, or one you created inside its workspace, can be
  granted only while the organization is active and an admin turned agents on
  *(server-side)*.
- **No reading unless the grant says so.** `read` is a separate switch from
  `send`; without it, `zas_list_items` and `zas_get_item` are refused.
- **No stored sending into a view-only channel, and none into a channel in
  Directo mode.** Both are refused before a byte is uploaded. A channel in
  Directo mode takes `zas_send_direct`, a live transfer that stores nothing.
- **No changing what it did not send.** `zas_edit_item` and `zas_replace_file`
  act only on items carrying this agent's mark; anything else is `not_yours`,
  and the server refuses it too *(server-side)*. A replace is for agents only:
  no web or mobile client gets one. An item with a public share is not
  replaced until the share is removed.
- **No receiving unless the grant says read.** Receiving through Directo
  writes a file onto this machine, so `zas_receive_direct` takes the same
  `read` switch as listing. And it only ever runs inside a tool call: the
  agent never watches your channels, so nothing arrives unasked.
- **Nothing outside its allowlist.** The API refuses an agent on every route
  that is not on a short, explicit list, and Firestore rules refuse it your
  account document, your devices, and any channel without an active read grant
  *(server-side)*.
- **Rate limited by the server**, on its own buckets, with the key-derivation
  budget charged to your account so ten agents are not ten times your own
  allowance *(server-side)*.
- **As many agents as your plan or your organization allows** *(server-side)*.
- **Files up to 5 GiB**, subject to your plan's limit. File sends and
  replacements hash incrementally and upload in bounded batches. A file
  changed during the transfer is refused before publication. Image previews
  still decode eligible images in memory; inputs over 80 MiB skip the preview.

### The error vocabulary

The agent answers in a closed set of codes. Anything a server route says that
is not in this set collapses to `upload_failed` or `network`, so no raw server
string ever reaches a terminal.

| Code | What it means |
| --- | --- |
| `not_paired` | This agent is not paired yet. |
| `unsafe_endpoint` | An endpoint or emulator configuration could expose credentials. |
| `identity_permissions` | A secret file is not private to its owner. |
| `secret_store_failed` | The OS secret store cannot save or open this profile. |
| `invalid_voprf_configuration` | The server-selected encryption key has no valid local pin. |
| `invalid_voprf_proof` | The encryption service response failed verification. |
| `identity_corrupt` | The identity file on disk is damaged. |
| `agent_revoked` | The owner revoked this agent. |
| `agent_forbidden` | Only the account owner can do that. |
| `grant_missing` | This agent has no access to that channel. |
| `grant_pending` | That channel belongs to somebody else, and its owner has not allowed this agent yet. |
| `send_forbidden` | This agent cannot send to that channel. |
| `read_forbidden` | This agent cannot read that channel. |
| `direct_mode` | That channel is in Directo mode. |
| `not_direct_mode` | That channel is not in Directo mode. |
| `not_claimed` | Nobody received the file within ten minutes; the offer was withdrawn. |
| `no_offer` | Nobody offered a file through Directo while the call waited. |
| `offer_taken` | Another device received that file first. |
| `direct_cancelled` | The offer was cancelled from the other side. |
| `direct_failed` | The Directo transfer failed in flight. |
| `direct_not_failed` | That job is not a Directo transfer that failed in flight. |
| `file_changed` | The file changed during the transfer; send it again. |
| `webrtc_unavailable` | The WebRTC engine could not be loaded on this machine. |
| `fallback_unavailable` | Reliable delivery is not available right now. |
| `key_stale` | The channel key changed; the owner refreshes it by opening Zas. |
| `quota_exceeded` | The account reached its storage limit. |
| `plan_inactive` | The organization's plan is inactive, so sending to its channels is paused; the owner or a billing admin reactivates it. |
| `rate_limited` | Too many sends in a row. |
| `file_too_big` | The file is over the plan limit. |
| `duplicate` | That item is already in the channel. |
| `not_found` | That item is not in the channel. |
| `not_yours` | That item was not sent by this agent; it can only change its own items. |
| `stale` | That item changed while this agent was working on it; read it again and retry. |
| `not_a_note` | That item is a file, not a note; only its title can change. |
| `not_a_file` | That item is a note, not a file. |
| `item_shared` | That item has a public share; the owner removes the share first. |
| `invalid_cap` | That file is no longer available. |
| `write_failed` | The download destination could not be written. |
| `pairing_expired` | The pairing expired; pair again. |
| `pairing_cancelled` | The owner cancelled the pairing. |
| `claim_mismatch` | The code does not match. |
| `pairing_not_approved` | Nobody has approved this pairing yet. |
| `pairing_claimed` | This pairing was already claimed; pair again. |
| `agent_limit` | The account cannot take another agent; the owner deletes one from Settings → Agents. |
| `grant_limit` | The plan allows fewer channels per agent than this pairing grants. |
| `foreign_limit` | The plan allows this agent fewer channels of other people than this pairing asks for. |
| `feature_disabled` | Agents are not enabled for this account yet. |
| `upload_failed` | The upload failed. |
| `oprf_failed` | Zas did not answer correctly while preparing the file. |
| `network` | Zas cannot be reached. |
| `sign_in_failed` | Zas did not accept this agent session. |
| `bad_signature` | Zas rejected this agent's signature; pair it again. |
| `missing_token` | The session token is missing; pair the agent again. |
| `internal` | Something failed inside the agent. |

Every code comes back as one sentence in English, never as a
stack trace.

## Tools

| Tool | What it does |
| --- | --- |
| `zas_status` | Says whether this agent is paired with a Zas account, and lists the owner's channels it may send to or read from. |
| `zas_pair` | Pairs this agent with a Zas account. The first call returns a URL for the owner to open; a later call says whether they approved. If the page shows a code, a call with `code` claims with it. In a profile that is already paired, approval replaces the old agent. |
| `zas_send_file` | Sends a file from this machine into one of the owner's channels. Returns the item id, or a job id when the upload takes longer than a minute. |
| `zas_send_note` | Sends a note — plain text, or a code snippet with its language — into one of the owner's channels. |
| `zas_send_direct` | Sends a file through Directo: a live, device-to-device transfer into a channel in Directo mode. Nothing is stored. The owner presses Receive on another device within ten minutes; the call returns the result, or a job id after a minute. |
| `zas_send_direct_fallback` | After a Directo send failed in flight, delivers the same file through reliable delivery: encrypted on this machine, stored in Cloudflare R2 for up to 24 hours, off the owner's quota. The owner's choice; the model is told to ask. |
| `zas_receive_direct` | Receives a file the owner sends through Directo, onto this machine. Waits for the offer, takes it, and writes the file to disk. Needs a grant that includes reading, and a channel in Directo mode. Returns the path written, or a job id after a minute. |
| `zas_receive_direct_fallback` | After a Directo receive failed in flight, downloads the encrypted copy the sender chose to store, and decrypts it to the same destination. |
| `zas_list_items` | Lists the most recent items in one of the owner's channels. Needs a grant that includes reading. |
| `zas_get_item` | Fetches one item. A note comes back as text; a file is written to disk. It never overwrites, so the path it answers with can differ from the one you asked for. |
| `zas_edit_item` | Changes an item this agent sent, keeping its id: the title of a file or a note, or a note's text, language and secret cover. Needs a grant that includes reading and sending. The owner's activity log records it. |
| `zas_replace_file` | Replaces the bytes of a file this agent sent with a file from this machine, keeping the item id, its place in the channel and its pin. Returns the item id, or a job id after a minute. Refuses notes, shared items, and items sent by anyone else. |
| `zas_list_listeners` | Lists the owner's computers that listen for jobs on a channel ([listen mode](#listen-mode)), with the projects each one offers. |
| `zas_run_job` | Runs a task, written in plain words, on one of those computers: Claude Code or Codex runs there and the answer comes back. Waits up to 50 seconds, then returns a job id. Needs a grant that includes reading and sending. |
| `zas_job_result` | Reads the answer to a job that `zas_run_job` sent. |
| `zas_jobs` | Lists the sends and Directo transfers this server started, newest first, with the phase each one reached — and where a `job_id` from a long send is redeemed. |

Image previews are optional: JPEG, PNG, WebP, GIF and TIFF images up to
80 MiB and 16 million decoded pixels can receive a preview. Larger images
and unsupported formats are still sent, without a preview.

Jobs belong to the running MCP process. Stored file sends use bounded memory,
but upload progress is not saved across restarts. After a restart, retry the
same send; its content, destination, title and lifetime identify the request
so a lost completion response does not create a second item.

`channel` takes a channel name or a channel id. A name has to match exactly one
of the channels you granted; with exactly one grant, `zas_send_file`,
`zas_send_note`, `zas_send_direct`, `zas_receive_direct`, `zas_edit_item` and
`zas_replace_file` can leave it out.

A replace runs the same pipeline as a send — hash, key derivation, encryption,
then upload or proof per chunk — and posts the new set with the old one to
release. The server moves both sets, the account's storage tally and the item
in one transaction, so a failure leaves everything as it was; a chunk present
in both versions is neither uploaded nor released. Both tools read the item
first and write only over the version they read: an item that changed in
between answers `stale`, and nothing is lost.

Directo needs a native module, [node-datachannel](https://github.com/murat-dogan/node-datachannel),
WebRTC for Node. npm installs a prebuilt binary for Windows, macOS and Linux;
the module loads the first time a Directo tool runs, and a machine where it
cannot load answers `webrtc_unavailable`. Every other tool works without it.

Two things worth knowing before you point a model at your account:

- `zas_send_file` and `zas_send_direct` send any file this process can read —
  `~/.ssh/id_rsa` and a `.env` included. Confirm with the owner before sending secrets, keys or
  credentials. Its tool description says so, so the model reads it too.
- `zas_get_item` and `zas_receive_direct` write a new file under `dest`, or
  under the system temp directory when you leave `dest` out. Neither ever
  overwrites an existing file: a name that is taken gets a suffix, and the path
  they answer with is the one they actually wrote.

Everything those tools touch lands inside your own account and your own
machine. Revoking the agent stops all of them.

## What it sends back

This package reports how it is used, so defects like a release that could not
receive a file at all stop being invisible. It is on by default and it is
yours to turn off:

```bash
npx -y zas-agent telemetry off     # and `on` again, and `telemetry` to see
```

`ZAS_AGENT_TELEMETRY=0` and the cross-vendor `DO_NOT_TRACK=1` do the same
without writing anything. The choice lives in `~/.zas/agent/settings.json` and
covers every profile on the machine; pairing again does not reset it.
`zas_status` always says which way it is set.

What one report carries, and nothing else: the tool that ran, whether it
worked, the closed error code when it did not, which of four duration buckets
it fell in, and the package version. Item transfers also report item category,
transport, byte counts, stage durations, and success/failure/cancellation, joined
by a random per-attempt ID. No file name, no file contents, no path,
no channel name, no error message, no stack.

Where it goes: to Zas, never to an analytics service directly. This package
holds no analytics token and opens no connection to a third party, so no
address of yours reaches one. The report is attributed to the Zas account the
agent is paired with, which the server reads from the session — the request
carries no account or content identifier. Nothing is reported before pairing, because
until then there is no account it could belong to.

A report is never allowed to matter: it is sent after the answer, waited on
for at most five seconds, tried once, and dropped in silence if it fails.

## Data on disk

One directory per profile, so one machine can hold a Claude Code agent and a
Codex agent side by side without either reading the other's keys:

| OS | Path |
| --- | --- |
| macOS, Linux | `~/.zas/agent/<profile>/` |
| Windows | `%USERPROFILE%\.zas\agent\<profile>\` |

Profile metadata is written through temporary files and renamed into place,
so a crash mid-write cannot leave half a file behind:

- `identity.json` — the agent uid, the owner uid, the name, and the two key
  pairs. Back it up like a private key, or delete it and pair again.
- `pending.json` — a pairing that has not been claimed yet. Removed on
  completion, and on a pairing that expired or was cancelled.
- `grants.json` — a one-minute cache of `GET /v1/agents/me`: which channels,
  and the sealed key for each. The channel name stays encrypted here.
  Disposable.
- `fingerprints.json` — hashes of what an identical send produced in the last
  ten minutes, so a retried tool call answers without touching the network. It
  stores hashes, never a title or a note's first line. Disposable.

One more file sits next to the profiles, in `~/.zas/agent/`:

- `settings.json` — whether this machine reports usage, and when the notice
  above was last printed. It belongs to the machine, not to a profile, so one
  decision covers every agent on it.

Private keys, polling secrets and legacy pairing codes migrate out of the old
JSON files on the next start. The replacement metadata is committed only after
storage succeeds. Windows uses current-user DPAPI and an owner-only directory
ACL without inherited grants. macOS uses Keychain; Linux uses Secret Service
through `secret-tool` when a desktop session and that tool are available. A
locked or failing desktop store must be unlocked or repaired before retrying.
Headless Linux uses a `0600` file in a `0700` directory. POSIX secret reads reject
files owned by another user, symlinks, hard links, and group/world permissions;
the error includes the `chmod 600` repair command. `zas_status` reports the store.

Older agent versions cannot read the migrated secret references; keep the
updated agent installed after migration. OS-protected profiles are not portable backups. Pair a new profile on another
machine; do not copy its JSON files and expect them to sign in. OS protection
does not prevent a process already running as your user from using your keys.

Deleting the directory removes the local references. Keychain/Secret Service
entries may remain under service `red.zas.agent`; remove those with the OS
credential manager when discarding a profile. It does not revoke
anything: the account side is closed from the web app, under
Settings → Agents → Revoke.

## Pairing again

A pairing is one profile's key pair, not the machine and not the program. A
profile holds one agent. Running `zas-agent pair` in a profile that is already
paired opens a replacement: the terminal signs the request with the old
identity, the approval page says which agent it replaces and fills in its name
and channels, and the old agent is revoked in the same step that creates the
new one. Its row stays under Settings → Agents as revoked until you remove it,
and it keeps costing a slot until then. If the old agent was already revoked
or removed, `pair` says so and creates a new agent.

One machine that runs Claude Code and Codex has two profiles (`claude-code`
and `codex`), two agents, two approvals and two rows. Revoking one does not
touch the other. Two programs pointed at the same `--profile` act as one
agent: same keys, same channels, one row.

## Configuration

| Setting | Default | What it changes |
| --- | --- | --- |
| `--profile <name>` | `claude-code` | Which identity directory this process uses. Letters, digits, `.`, `_` and `-`, up to 64, and it may not start with a dot. |
| `ZAS_AGENT_HOME` | `~/.zas/agent` | Where the profile directories live. |
| `ZAS_AGENT_TELEMETRY` | unset | `0` turns usage reporting off for this process, `1` on. It outranks the stored choice. |
| `DO_NOT_TRACK` | unset | `1` turns usage reporting off. Read only to turn it off. |
| `ZAS_WEB_BASE` | `https://zas.red` | The web app the pairing URL points at. |
| `ZAS_API_BASE` | `https://zas.red/api` | The API. |
| `ZAS_TOKEN_BASE` | `https://zas.red/anon-token` | The challenge and token routes. |
| `ZAS_OPRF_BASE` | `https://zas.red/oprf` | The blind key-derivation service. |
| `ZAS_FIREBASE_PROJECT` | `zas-me` | The project whose Firestore the read path queries. |
| `ZAS_ALLOW_INSECURE_DEV` | unset | `1` permits HTTP only on `localhost`, `127.0.0.1`, or `::1`. |
| `ZAS_VOPRF_PUBLIC_KEYS` | unset | Operator-provided JSON mapping key IDs to pinned base64 VOPRF public keys. Required when the server selects mode 1. |
| `ZAS_FIREBASE_API_KEY` | the public web key | The key used to exchange a custom token for a session. |

Only `--profile`, `ZAS_AGENT_HOME` and the two telemetry switches are worth
setting by hand. The rest exist
so the package can be pointed at a test deployment.

Saved API/token/OPRF bases are validated on every load. Non-loopback HTTP is
refused even with the dev flag. To run Firebase emulators, set both
`FIREBASE_AUTH_EMULATOR_HOST` and `FIRESTORE_EMULATOR_HOST` to loopback hosts,
all three Zas service bases to loopback, `ZAS_FIREBASE_PROJECT` to a `demo-*`
project, and `ZAS_ALLOW_INSECURE_DEV=1`. Production profiles cannot use these
emulators. Credential-bearing requests refuse redirects. Use a separate
profile for development; repair unsafe saved bases before loading an old one.

## Listen mode

`zas-agent listen` lets this machine run Claude Code or Codex for a job that
arrives as a note in a Zas channel, and post the answer as a note. It is off
until you enable it in `listen.json`.

Send a job in plain words from the Zas app:

```
@job say hello and tell me which folder you are in
@job demo: run the tests and tell me what fails
@job continue: now explain the first failure
```

Or ask ChatGPT, Claude or Grok (with Zas connected) to send a note with the
title `zas-job` and the task as its text. Claude Code and Codex use the tool
`zas_run_job`. A script can send the job as JSON. `zas-agent listen example`
prints a sample of each, with your own names.

You decide who can start a job: your own devices, the agents you list, or
every agent of yours that may send to that channel. Each sender works only in
the projects and modes you allow. Full-access modes are refused.
See [docs/listen.md](https://github.com/soke1556/zas-agent/blob/main/docs/listen.md).

```
zas-agent listen init|check|status|stop|unblock|example [--profile <name>]
zas-agent listen [--profile <name>]
```

## Try it on Glama

[![soke1556/zas-agent MCP server](https://glama.ai/mcp/servers/soke1556/zas-agent/badges/card.svg)](https://glama.ai/mcp/servers/soke1556/zas-agent)

## Development

```
git clone https://github.com/soke1556/zas-agent
cd zas-agent
npm ci
npm test
npm run typecheck
npm run build
node dist/cli.js --version
```

This repository is the public mirror of the `agent/` package of Zas's private
monorepo. It is produced by `scripts/export-public.mjs`, which builds the
package with esbuild and uses the build's own metafile to decide what to copy:
`src/`, `test/`, the package files, and the `src/shared/*` modules the
agent imports. Those shared modules are the client-side crypto and format code — the
chunker, the manifest, the envelope, the key derivation — that the Zas web app
also ships, which is why the encryption the agent performs is the encryption the
app performs. The Zas server is not open source.

Pull requests are welcome against this repository. The maintainer applies
accepted changes back into the monorepo, and the next export brings them here.
See [CONTRIBUTING.md](CONTRIBUTING.md).

`shared-source.json` pins the shared modules and interoperability fixtures to
zas.web commit `46d727a870c64728b42b768950d55d7d7a575181`. CI runs
`npm run check:shared` to detect drift using upstream Git blob IDs. Maintainers
with the private checkout can verify the pin against the actual commit with
`npm run check:shared -- --source ../zas.web`. Apply these agent changes back
to the monorepo before the next export.

This release follows the web reader phase: legacy/v1 and authenticated v2
envelopes can be read; application writers still produce v1. VOPRF mode is
selected by `GET /v1/agents/me`; mode 1 requires a local public-key pin and a
valid batch proof, with no downgrade on failure. Enabling production v2 writes
and coordinating VOPRF adoption across clients remain separate rollout work.

## Security

Please report vulnerabilities privately. [SECURITY.md](SECURITY.md) says how,
and what to expect.

## License

MIT. See [LICENSE](LICENSE).

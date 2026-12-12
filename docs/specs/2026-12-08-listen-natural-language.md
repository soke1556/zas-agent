# Listen mode: jobs in plain words

Date: 2026-12-08. Version: 0.14.0. This adds to
[2026-12-07-listen-mode.md](2026-12-07-listen-mode.md); the risks and checks
there stay as they are.

## Goal

A person can start a job without JSON. A chat assistant that can only send a
note can start one too. A person who meets the feature for the first time
finds out how to use it from the product itself. The JSON job keeps working,
unchanged.

## What a plain job is

A note is a plain job when its text does not start with `{` and one of these
is true:

- it has no title, it comes from the owner's own device, and its text starts
  with `@job` or `@<machine>`;
- it has the title `zas-job` (an agent sets it). An `@<name>` at the start is
  optional; a name that is not `job` and not this machine means the note is
  for another listener, and this one stays silent.

`@job` is for every listener on the channel. Names compare without capitals.

Fixed rules read the text (`src/listen/plain.ts`). No model reads it. The
same note gives the same job on every run.

```
@<target> [<header>:] <task>
```

The header is the text before the first colon of the first line. It counts
only when it has at most four words and every word is known: a project name
of this listener, `claude` or `codex`, or one of `continue`, `resume`,
`continuar`, `seguir`. Any other text before a colon is part of the task.

The listener builds an ordinary `Job` from it:

| Field | Value |
| --- | --- |
| `job`, `conversation` | `note-<row id>`. The row id is unique, so a note runs once. |
| `workflow` | `note` |
| `op` | `new`, or `resume` with a continue word |
| `project` | the named one, else the sender's only project, else refused with `project_needed` |
| `provider` | the named one, else the first that the sender and the project allow, Claude Code first |
| `expires_at` | the time the note was sealed plus the listener's maximum job age |

With a continue word, the job resumes the sender's newest conversation that
is not lost (of the named project or provider, when one is named). With none,
it is refused with `nothing_to_continue`.

The help words (`help`, `?`, `ayuda`, `ajuda`, or nothing after the address)
ask for the listener's own note. Nothing runs.

## Security

A plain job does not widen what a sender may do.

- The row checks run first, as before: who sent the row, the grant, the edit
  check, the hourly limit.
- The built job then passes the same checks as a JSON job: issuer scope,
  project, provider, write mode, age, conversation ownership.
- An untitled plain note is taken only from the owner's own device. An agent
  must set the title, as for JSON.
- The text after the header goes to the CLI as the prompt, on standard input,
  as a JSON job's `prompt` does.
- A hint in a refusal names a field or a rule. It never repeats a value from
  the note.
- New refusal reasons: `project_needed`, `empty_task`, `too_long`,
  `nothing_to_continue`, `owner_device_off`.

One behavior changed: when `owner_devices.allowed` is false and the owner's
device sends an untitled `@job ...` note, the listener answers once an hour
at most with `owner_device_off`. Only the account owner's own devices can
cause this note. A JSON note in the same case still gets no answer.

## Answers

A plain job gets answers in words (`src/listen/words.ts`), in English,
Spanish or Portuguese: one when the job is taken and one at the end. The
title is still `zas-job-result`. The last line is `[<job id>]`. `language` in
`listen.json` chooses the language; the default comes from the machine.

A JSON job gets JSON answers, as before, with one new optional field, `hint`.

## The listener's own note

`zas-agent listen` posts one note with the title `zas-listener` in the
results channel: when it is new, when the config, the version or the language
changes, and every four days. The note has samples with the real machine,
channel and project names. Its last line is one JSON object:

```json
{"zas_listener":1,"machine":"win-box","listener":"<agent uid>","version":"0.14.0","at":"...","inbox":"Jobs","results":"Job results","projects":{"demo":{"providers":["claude"],"writes":false}},"accepts":{"owner_devices":true,"any_agent":false,"issuers":1}}
```

It names projects, never their folders. A sender reads it to find the
listener; it gives no right to anything. The listener checks every job as
before, whatever a note in the channel says.

## Tools for a sending agent

`src/listen/remote.ts`, registered in `src/server.ts`:

- `zas_list_listeners` reads the channel in pages of 50 and returns each
  machine's newest `zas-listener` card. The card must name the agent that
  sent it. Cards from different agents claiming one machine flag a conflict.
- `zas_run_job`: picks the listener and the project (the only one, or the
  named one), sends a JSON job, and reads the channel every 4 seconds for at
  most 50 seconds. It refuses to send when this agent is the listener.
- `zas_job_result`: reads the answer by job id.

## First use

- `zas-agent listen init` and `zas-agent listen` print one line that shows the
  first note to write.
- `zas-agent listen example` prints three ways to send a job. It works before
  the config is valid, with placeholder names.
- The listener's own note and `@job help` show the same samples in the
  channel, where the person is.

// The sender's side of listen mode, for a coding agent: find the computers
// that listen on a channel, send one a job, and read the answer. Nothing here
// is trusted by a listener: the job is an ordinary note, and the listener
// applies every check to it.
import { randomBytes } from 'node:crypto';
import {
  JOB_TITLE, LISTENER_TITLE, NAME_RE, PROMPT_MAX_BYTES, RESULT_TITLE, type Job, type Provider, type ResultBody,
} from './job.js';
import { parseCard, type Card } from './words.js';

export interface RemoteNote {
  title: string;
  text?: string;
  created_at: string;
  by_agent: boolean;
  /** The uid of the agent that sent it. The server sets it, so a note cannot
   *  claim another agent's uid. */
  agent?: string;
}

export interface RemoteDeps {
  /** This agent's own uid: a listener never runs its own notes. */
  selfUid: string;
  /** Matching agent notes across the channel, newest first. */
  listNotes(channel: string | undefined, titles: readonly string[]): Promise<RemoteNote[]>;
  /** The newest items, used when polling for a job just sent to a known listener. */
  listRecent(channel: string | undefined): Promise<RemoteNote[]>;
  /** Sends a job note; answers with the item id. */
  send(note: { text: string; title: string; channel: string | undefined }): Promise<string>;
  now(): number;
  sleep(ms: number): Promise<void>;
  id(): string;
}

export const randomId = (): string => randomBytes(6).toString('hex');

export const FINAL_STATUSES = new Set(['done', 'failed', 'refused', 'interrupted']);
export const WAIT_DEFAULT_S = 45;
export const WAIT_MAX_S = 50;
export const WAIT_STEP_MS = 4000;
/** A listener caps this with its own limit (60 minutes unless changed). */
export const JOB_LIFE_MS = 30 * 60 * 1000;

export interface ListenerInfo {
  machine: string;
  projects: Card['projects'];
  version: string;
  /** When the listener last posted its note. A note that is days old does not
   *  prove the listener runs now. */
  seen: string;
  /** Where its jobs go, when that is another channel than the one read. */
  inbox: string;
  /** True when this agent is that listener: it cannot send itself a job. */
  self: boolean;
  /** The uid of the agent that listens there. */
  listener: string;
  /** True when two agents posted a note for this machine name. No job goes
   *  to such a name: one of the notes is not the listener's. */
  conflict?: true;
}

/** The listeners that posted their note in a channel, newest note per machine. */
export function listenersIn(notes: RemoteNote[], selfUid: string): ListenerInfo[] {
  const byMachine = new Map<string, ListenerInfo>();
  for (const note of notes) {
    if (note.title !== LISTENER_TITLE || !note.by_agent || typeof note.text !== 'string') continue;
    const card = parseCard(note.text);
    // A note counts only when the agent it names is the agent that sent it.
    if (!card || note.agent === undefined || note.agent !== card.listener) continue;
    const key = card.machine.toLowerCase();
    const known = byMachine.get(key);
    if (known) {
      if (known.listener !== card.listener) known.conflict = true;
      continue;
    }
    byMachine.set(key, {
      machine: card.machine,
      projects: card.projects,
      version: card.version,
      seen: card.at || note.created_at,
      inbox: card.inbox,
      self: card.listener === selfUid,
      listener: card.listener,
    });
  }
  return [...byMachine.values()];
}

export async function listListeners(deps: RemoteDeps, channel: string | undefined): Promise<ListenerInfo[]> {
  return listenersIn(await deps.listNotes(channel, [LISTENER_TITLE]), deps.selfUid);
}

/** The answers to a job. An answer counts only when the agent that sent the
 *  note is the listener it names, and that listener posted the note for its
 *  machine in the same channel (or is the one the job went to). So another
 *  agent that can write in the channel cannot answer in a listener's name. */
function resultsFor(notes: RemoteNote[], job: string, selfUid: string, sentTo?: string): ResultBody[] {
  const listeners = sentTo === undefined ? listenersIn(notes, selfUid) : [];
  const found: ResultBody[] = [];
  for (const note of notes) {
    if (note.title !== RESULT_TITLE || !note.by_agent || typeof note.text !== 'string') continue;
    let value: unknown;
    try { value = JSON.parse(note.text); } catch { continue; }
    const body = value as Partial<ResultBody> | null;
    if (!body || typeof body !== 'object' || body.zas_job_result !== 1 || body.job !== job) continue;
    if (note.agent === undefined || note.agent !== body.listener) continue;
    if (sentTo !== undefined) {
      if (note.agent !== sentTo) continue;
    } else {
      const machine = typeof body.machine === 'string' ? body.machine.toLowerCase() : '';
      const known = listeners.find((l) => l.machine.toLowerCase() === machine);
      if (!known || known.conflict || known.listener !== note.agent) continue;
    }
    found.push(body as ResultBody);
  }
  return found;
}

export interface JobAnswer {
  job: string;
  /** `sent` until the listener answers. */
  status: ResultBody['status'] | 'sent';
  final: boolean;
  machine?: string;
  project?: string;
  conversation?: string;
  result?: string;
  reason?: string;
  hint?: string;
  detail?: string;
  truncated?: boolean;
  next?: string;
}

function answerOf(job: string, bodies: ResultBody[]): JobAnswer {
  const last = bodies.find((b) => FINAL_STATUSES.has(b.status))
    ?? bodies.find((b) => b.status === 'running') ?? bodies[0];
  if (!last) {
    return {
      job, status: 'sent', final: false,
      next: 'No answer yet. Call zas_job_result with this job id in a moment. No answer after a minute means no listener took it: it is off, it does not accept this agent, or the machine name is wrong.',
    };
  }
  const final = FINAL_STATUSES.has(last.status);
  return {
    job,
    status: last.status,
    final,
    machine: last.machine,
    ...(last.project ? { project: last.project } : {}),
    ...(last.conversation ? { conversation: last.conversation } : {}),
    ...(last.result !== undefined ? { result: last.result } : {}),
    ...(last.reason ? { reason: last.reason } : {}),
    ...(last.hint ? { hint: last.hint } : {}),
    ...(last.detail ? { detail: last.detail } : {}),
    ...(last.truncated ? { truncated: true } : {}),
    ...(final
      ? (last.status === 'done' && last.conversation
        ? { next: `To go on with the same conversation, call zas_run_job with conversation "${last.conversation}" and resume true.` }
        : {})
      : { next: 'Still running. Call zas_job_result with this job id to read the answer.' }),
  };
}

/** The newest answer to a job, from the channel the listener answers in. */
export async function jobResult(
  deps: RemoteDeps, channel: string | undefined, job: string, sentTo?: string,
): Promise<JobAnswer> {
  const notes = sentTo === undefined
    ? await deps.listNotes(channel, [LISTENER_TITLE, RESULT_TITLE])
    : await deps.listRecent(channel);
  return answerOf(job, resultsFor(notes, job, deps.selfUid, sentTo));
}

export interface RunJobInput {
  prompt: string;
  /** The channel the listener answers in (and, in the usual setup, reads). */
  channel?: string;
  /** The channel the listener reads jobs in, when it is another one. The job
   *  goes there only when the caller names it. */
  inbox?: string;
  machine?: string;
  project?: string;
  provider?: Provider;
  /** A name for the conversation, to continue it later. */
  conversation?: string;
  /** Continue `conversation` in place of starting it. */
  resume?: boolean;
  wait_seconds?: number;
}

/** A job that was not sent, with what the caller must change. */
export class JobRefusal extends Error {}

function refuse(message: string): never {
  throw new JobRefusal(message);
}

/** Sends a job and waits a short time for its answer. */
export async function runJob(deps: RemoteDeps, input: RunJobInput): Promise<JobAnswer> {
  if (input.prompt.trim() === '') refuse('prompt is empty');
  if (Buffer.byteLength(input.prompt, 'utf8') > PROMPT_MAX_BYTES) refuse(`prompt is longer than ${PROMPT_MAX_BYTES} bytes`);
  if (input.resume && !input.conversation) refuse('resume needs the conversation name of the earlier job');
  if (input.conversation !== undefined && !NAME_RE.test(input.conversation)) {
    refuse('conversation must be 1 to 64 letters, digits, ".", "_" or "-"');
  }

  const listeners = await listListeners(deps, input.channel);
  if (listeners.length === 0) {
    refuse('no listener has posted its note in this channel. On the computer that must run the job, set up and start "zas-agent listen" (https://docs.zas.red/agents/listen), and give this agent Read on the channel it answers in.');
  }
  const wanted = input.machine?.toLowerCase();
  const listener = wanted
    ? listeners.find((l) => l.machine.toLowerCase() === wanted)
    : listeners.length === 1 ? listeners[0] : undefined;
  if (!listener) {
    refuse(`say which machine. Listeners here: ${listeners.map((l) => l.machine).join(', ')}`);
  }
  if (listener.conflict) {
    refuse(`two agents posted a listener note for ${listener.machine}, so the job was not sent. The owner must remove the note that is not the listener's.`);
  }
  if (listener.self) {
    refuse(`this agent is the listener on ${listener.machine}, and a listener never runs its own notes. Send the job from another agent or profile.`);
  }
  const names = Object.keys(listener.projects);
  const project = input.project
    ? names.find((n) => n.toLowerCase() === input.project!.toLowerCase())
    : names.length === 1 ? names[0] : undefined;
  if (!project) refuse(`say which project. Projects on ${listener.machine}: ${names.join(', ') || 'none'}`);
  const providers = listener.projects[project].providers;
  const provider = input.provider ?? providers[0];
  if (!provider || !providers.includes(provider)) {
    refuse(`project ${project} on ${listener.machine} runs with: ${providers.join(', ') || 'nothing'}`);
  }

  const id = `job-${deps.id()}`;
  const job: Job = {
    zas_job: 1,
    op: input.resume ? 'resume' : 'new',
    job: id,
    workflow: 'tool',
    machine: listener.machine,
    provider,
    project,
    conversation: input.conversation ?? `conv-${deps.id()}`,
    prompt: input.prompt,
    expires_at: new Date(deps.now() + JOB_LIFE_MS).toISOString(),
  };
  // The listener's note names its inbox. When that is the channel this agent
  // read, the id the caller gave is used as it is.
  const sameChannel = !listener.inbox || input.channel === undefined
    || listener.inbox.toLowerCase() === input.channel.toLowerCase();
  // A note can name any channel as its inbox. The task goes to another
  // channel only when the caller names that channel too.
  if (!sameChannel && input.inbox?.toLowerCase() !== listener.inbox.toLowerCase()) {
    refuse(`the listener on ${listener.machine} reads jobs in the channel "${listener.inbox}", not in this one. If the owner wants the task sent there, call zas_run_job again with inbox "${listener.inbox}".`);
  }
  await deps.send({ text: JSON.stringify(job), title: JOB_TITLE, channel: sameChannel ? input.channel : listener.inbox });

  const waitMs = Math.min(Math.max(input.wait_seconds ?? WAIT_DEFAULT_S, 0), WAIT_MAX_S) * 1000;
  const until = deps.now() + waitMs;
  let answer = answerOf(id, []);
  while (deps.now() < until) {
    await deps.sleep(WAIT_STEP_MS);
    try {
      answer = await jobResult(deps, input.channel, id, listener.listener);
    } catch { /* a read that fails once is tried again; the job is already sent */ }
    if (answer.final) break;
  }
  return { ...answer, conversation: answer.conversation ?? job.conversation, machine: listener.machine, project };
}

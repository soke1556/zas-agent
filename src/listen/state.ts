// The listener's memory: what it has seen, what it ran, and which local session
// each conversation name maps to. A job is never run twice, so the phase that
// says "this may have run" must reach the disk before the process starts. Every
// write is therefore a temp file, fsync, rename, and a folder fsync where the
// system allows one.
import {
  closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { isObject } from './config.js';
import type { Op, Provider, ResultStatus } from './job.js';

export const STATE_VERSION = 1;
export const ROW_KEEP_MS = 24 * 60 * 60 * 1000;
export const ROW_KEEP_MAX = 5000;
export const JOB_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const CONVERSATION_MAX = 200;
export const CONVERSATION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

/** What happened to a job. `received` waits for a slot; `launching` and
 *  `running` may have run, so they are never launched again; the rest are
 *  final. */
export type Phase =
  | 'received' | 'launching' | 'running' | 'done' | 'failed' | 'refused' | 'interrupted';

export const OPEN_PHASES: ReadonlySet<Phase> = new Set(['received', 'launching', 'running']);

export interface Conversation {
  provider: Provider;
  project: string;
  /** The issuer's agent uid, or "owner" for a person's own device. */
  issuer: string;
  /** Claude Code: the session id the listener chose. Codex: the thread id the
   *  CLI printed, absent until it does. */
  session?: string;
  lost?: boolean;
  created: number;
  last: number;
}

export interface JobRecord {
  phase: Phase;
  row: string;
  op: Op;
  issuer: string;
  conversation: string;
  workflow: string;
  provider: Provider;
  project: string;
  at: number;
  /** Kept only while a job waits; dropped once it runs. */
  prompt?: string;
  deadline?: number;
  /** The hash of the config that accepted the job. A job that waits is
   *  launched only under that same config, also after a restart. */
  config?: string;
  /** The real folder of a write job, from its launch until its guarded files
   *  were checked. A job found open with this field blocks the folder. */
  guarded?: string;
  /** The job came in plain words, so its answers are words too. */
  plain?: boolean;
}

export interface ListenState {
  v: number;
  cursor: number;
  /** When this state was made. Rows from before it never run, even inside
   *  the cursor's overlap. */
  floor: number;
  last_poll: number;
  rows: Record<string, number>;
  jobs: Record<string, JobRecord>;
  conversations: Record<string, Conversation>;
  /** issuer → [hour start, count, rate note sent this hour] */
  rates: Record<string, [number, number, boolean]>;
  last_gap?: { from: number; to: number };
  ignored: Record<string, number>;
  /** Notes still to send, oldest first. Each text is saved before the first
   *  try, so a resend after a crash is byte-equal and the note sender's
   *  receipt (and the server's idempotency key) answers it with the same item. */
  outbox: OutboxEntry[];
  /** Projects no job may use until a person runs `listen unblock`: the guard
   *  could not scan or put back everything, or a file changed after the job
   *  ended. What a job left there can still run code. */
  blocked: Record<string, BlockedProject>;
  /** The listener's last note about itself: what it was made from, and when. */
  card?: { mark: string; at: number };
  /** The hour in which a person was last told that their devices may not
   *  send jobs. */
  owner_off?: number;
}

/** Keyed by the project's real folder path. */
export interface BlockedProject {
  at: number;
  job: string;
  /** The project name the job used, for messages only. */
  project: string;
  why: 'not_restored' | 'late_change' | 'interrupted';
}

export interface OutboxEntry {
  key: string;
  text: string;
  /** `info` is the listener's own note, not an answer to a job. */
  status: ResultStatus | 'info';
  /** The note's title, when it is not the result title. */
  title?: string;
  /** Sent to the webhook once the note is in Zas. */
  webhook?: Record<string, unknown>;
  tries: number;
}

export class StateError extends Error {}

export function emptyState(now: number): ListenState {
  return { v: STATE_VERSION, cursor: now, floor: now, last_poll: 0, rows: {}, jobs: {}, conversations: {}, rates: {}, ignored: {}, outbox: [], blocked: {} };
}

/** The saved state, or null when there is none. A file that exists and does
 *  not parse stops the listener: starting over would forget which jobs ran. */
export function loadState(path: string): ListenState | null {
  let raw: string;
  try { raw = readFileSync(path, 'utf8'); } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new StateError(`cannot read ${path}: ${(err as Error).message}`);
  }
  let value: unknown;
  try { value = JSON.parse(raw); } catch {
    throw new StateError(`${path} is not valid JSON. Fix or move it by hand; the listener will not reset it.`);
  }
  if (!isObject(value) || value.v !== STATE_VERSION || typeof value.cursor !== 'number'
    || !isObject(value.rows) || !isObject(value.jobs) || !isObject(value.conversations)
    || !isObject(value.rates)) {
    throw new StateError(`${path} does not have the expected form. Fix or move it by hand; the listener will not reset it.`);
  }
  const state = value as unknown as ListenState;
  state.ignored = isObject(state.ignored) ? state.ignored : {};
  state.last_poll = typeof state.last_poll === 'number' ? state.last_poll : 0;
  state.floor = typeof state.floor === 'number' ? state.floor : state.cursor;
  state.outbox = Array.isArray(state.outbox) ? state.outbox : [];
  if (value.blocked !== undefined && !isObject(value.blocked)) {
    throw new StateError(`${path} has a "blocked" field that is not an object. Fix it by hand; the listener will not reset it.`);
  }
  state.blocked = isObject(state.blocked) ? state.blocked : {};
  return state;
}

export interface WriteFs {
  write(path: string, data: string): void;
  rename(from: string, to: string): void;
  syncDir(path: string): void;
  sleep(ms: number): void;
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export const realWriteFs: WriteFs = {
  write(path, data) {
    const fd = openSync(path, 'w', 0o600);
    try {
      writeSync(fd, data);
      fsyncSync(fd);
    } finally { closeSync(fd); }
  },
  rename: renameSync,
  syncDir(path) {
    // Windows cannot open a folder for fsync; NTFS journals the rename.
    if (process.platform === 'win32') return;
    let fd: number | undefined;
    try {
      fd = openSync(path, 'r');
      fsyncSync(fd);
    } catch { /* some file systems refuse; the file itself is synced */ } finally {
      if (fd !== undefined) closeSync(fd);
    }
  },
  sleep: sleepSync,
};

/** Write the state so a crash leaves either the old file or the new one. */
export function saveState(path: string, state: ListenState, fs: WriteFs = realWriteFs): void {
  const tmp = `${path}.${process.pid}.tmp`;
  fs.write(tmp, `${JSON.stringify(state)}\n`);
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.rename(tmp, path);
      break;
    } catch (err) {
      // A virus scanner or an indexer can hold the old file open for a moment
      // on Windows. Wait it out; past 2 seconds something is wrong.
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') && attempt < 10) {
        fs.sleep(200);
        continue;
      }
      try { unlinkSync(tmp); } catch { /* leave it */ }
      throw new StateError(`cannot save ${path}: ${(err as Error).message}`);
    }
  }
  fs.syncDir(dirname(path));
}

/** Drop what the listener no longer needs. Rows older than a day cannot come
 *  back (the cursor is past them); jobs older than 7 days outlive every note
 *  and every deadline. A job that is not finished is never dropped. */
export function prune(state: ListenState, now: number): void {
  const rows = Object.entries(state.rows)
    .filter(([, at]) => now - at < ROW_KEEP_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, ROW_KEEP_MAX);
  state.rows = Object.fromEntries(rows);
  for (const [id, job] of Object.entries(state.jobs)) {
    if (!OPEN_PHASES.has(job.phase) && now - job.at > JOB_KEEP_MS) delete state.jobs[id];
  }
  const conversations = Object.entries(state.conversations)
    .filter(([, c]) => now - c.last < CONVERSATION_IDLE_MS)
    .sort((a, b) => b[1].last - a[1].last)
    .slice(0, CONVERSATION_MAX);
  state.conversations = Object.fromEntries(conversations);
  for (const [issuer, [hour]] of Object.entries(state.rates)) {
    if (now - hour > 2 * 60 * 60 * 1000) delete state.rates[issuer];
  }
}

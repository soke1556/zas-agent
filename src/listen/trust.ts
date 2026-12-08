// Who may turn a note into a local run. Each function here is pure, so the
// tests can walk every refusal without a server. The order matters: the checks
// that need no decryption come first, and a row from anyone who is not a
// trusted issuer never earns a reply.
import { isAgentUid, isWriteMode, type ListenConfig, type Scope } from './config.js';
import {
  JOB_TITLE, parseJob, zonedTime, type Job,
} from './job.js';
import type { ListenState } from './state.js';

/** Row fields that only a drop-off, a request, an overwrite or a Nearby
 *  delivery sets. A job note never carries one. */
export const FOREIGN_FIELDS = ['outside', 'overwrite_from', 'nearby_delivery_id', 'dropoff_id', 'pedido_id'] as const;

export const MAX_FUTURE_MS = 5 * 60 * 1000;
export const MAX_JOB_AGE_CAP_MS = 24 * 60 * 60 * 1000;
export const OWNER_ISSUER = 'owner';

export interface InboxRow {
  id: string;
  sender?: string;
  agent?: string;
  /** Firestore's own create and update times, as the raw strings it sent. */
  createTime?: string;
  updateTime?: string;
  createdAt: number | null;
  expiresAt: number | null;
  manifestEnc?: string;
  bar: boolean;
  /** Which of FOREIGN_FIELDS the row has. */
  foreign: string[];
}

export interface Issuer {
  /** The agent uid, or OWNER_ISSUER for a person's own device. */
  id: string;
  label: string;
  scope: Scope;
}

export type RowVerdict =
  | { kind: 'ignore'; reason: string }
  | { kind: 'issuer'; issuer: Issuer };

/** Checks 3 and 4: plain metadata and the server-attested issuer. */
export function assessRow(row: InboxRow, config: ListenConfig, ownerUid: string, selfUid: string): RowVerdict {
  if (!row.id || row.bar || !row.manifestEnc) return { kind: 'ignore', reason: 'unreadable' };
  if (row.foreign.length > 0) return { kind: 'ignore', reason: 'foreign_row' };
  if (row.sender !== ownerUid) return { kind: 'ignore', reason: 'wrong_sender' };
  if (row.agent !== undefined) {
    if (row.agent === selfUid) return { kind: 'ignore', reason: 'own_note' };
    const entry = config.issuers.find((i) => i.agent_uid === row.agent);
    if (entry) return { kind: 'issuer', issuer: { id: entry.agent_uid, label: entry.label, scope: entry } };
    // Not listed. With `any_agent` on, the server's word that this agent of
    // the account wrote the row is enough, and its Send grant on the inbox is
    // checked before a launch like any issuer's (check 13).
    if (!config.any_agent.allowed) return { kind: 'ignore', reason: 'unlisted_agent' };
    // The uid becomes an issuer id: a key in the state, and the name the
    // grant is read by. Anything that is not a plain agent uid is dropped, so
    // it can never equal OWNER_ISSUER, which skips the grant check.
    if (!isAgentUid(row.agent) || row.agent === OWNER_ISSUER) return { kind: 'ignore', reason: 'bad_agent_uid' };
    return { kind: 'issuer', issuer: { id: row.agent, label: `agent ${row.agent}`, scope: config.any_agent } };
  }
  if (!config.owner_devices.allowed) return { kind: 'ignore', reason: 'owner_device_off' };
  return { kind: 'issuer', issuer: { id: OWNER_ISSUER, label: 'your device', scope: config.owner_devices } };
}

/** Check 5: a row nobody touched after it was written. The strings are
 *  compared as Firestore sent them, to the microsecond. */
export function unmodified(row: InboxRow): boolean {
  return typeof row.createTime === 'string' && row.createTime !== ''
    && row.createTime === row.updateTime;
}

export interface Opened {
  kind?: unknown;
  title?: unknown;
  text?: unknown;
  created_at?: unknown;
}

function untitled(manifest: Opened): boolean {
  return manifest.title === undefined || manifest.title === null
    || (typeof manifest.title === 'string' && manifest.title.trim() === '');
}

/** Whether a note is meant as a job: its title is `zas-job` (also with other
 *  capitals or spaces around it, which is a mistake the sender is told
 *  about), or it has no title and its text starts as a JSON object and names
 *  `zas_job`. Any other note is ordinary channel content and earns no reply.
 *  This is a wide first look: `assessJob` then decides, and a note that
 *  passes here with a mistake in it is refused there. */
export function looksLikeJob(manifest: Opened): boolean {
  if (manifest.kind !== 'text' || typeof manifest.text !== 'string') return false;
  if (typeof manifest.title === 'string' && manifest.title.trim().toLowerCase() === JOB_TITLE) return true;
  return untitled(manifest) && manifest.text.trimStart().startsWith('{') && manifest.text.includes('zas_job');
}

export type JobVerdict =
  /** No reply: an ordinary note, another machine's job, or a job already handled. */
  | { kind: 'silent'; reason: string; job?: Job }
  | { kind: 'refuse'; reason: string; job?: Job }
  | { kind: 'accept'; job: Job; deadline: number };

/** Checks 6 to 11, after the row's manifest opened. */
export function assessJob(
  manifest: Opened,
  issuer: Issuer,
  config: ListenConfig,
  state: ListenState,
  now: number,
): JobVerdict {
  if (!looksLikeJob(manifest)) return { kind: 'silent', reason: 'not_a_job' };
  // The title is the mark that a note is meant as a job. Only a person's own
  // device may leave it out: the app saves a title as a later change, and a
  // changed row is refused. An agent sets the title in the same write, so a
  // JSON text it only passed on is not a job.
  if (manifest.title !== JOB_TITLE && !(untitled(manifest) && issuer.id === OWNER_ISSUER)) {
    return { kind: 'refuse', reason: 'bad_job' };
  }
  const sealedAt = zonedTime(manifest.created_at);
  if (sealedAt === null) return { kind: 'refuse', reason: 'bad_job' };
  const job = parseJob(manifest.text as string);
  if (!job) return { kind: 'refuse', reason: 'bad_job' };
  if (job.machine !== config.machine) return { kind: 'silent', reason: 'other_machine', job };
  if (state.jobs[job.job]) return { kind: 'silent', reason: 'duplicate', job };

  const scope = issuer.scope;
  if (!scope.ops.includes(job.op) || !scope.providers.includes(job.provider) || !scope.projects.includes(job.project)) {
    return { kind: 'refuse', reason: 'not_for_issuer', job };
  }
  const project = config.projects[job.project];
  if (!project) return { kind: 'refuse', reason: 'unknown_project', job };
  if (!config.providers[job.provider] || !(job.provider === 'claude' ? project.claude : project.codex)) {
    return { kind: 'refuse', reason: 'provider_not_configured', job };
  }
  if (isWriteMode(project, job.provider) && !scope.allow_write) {
    return { kind: 'refuse', reason: 'write_not_allowed', job };
  }

  if (sealedAt > now + MAX_FUTURE_MS) return { kind: 'refuse', reason: 'expired', job };
  const maxAge = Math.min(config.max_job_age_minutes * 60_000, MAX_JOB_AGE_CAP_MS);
  const deadline = Math.min(zonedTime(job.expires_at)!, sealedAt + maxAge);
  if (now >= deadline) return { kind: 'refuse', reason: 'expired', job };

  const existing = state.conversations[job.conversation];
  if (job.op === 'new') {
    if (existing) return { kind: 'refuse', reason: 'conversation_exists', job };
  } else {
    if (!existing) return { kind: 'refuse', reason: 'unknown_conversation', job };
    if (existing.issuer !== issuer.id || existing.provider !== job.provider || existing.project !== job.project) {
      return { kind: 'refuse', reason: 'not_your_conversation', job };
    }
    if (existing.lost) return { kind: 'refuse', reason: 'conversation_lost', job };
  }
  return { kind: 'accept', job, deadline };
}

export const HOUR_MS = 60 * 60 * 1000;

/** Check 12. Counts the row and says whether it may go on, and whether the
 *  one rate_limited note of this hour is still to be sent. */
export function countRate(
  state: ListenState, issuer: string, limit: number, now: number,
): { allowed: boolean; notify: boolean } {
  const hour = now - (now % HOUR_MS);
  const entry = state.rates[issuer];
  const current: [number, number, boolean] = entry && entry[0] === hour ? entry : [hour, 0, false];
  current[1] += 1;
  state.rates[issuer] = current;
  if (current[1] <= limit) return { allowed: true, notify: false };
  const notify = !current[2];
  current[2] = true;
  return { allowed: false, notify };
}

export interface GrantRow {
  status?: unknown;
  send?: unknown;
}

/** Check 13: a grant that exists, is active and may send. A missing row is a
 *  removed agent, which is a revoked one. */
export function grantLive(grant: GrantRow | null): boolean {
  return !!grant && grant.status === 'active' && grant.send === true;
}

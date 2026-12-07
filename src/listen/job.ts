// The wire format of listen mode: the job note an issuer sends, and the result
// note the listener answers with. Everything in a job is data. The parser is
// strict on purpose: an unknown field is refused, not ignored, so a future
// field can never be silently dropped by an older listener that then runs the
// job without the limit the field was meant to add.

export const JOB_TITLE = 'zas-job';
export const RESULT_TITLE = 'zas-job-result';

export const JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{5,63}$/;
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
/** ISO 8601 with a zone, the only form a sealed time or an expiry may take. */
export const ISO_ZONED_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
export const PROMPT_MAX_BYTES = 32_768;

export type Op = 'new' | 'resume';
export type Provider = 'claude' | 'codex';
export const OPS: readonly Op[] = ['new', 'resume'];
export const PROVIDERS: readonly Provider[] = ['claude', 'codex'];

export interface Job {
  zas_job: 1;
  op: Op;
  job: string;
  workflow: string;
  machine: string;
  provider: Provider;
  project: string;
  conversation: string;
  prompt: string;
  expires_at: string;
}

const JOB_KEYS = new Set([
  'zas_job', 'op', 'job', 'workflow', 'machine', 'provider', 'project',
  'conversation', 'prompt', 'expires_at',
]);

/** A zoned ISO time, as milliseconds, or null. `Date.parse` alone would take
 *  "2026-12-07" (no zone, read as UTC) and many other loose forms. */
export function zonedTime(value: unknown): number | null {
  if (typeof value !== 'string' || !ISO_ZONED_RE.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** The job in a note's text, or null for anything that is not exactly one. */
export function parseJob(text: string): Job | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  for (const key of Object.keys(o)) if (!JOB_KEYS.has(key)) return null;
  if (o.zas_job !== 1) return null;
  if (!OPS.includes(o.op as Op)) return null;
  if (!PROVIDERS.includes(o.provider as Provider)) return null;
  if (typeof o.job !== 'string' || !JOB_ID_RE.test(o.job)) return null;
  for (const key of ['workflow', 'machine', 'project', 'conversation']) {
    if (typeof o[key] !== 'string' || !NAME_RE.test(o[key] as string)) return null;
  }
  if (typeof o.prompt !== 'string' || o.prompt.length === 0 || o.prompt.includes('\0')) return null;
  if (Buffer.byteLength(o.prompt, 'utf8') > PROMPT_MAX_BYTES) return null;
  if (zonedTime(o.expires_at) === null) return null;
  return o as unknown as Job;
}

export type ResultStatus =
  | 'received' | 'running' | 'done' | 'failed' | 'refused' | 'interrupted' | 'gap';

export interface ResultBody {
  zas_job_result: 1;
  status: ResultStatus;
  at: string;
  listener: string;
  machine: string;
  /** The inbox row a refusal is about, when it carried no readable job. */
  row?: string;
  job?: string;
  workflow?: string;
  provider?: Provider;
  project?: string;
  conversation?: string;
  reason?: string;
  queued?: boolean;
  result?: string;
  truncated?: boolean;
  exit_code?: number;
  /** What the CLI itself said about a failure: one short line. */
  detail?: string;
  denied?: string[];
  /** Guarded files a write job changed; all were put back. */
  guarded?: string[];
  /** Guarded files that could not be put back. */
  not_restored?: string[];
  gap_from?: string;
  gap_to?: string;
}

/** The job's own fields that a result repeats. Only fields that passed the
 *  schema are echoed; the prompt never is. */
export function jobEcho(job: Job): Pick<ResultBody, 'job' | 'workflow' | 'provider' | 'project' | 'conversation'> {
  return {
    job: job.job,
    workflow: job.workflow,
    provider: job.provider,
    project: job.project,
    conversation: job.conversation,
  };
}

/** Cut text to at most `max` characters, never inside a surrogate pair. */
export function clip(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), truncated: true };
}

export function resultText(body: ResultBody): string {
  return JSON.stringify(body);
}

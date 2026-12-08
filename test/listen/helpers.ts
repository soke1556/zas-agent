// Fakes for listen mode: a config built in code, an in-memory Zas, and rows
// whose "sealed" manifest is a plain object the fake opens.
import { sep } from 'node:path';
import type { ListenConfig } from '../../src/listen/config.js';
import type { ListenZas, PagedRow, PageAfter, RosterEntry } from '../../src/listen/inbox.js';
import type { Job } from '../../src/listen/job.js';
import type { GrantRow, InboxRow, Opened } from '../../src/listen/trust.js';

/** A full path in the form of the system the tests run on: C:\work\demo on
 *  Windows, /work/demo elsewhere. With no part, the root. */
export const WIN = sep === '\\';
export function abs(...parts: string[]): string {
  return (WIN ? 'C:\\' : '/') + parts.join(sep);
}

export const OWNER = 'owner-uid-0001';
export const SELF = 'listener-agent-01';
export const ISSUER = 'issuer-agent-001';
export const OTHER = 'issuer-agent-002';

export const T0 = Date.parse('2026-12-07T12:00:00.000Z');

export function baseConfig(over: Partial<ListenConfig> = {}): ListenConfig {
  return {
    enabled: true,
    machine: 'win-box',
    inbox: 'Jobs',
    results: 'Job results',
    allow_other_channels: false,
    allow_single_channel: false,
    poll_seconds: 15,
    max_concurrent: 2,
    max_job_age_minutes: 60,
    job_timeout_minutes: 30,
    max_result_chars: 4000,
    max_jobs_per_hour: 30,
    owner_devices: { allowed: false, projects: [], providers: [], ops: [], allow_write: false },
    any_agent: { allowed: false, projects: [], providers: [], ops: [], allow_write: false },
    issuers: [
      { agent_uid: ISSUER, label: 'mac', projects: ['demo', 'rw'], providers: ['claude', 'codex'], ops: ['new', 'resume'], allow_write: false },
      { agent_uid: OTHER, label: 'other', projects: ['demo'], providers: ['claude', 'codex'], ops: ['new', 'resume'], allow_write: false },
    ],
    projects: {
      demo: { path: abs('work', 'demo'), realPath: abs('work', 'demo'), claude: { permission_mode: 'plan' }, codex: { sandbox: 'read-only' } },
      rw: { path: abs('work', 'rw'), realPath: abs('work', 'rw'), claude: { permission_mode: 'acceptEdits' }, codex: { sandbox: 'workspace-write' } },
    },
    providers: {
      claude: { command: abs('bin', 'claude.exe'), runner: 'native', env: [] },
      codex: { command: abs('bin', 'codex.js'), runner: 'node', env: [] },
    },
    ...over,
  };
}

let seq = 0;
export function job(over: Partial<Job> = {}): Job {
  seq += 1;
  return {
    zas_job: 1,
    op: 'new',
    job: `job-${String(seq).padStart(4, '0')}`,
    workflow: 'wf',
    machine: 'win-box',
    provider: 'claude',
    project: 'demo',
    conversation: `conv-${seq}`,
    prompt: 'Say hello',
    expires_at: new Date(T0 + 3_600_000).toISOString(),
    ...over,
  };
}

export interface FakeRow extends PagedRow {
  manifest?: Opened;
}

export function row(manifest: Opened | undefined, over: Partial<FakeRow> = {}, at = T0): FakeRow {
  seq += 1;
  const iso = new Date(at).toISOString();
  const raw = iso.replace('Z', '123Z');
  return {
    id: `row-${String(seq).padStart(5, '0')}`,
    name: `accounts/${OWNER}/channels/inbox/links/row-${seq}`,
    sender: OWNER,
    agent: ISSUER,
    createTime: raw,
    updateTime: raw,
    createdAt: at,
    createdAtRaw: iso,
    expiresAt: at + 86_400_000,
    manifestEnc: 'sealed',
    bar: false,
    foreign: [],
    manifest,
    ...over,
  };
}

export function sealed(j: Job | string, at = T0, over: Partial<Opened> = {}): Opened {
  return {
    kind: 'text',
    title: 'zas-job',
    text: typeof j === 'string' ? j : JSON.stringify(j),
    created_at: new Date(at).toISOString(),
    ...over,
  };
}

export class FakeZas implements ListenZas {
  readonly selfUid = SELF;
  readonly ownerUid = OWNER;
  rows: FakeRow[] = [];
  posted: Array<{ text: string; id: string; title: string }> = [];
  grants = new Map<string, GrantRow | null>([[ISSUER, { status: 'active', send: true }], [OTHER, { status: 'active', send: true }]]);
  channelProblems: string[] = [];
  failPost = false;
  pages = 0;

  async checkChannels(): Promise<string[]> { return this.channelProblems; }

  async fetchPage(fromMs: number, after?: PageAfter): Promise<PagedRow[]> {
    this.pages += 1;
    const sorted = this.rows
      .filter((r) => (r.createdAt ?? 0) >= fromMs)
      .sort((a, b) => (a.createdAt! - b.createdAt!) || a.name.localeCompare(b.name));
    const start = after ? sorted.findIndex((r) => r.name === after.name) + 1 : 0;
    return sorted.slice(start, start + 50);
  }

  open(r: InboxRow): Opened | null { return (r as FakeRow).manifest ?? null; }

  async grant(uid: string): Promise<GrantRow | null> { return this.grants.get(uid) ?? null; }

  async post(text: string, title = 'zas-job-result'): Promise<string> {
    if (this.failPost) throw new Error('offline');
    // Like the real note sender: the same text answers with the same item.
    const existing = this.posted.find((p) => p.text === text);
    if (existing) return existing.id;
    const id = `res-${this.posted.length + 1}`;
    this.posted.push({ text, id, title });
    return id;
  }

  async roster(): Promise<RosterEntry[]> { return []; }

  /** The JSON answers. An answer in words (to a plain job) and the
   *  listener's own note are in `posted` only. */
  results(): Array<Record<string, unknown>> {
    return this.posted.filter((p) => p.title === 'zas-job-result' && p.text.startsWith('{'))
      .map((p) => JSON.parse(p.text) as Record<string, unknown>);
  }

  /** The answers in words, oldest first. */
  words(): string[] {
    return this.posted.filter((p) => p.title === 'zas-job-result' && !p.text.startsWith('{')).map((p) => p.text);
  }

  cards(): string[] {
    return this.posted.filter((p) => p.title === 'zas-listener').map((p) => p.text);
  }
}

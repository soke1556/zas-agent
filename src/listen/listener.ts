// The loop: read new inbox rows, decide, run, answer. Every effect outside the
// process (a launch, a note) is preceded by a saved state that says it may
// have happened, so a crash at any point leads to "not run again", never to
// "run twice".
import { isAbsolute, relative } from 'node:path';
import { isWriteMode, type ListenConfig } from './config.js';
import type { Guard, GuardReport, Snapshot } from './guard.js';
import { PAGE_SIZE, type ListenZas, type PagedRow } from './inbox.js';
import { clip, jobEcho, LISTENER_TITLE, PROVIDERS, resultText, type Job, type ResultBody, type ResultStatus } from './job.js';
import {
  buildLaunch, LaunchError, parseClaudeOutput, parseCodexOutput, codexThreadId,
  type LaunchSpec, type RunOptions, type RunOutcome,
} from './runner.js';
import { prune, type BlockedProject, type JobRecord, type ListenState } from './state.js';
import { addressedHere, splitAddress } from './plain.js';
import { cardText, readable, type Card, type Lang } from './words.js';
import {
  assessJob, assessRow, countRate, grantLive, HOUR_MS, looksLikeJob, OWNER_ISSUER, unmodified, type Issuer,
} from './trust.js';

export const OVERLAP_MS = 2 * 60 * 1000;
export const MAX_PAGES = 10;
export const CHANNEL_CHECK_MS = 10 * 60 * 1000;
/** The pause before the second restore of a write job's guarded files. */
export const GUARD_RECHECK_MS = 5_000;

const wait = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
export const GAP_NOTE_MS = 24 * 60 * 60 * 1000;
export const MAX_WAITING_PER_CONVERSATION = 3;
/** A listener's own note is sent again after this long: notes leave a
 *  channel after some days, and the note is how people and agents find out
 *  how to send a job. */
export const CARD_EVERY_MS = 4 * 24 * 60 * 60 * 1000;

export type LogFields = Record<string, string | number | boolean | undefined>;

export interface ListenerDeps {
  config: ListenConfig;
  configHash: string;
  /** The hash of the config file now, or null when it cannot be read. */
  currentConfigHash(): string | null;
  zas: ListenZas;
  state: ListenState;
  save(state: ListenState): void;
  now(): number;
  log(event: string, fields?: LogFields): void;
  realpath(path: string): string | null;
  run(spec: LaunchSpec, prompt: string, options: RunOptions): Promise<RunOutcome>;
  /** Snapshot and restore of the guarded files around a write job. */
  guard: Guard;
  /** A pause (tests make it instant). */
  delay?(ms: number): Promise<void>;
  claudeFiles: { mcp: string; settings: string };
  nodePath: string;
  env: NodeJS.ProcessEnv;
  uuid(): string;
  webhook?(payload: Record<string, unknown>): Promise<string>;
  /** The language of answers to plain jobs. English when absent. */
  lang?: Lang;
  /** With this, the listener posts a note about itself: how to send it a job. */
  card?: { version: string };
}

type AbortReason = 'stop' | 'grant';

/** Whether two folders are the same, or one holds the other. */
export function overlaps(a: string, b: string): boolean {
  const inside = (outer: string, inner: string): boolean => {
    const r = relative(outer, inner);
    return r === '' || (!r.startsWith('..') && !isAbsolute(r));
  };
  return inside(a, b) || inside(b, a);
}

interface Running {
  abort: AbortController;
  reason?: AbortReason;
  issuer: string;
  conversation: string;
  project: string;
  /** The project's real folder. */
  path: string;
  writes: boolean;
  done: Promise<void>;
}

export class Listener {
  private readonly running = new Map<string, Running>();
  private lastChannelCheck = 0;
  private channelProblems: string[] = [];

  constructor(private readonly deps: ListenerDeps) {}

  get state(): ListenState { return this.deps.state; }

  private save(): void { this.deps.save(this.deps.state); }

  private iso(ms = this.deps.now()): string { return new Date(ms).toISOString(); }

  private body(status: ResultStatus, extra: Partial<ResultBody>): ResultBody {
    return {
      zas_job_result: 1,
      status,
      at: this.iso(),
      listener: this.deps.zas.selfUid,
      machine: this.deps.config.machine,
      ...extra,
    };
  }

  private get lang(): Lang { return this.deps.lang ?? 'en'; }

  /** `plain` is set for a job sent in plain words: its answer is words too,
   *  and it names the projects the sender may use. */
  private queueNote(key: string, body: ResultBody, webhook = false, plain?: { projects: string[] }): void {
    const text = plain ? readable(body, { lang: this.lang, projects: plain.projects }) : resultText(body);
    this.state.outbox.push({
      key,
      text,
      status: body.status,
      tries: 0,
      ...(webhook && body.job ? {
        webhook: {
          job: body.job, workflow: body.workflow, conversation: body.conversation,
          machine: body.machine, provider: body.provider, status: body.status, at: body.at,
        },
      } : {}),
    });
  }

  private finish(id: string, record: JobRecord, status: 'done' | 'failed' | 'refused' | 'interrupted', extra: Partial<ResultBody>, job?: Partial<ResultBody>): void {
    record.phase = status;
    record.at = this.deps.now();
    delete record.prompt;
    delete record.guarded;
    this.queueNote(
      `${status}:${id}`, this.body(status, { ...(job ?? this.echo(id, record)), ...extra }), true,
      record.plain ? { projects: this.projectsOf(record.issuer) } : undefined,
    );
  }

  /** The projects an issuer may use, for answers that list them. */
  private projectsOf(issuer: string): string[] {
    const { config } = this.deps;
    const scope = issuer === OWNER_ISSUER
      ? config.owner_devices
      : config.issuers.find((i) => i.agent_uid === issuer) ?? config.any_agent;
    return scope.projects.filter((name) => config.projects[name]);
  }

  private card(now: number): Card {
    const { config } = this.deps;
    return {
      zas_listener: 1,
      machine: config.machine,
      listener: this.deps.zas.selfUid,
      version: this.deps.card?.version ?? '',
      at: this.iso(now),
      inbox: config.inbox,
      results: config.results,
      projects: Object.fromEntries(Object.entries(config.projects).map(([name, p]) => [name, {
        providers: PROVIDERS.filter((provider) => config.providers[provider] && (provider === 'claude' ? p.claude : p.codex)),
        writes: isWriteMode(p, 'claude') || isWriteMode(p, 'codex'),
      }])),
      accepts: {
        owner_devices: config.owner_devices.allowed,
        any_agent: config.any_agent.allowed,
        issuers: config.issuers.length,
      },
    };
  }

  private queueCard(key: string, now: number): void {
    this.state.outbox.push({
      key, text: cardText(this.card(now), this.lang), status: 'info', title: LISTENER_TITLE, tries: 0,
    });
  }

  /** Posts the listener's own note when it is new, when the config or the
   *  version changed, and again before the last one leaves the channel. */
  private announce(now: number): void {
    if (!this.deps.card) return;
    const mark = `${this.deps.configHash}:${this.deps.card.version}:${this.lang}`;
    const last = this.state.card;
    if (last && last.mark === mark && now - last.at < CARD_EVERY_MS) return;
    this.state.card = { mark, at: now };
    this.queueCard(`card:${now}`, now);
    this.deps.log('card_queued');
  }

  /** A waiting job that is refused before it runs. A conversation it would
   *  have opened goes with it, so "continue" cannot pick one with no session. */
  private refuseWaiting(id: string, record: JobRecord, reason: string): void {
    if (record.op === 'new') delete this.state.conversations[record.conversation];
    this.finish(id, record, 'refused', { reason });
  }

  /** A job that never ran: a conversation it would have opened goes with it. */
  private failLaunch(id: string, record: JobRecord, reason: 'launch_failed' | 'guard_failed'): void {
    if (record.op === 'new') delete this.state.conversations[record.conversation];
    this.finish(id, record, 'failed', { reason });
  }

  /** No job uses this folder until a person runs `listen unblock`. */
  private block(path: string, id: string, record: JobRecord, why: BlockedProject['why']): void {
    this.state.blocked[path] = { at: this.deps.now(), job: id, project: record.project, why };
    this.deps.log('project_blocked', { job: id, project: record.project, why });
  }

  /** A block holds the folder, not the name: another project name for the
   *  same folder, a folder inside it or one around it is blocked too. A key
   *  that is not an absolute path is not a folder this version wrote: it
   *  blocks every project rather than none. */
  private isBlocked(realPath: string): boolean {
    return Object.keys(this.state.blocked).some((path) => !isAbsolute(path) || overlaps(path, realPath));
  }

  private conversationRunning(name: string): boolean {
    return [...this.running.values()].some((r) => r.conversation === name);
  }

  /** On start: a job that may have run is reported and never run again. */
  recover(): void {
    for (const [id, record] of Object.entries(this.state.jobs)) {
      if (record.phase !== 'launching' && record.phase !== 'running') continue;
      const conversation = this.state.conversations[record.conversation];
      if (conversation && record.provider === 'codex' && !conversation.session) conversation.lost = true;
      this.deps.log('recovered_interrupted', { job: id, phase: record.phase });
      // A write job that was never followed by a restore: its guarded files
      // were not checked, and the snapshot is gone.
      if (record.guarded !== undefined) this.block(record.guarded, id, record, 'interrupted');
      this.finish(id, record, 'interrupted', {});
    }
    this.save();
  }

  async tick(): Promise<void> {
    const now = this.deps.now();
    this.noteGap(now);
    if (now - this.lastChannelCheck >= CHANNEL_CHECK_MS) {
      this.channelProblems = await this.deps.zas.checkChannels();
      this.lastChannelCheck = now;
      for (const problem of this.channelProblems) this.deps.log('channel_problem', { problem });
    }
    this.announce(now);
    await this.poll();
    this.state.last_poll = this.deps.now();
    await this.watchGrants();
    await this.dispatch();
    await this.flush();
    prune(this.state, this.deps.now());
    this.save();
  }

  private noteGap(now: number): void {
    const last = this.state.last_poll;
    if (!last) return;
    const limit = 2 * this.deps.config.poll_seconds * 1000 + 60_000;
    if (now - last <= limit) return;
    this.state.last_gap = { from: last, to: now };
    this.deps.log('delivery_gap', { from: this.iso(last), to: this.iso(now) });
    if (now - last > GAP_NOTE_MS) {
      this.queueNote(`gap:${last}`, this.body('gap', { gap_from: this.iso(last), gap_to: this.iso(now) }));
    }
  }

  private async poll(): Promise<void> {
    const from = Math.max(this.state.cursor - OVERLAP_MS, this.state.floor);
    let after: PagedRow | undefined;
    let pages = 0;
    for (; pages < MAX_PAGES; pages += 1) {
      const rows = await this.deps.zas.fetchPage(from, after);
      for (const row of rows) {
        if (this.state.rows[row.id] === undefined) await this.processRow(row);
        if (row.createdAt !== null && row.createdAt > this.state.cursor) this.state.cursor = row.createdAt;
      }
      if (rows.length === 0) break;
      after = rows[rows.length - 1];
      if (rows.length < PAGE_SIZE) break;
    }
    if (pages >= MAX_PAGES) this.deps.log('backlog');
  }

  private ignore(row: PagedRow, reason: string): void {
    this.state.ignored[reason] = (this.state.ignored[reason] ?? 0) + 1;
    this.deps.log('ignored', { row: row.id, reason });
  }

  private refuseRow(row: PagedRow, reason: string, more: { hint?: string; plain?: { projects: string[] } } = {}): void {
    this.deps.log('refused', { row: row.id, reason });
    this.queueNote(
      `refused:row:${row.id}`,
      this.body('refused', { row: row.id, reason, ...(more.hint ? { hint: more.hint } : {}) }),
      false, more.plain,
    );
  }

  private refuseJob(row: PagedRow, issuer: Issuer, job: Job, reason: string, plain = false): void {
    this.deps.log('refused', { row: row.id, job: job.job, reason });
    const record: JobRecord = {
      phase: 'refused', row: row.id, op: job.op, issuer: issuer.id, conversation: job.conversation,
      workflow: job.workflow, provider: job.provider, project: job.project, at: this.deps.now(),
      ...(plain ? { plain: true } : {}),
    };
    this.state.jobs[job.job] = record;
    this.finish(job.job, record, 'refused', { reason }, jobEcho(job));
  }

  private async issuerGrantLive(issuer: string): Promise<boolean> {
    if (issuer === OWNER_ISSUER) return true;
    try {
      return grantLive(await this.deps.zas.grant(issuer));
    } catch (err) {
      this.deps.log('grant_read_failed', { issuer, error: (err as Error).message.slice(0, 120) });
      return false;
    }
  }

  /** A person who writes "@job ..." while their devices may not send jobs is
   *  told why, once an hour at most: silence would look like a broken
   *  listener. A JSON note and any other note stay unanswered, as before. */
  private tellOwnerOff(row: PagedRow, now: number): void {
    const manifest = this.deps.zas.open(row);
    const title = manifest?.title;
    if (!manifest || manifest.kind !== 'text' || typeof manifest.text !== 'string' || !unmodified(row)) return;
    if (typeof title === 'string' && title.trim() !== '') return;
    const { target } = splitAddress(manifest.text);
    if (target === null || !addressedHere(target, this.deps.config.machine)) return;
    const hour = now - (now % HOUR_MS);
    if (this.state.owner_off === hour) return;
    this.state.owner_off = hour;
    const key = `owner_off:${hour}`;
    this.queueNote(key, this.body('refused', { row: row.id, reason: 'owner_device_off' }), false, { projects: [] });
  }

  private async processRow(row: PagedRow): Promise<void> {
    const now = this.deps.now();
    this.state.rows[row.id] = now;
    const verdict = assessRow(row, this.deps.config, this.deps.zas.ownerUid, this.deps.zas.selfUid);
    if (verdict.kind === 'ignore') {
      this.ignore(row, verdict.reason);
      if (verdict.reason === 'owner_device_off') this.tellOwnerOff(row, now);
      return;
    }
    const issuer = verdict.issuer;
    // An ordinary note from a trusted writer is not a job. It earns no reply
    // and does not count toward the hourly limit, so a channel that people
    // also use for other things stays quiet. A row that does not open is
    // still answered below, after the limit.
    const manifest = this.deps.zas.open(row);
    if (manifest && !looksLikeJob(manifest, this.deps.config.machine)) { this.ignore(row, 'not_a_job'); return; }
    // A note in plain words gets its refusals in words too.
    const inWords = manifest && typeof manifest.text === 'string' && !manifest.text.trim().startsWith('{')
      ? { projects: issuer.scope.projects.filter((n) => this.deps.config.projects[n]) }
      : undefined;
    const rate = countRate(this.state, issuer.id, this.deps.config.max_jobs_per_hour, now);
    if (!rate.allowed) {
      this.deps.log('rate_limited', { row: row.id, issuer: issuer.id });
      if (rate.notify) {
        const hour = now - (now % HOUR_MS);
        this.queueNote(`rate:${issuer.id}:${hour}`, this.body('refused', { row: row.id, reason: 'rate_limited' }), false, inWords);
      }
      return;
    }
    if (!unmodified(row)) { this.refuseRow(row, 'edited', { plain: inWords }); return; }
    if (!manifest) { this.refuseRow(row, 'bad_job'); return; }
    const outcome = assessJob(manifest, issuer, this.deps.config, this.state, now, row.id);
    if (outcome.kind === 'silent') {
      this.deps.log('skipped', { row: row.id, reason: outcome.reason, job: outcome.job?.job });
      return;
    }
    if (outcome.kind === 'help') {
      this.deps.log('help', { row: row.id });
      this.queueCard(`help:row:${row.id}`, now);
      return;
    }
    if (outcome.kind === 'refuse') {
      if (outcome.job) this.refuseJob(row, issuer, outcome.job, outcome.reason, outcome.plain);
      else {
        this.refuseRow(row, outcome.reason, {
          hint: outcome.hint,
          ...(outcome.plain ? { plain: { projects: issuer.scope.projects.filter((n) => this.deps.config.projects[n]) } } : {}),
        });
      }
      return;
    }
    const job = outcome.job;
    const plain = outcome.plain === true;
    if (!(await this.issuerGrantLive(issuer.id))) { this.refuseJob(row, issuer, job, 'grant_inactive', plain); return; }
    const waiting = Object.values(this.state.jobs)
      .filter((j) => j.conversation === job.conversation && j.phase === 'received').length;
    if (waiting >= MAX_WAITING_PER_CONVERSATION) { this.refuseJob(row, issuer, job, 'busy', plain); return; }

    if (job.op === 'new') {
      this.state.conversations[job.conversation] = {
        provider: job.provider,
        project: job.project,
        issuer: issuer.id,
        ...(job.provider === 'claude' ? { session: this.deps.uuid() } : {}),
        created: now,
        last: now,
      };
    }
    this.state.jobs[job.job] = {
      phase: 'received', row: row.id, op: job.op, issuer: issuer.id, conversation: job.conversation,
      workflow: job.workflow, provider: job.provider, project: job.project, at: now,
      prompt: job.prompt, deadline: outcome.deadline, config: this.deps.configHash,
      ...(plain ? { plain: true } : {}),
    };
    const busy = this.running.size >= this.deps.config.max_concurrent
      || this.conversationRunning(job.conversation)
      || waiting > 0;
    this.deps.log('received', { row: row.id, job: job.job, issuer: issuer.id, queued: busy });
    this.queueNote(
      `received:${job.job}`, this.body('received', { ...jobEcho(job), ...(busy ? { queued: true } : {}) }), false,
      plain ? { projects: [] } : undefined,
    );
    this.save();
  }

  private async watchGrants(): Promise<void> {
    const checked = new Map<string, boolean>();
    for (const [id, run] of this.running) {
      if (run.issuer === OWNER_ISSUER || run.reason) continue;
      if (!checked.has(run.issuer)) checked.set(run.issuer, await this.issuerGrantLive(run.issuer));
      if (!checked.get(run.issuer)) {
        this.deps.log('grant_lost_during_run', { job: id });
        run.reason = 'grant';
        run.abort.abort();
      }
    }
  }

  private async dispatch(): Promise<void> {
    const waiting = Object.entries(this.state.jobs)
      .filter(([, j]) => j.phase === 'received')
      .sort((a, b) => a[1].at - b[1].at);
    for (const [id, record] of waiting) {
      if (this.running.size >= this.deps.config.max_concurrent) break;
      if (this.conversationRunning(record.conversation)) continue;
      // A write job runs alone in its folder. Two snapshots that overlap
      // would let one job's restore put back what the other changed. The
      // folder counts, not the name: two project names can share a folder,
      // and one project can lie inside another.
      const writes = this.writes(record);
      const folder = this.deps.config.projects[record.project]?.realPath;
      if ([...this.running.values()].some((r) => (r.writes || writes)
        && (r.project === record.project || (folder !== undefined && overlaps(r.path, folder))))) continue;
      const now = this.deps.now();
      if (record.deadline === undefined || now >= record.deadline || record.prompt === undefined) {
        this.refuseWaiting(id, record, 'expired');
        continue;
      }
      if (this.channelProblems.length > 0) break;
      // The scope was checked when the job was accepted. A job that waited
      // through a stop, an edit of the config and a new start would run
      // under rules nobody checked it against, so it is refused.
      if (this.deps.currentConfigHash() !== this.deps.configHash || record.config !== this.deps.configHash) {
        this.refuseWaiting(id, record, 'config_changed');
        continue;
      }
      if (!(await this.issuerGrantLive(record.issuer))) {
        this.refuseWaiting(id, record, 'grant_inactive');
        continue;
      }
      const project = this.deps.config.projects[record.project];
      if (!project || this.deps.realpath(project.path) !== project.realPath) {
        this.refuseWaiting(id, record, 'project_moved');
        continue;
      }
      if (this.isBlocked(project.realPath)) {
        this.refuseWaiting(id, record, 'project_blocked');
        continue;
      }
      this.launch(id, record);
    }
    this.save();
  }

  /** Whether the job's mode lets the CLI change files. Unknown counts as yes. */
  private writes(record: JobRecord): boolean {
    const project = this.deps.config.projects[record.project];
    return record.provider === 'claude'
      ? project?.claude?.permission_mode !== 'plan' && project?.claude?.permission_mode !== 'default'
      : project?.codex?.sandbox !== 'read-only';
  }

  private launch(id: string, record: JobRecord): void {
    const { config } = this.deps;
    const conversation = this.state.conversations[record.conversation];
    const project = config.projects[record.project];
    const providerConfig = config.providers[record.provider];
    const prompt = record.prompt!;
    if (!conversation || !project || !providerConfig) {
      this.finish(id, record, 'refused', { reason: 'unknown_conversation' });
      return;
    }
    let spec: LaunchSpec;
    try {
      spec = buildLaunch({
        provider: record.provider,
        op: record.op,
        providerConfig,
        project,
        cwd: project.realPath,
        session: conversation.session,
        claudeFiles: this.deps.claudeFiles,
        jobId: id,
        sourceEnv: this.deps.env,
        secretEnv: config.webhook?.secret_env,
        nodePath: this.deps.nodePath,
      });
    } catch (err) {
      if (!(err instanceof LaunchError)) throw err;
      this.deps.log('launch_refused', { job: id, error: err.message });
      this.failLaunch(id, record, 'launch_failed');
      return;
    }
    // A job that may change files runs between a snapshot of the guarded
    // files and a restore of them.
    const writes = this.writes(record);
    let before: Snapshot | null = null;
    if (writes) {
      try {
        before = this.deps.guard.snapshot(project.realPath);
      } catch (err) {
        this.deps.log('guard_refused', { job: id, error: (err as Error).message.slice(0, 160) });
        this.failLaunch(id, record, 'guard_failed');
        return;
      }
    }
    record.phase = 'launching';
    // Saved with the phase: if the listener dies before the restore, the next
    // start blocks this folder (see `recover`).
    if (writes) record.guarded = project.realPath;
    delete record.prompt;
    conversation.last = this.deps.now();
    // The one save that keeps a job from running twice: it must be on disk
    // before the process exists.
    this.save();

    const abort = new AbortController();
    let threadSeen = record.provider === 'claude' || record.op === 'resume';
    const entry: Running = {
      abort, issuer: record.issuer, conversation: record.conversation, project: record.project,
      path: project.realPath, writes,
      done: Promise.resolve(),
    };
    this.running.set(id, entry);
    this.deps.log('launching', { job: id });
    entry.done = this.deps.run(spec, prompt, {
      timeoutMs: config.job_timeout_minutes * 60_000,
      signal: abort.signal,
      onStart: () => {
        record.phase = 'running';
        // A plain job gets two notes, not three: "got it" and the answer.
        if (!record.plain) this.queueNote(`running:${id}`, this.body('running', this.echo(id, record)));
        this.save();
      },
      onLine: record.provider === 'codex' && record.op === 'new' ? (line) => {
        if (threadSeen) return;
        threadSeen = true;
        const thread = codexThreadId(line);
        if (thread) {
          conversation.session = thread;
          this.save();
        }
      } : undefined,
    }).then(async (outcome) => {
      let guard: GuardReport | null = null;
      if (before) {
        const snap = before;
        const once = (): GuardReport => {
          try { return this.deps.guard.restore(project.realPath, snap); } catch { return { changed: [], failed: ['(restore)'] }; }
        };
        const first = once();
        // A process the job left behind can change files after the CLI ended
        // (on Windows nothing ties a detached grandchild to the job). Look
        // again after a pause; the project stays held until then.
        await (this.deps.delay ?? wait)(GUARD_RECHECK_MS);
        const late = once();
        if (late.changed.length > 0 || late.failed.length > 0) this.deps.log('guard_late_change', { job: id, changed: late.changed.length });
        guard = {
          changed: [...new Set([...first.changed, ...late.changed])].sort(),
          failed: [...new Set([...first.failed, ...late.failed])].sort(),
        };
        if (guard.changed.length > 0 || guard.failed.length > 0) {
          this.deps.log('guard_restored', { job: id, changed: guard.changed.length, failed: guard.failed.length });
        }
        // What the guard could not scan or put back, or what changed after the
        // job ended, can still run code: no job uses the project until a
        // person has looked at it and runs `listen unblock`.
        const why = guard.failed.length > 0 ? 'not_restored' : late.changed.length > 0 ? 'late_change' : null;
        if (why) this.block(project.realPath, id, record, why);
      }
      this.ended(id, record, outcome, entry.reason, guard);
    });
  }

  private echo(id: string, record: JobRecord): Partial<ResultBody> {
    return {
      job: id, workflow: record.workflow, provider: record.provider, project: record.project,
      conversation: record.conversation,
    };
  }

  private ended(
    id: string, record: JobRecord, outcome: RunOutcome, reason: AbortReason | undefined, guard: GuardReport | null,
  ): void {
    this.running.delete(id);
    const conversation = this.state.conversations[record.conversation];
    if (conversation) conversation.last = this.deps.now();
    if (record.provider === 'codex' && record.op === 'new' && conversation && !conversation.session) {
      conversation.lost = true;
    }
    const exit = outcome.code ?? undefined;
    this.deps.log('ended', { job: id, code: outcome.code ?? -1, timed_out: outcome.timedOut, reason });
    const touched = guard && (guard.changed.length > 0 || guard.failed.length > 0);
    if (touched) {
      // The job's answer may rest on files it was not allowed to change.
      this.finish(id, record, 'failed', {
        reason: 'guarded_files_changed',
        guarded: guard.changed.slice(0, 20),
        ...(guard.failed.length > 0 ? { not_restored: guard.failed.slice(0, 20) } : {}),
      });
    } else if (reason === 'stop') this.finish(id, record, 'interrupted', {});
    else if (reason === 'grant') this.finish(id, record, 'failed', { reason: 'grant_inactive' });
    else if (outcome.spawnError) this.failLaunch(id, record, 'launch_failed');
    else if (outcome.timedOut) this.finish(id, record, 'failed', { reason: 'timeout' });
    else if (outcome.overflow) this.finish(id, record, 'failed', { reason: 'cli_error' });
    else {
      const parsed = record.provider === 'claude' ? parseClaudeOutput(outcome.stdout) : parseCodexOutput(outcome.stdout);
      if (parsed && parsed.ok && outcome.code === 0) {
        const cut = clip(parsed.text, this.deps.config.max_result_chars);
        this.finish(id, record, 'done', { result: cut.text, ...(cut.truncated ? { truncated: true } : {}) });
      } else if (parsed && parsed.denied.length > 0) {
        this.finish(id, record, 'failed', { reason: 'permission_denied', denied: parsed.denied, ...(exit !== undefined ? { exit_code: exit } : {}) });
      } else {
        this.finish(id, record, 'failed', {
          reason: 'cli_error',
          ...(exit !== undefined ? { exit_code: exit } : {}),
          ...(parsed?.error ? { detail: parsed.error } : {}),
        });
      }
    }
    this.save();
  }

  /** Sends what waits, in order. The first failure stops the run, so notes
   *  never arrive out of order; the next tick tries again. */
  async flush(): Promise<void> {
    while (this.state.outbox.length > 0) {
      const entry = this.state.outbox[0];
      let linkId: string;
      try {
        linkId = await this.deps.zas.post(entry.text, entry.title);
      } catch (err) {
        entry.tries += 1;
        this.deps.log('note_failed', { key: entry.key, tries: entry.tries, error: (err as Error).message.slice(0, 120) });
        this.save();
        return;
      }
      this.state.outbox.shift();
      this.save();
      this.deps.log('note_sent', { key: entry.key, status: entry.status });
      if (entry.webhook && this.deps.webhook) {
        const result = await this.deps.webhook({ ...entry.webhook, result_item_id: linkId }).catch(() => 'failed_error');
        this.deps.log('webhook', { key: entry.key, result });
      }
    }
  }

  /** Stops every run. Their jobs end as `interrupted`. */
  async stop(): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const run of this.running.values()) {
      run.reason = 'stop';
      run.abort.abort();
      waits.push(run.done);
    }
    await Promise.allSettled(waits);
    this.save();
  }
}

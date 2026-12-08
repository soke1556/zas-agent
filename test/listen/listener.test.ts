import { describe, expect, it } from 'vitest';
import type { ListenConfig } from '../../src/listen/config.js';
import { GuardError, type GuardReport } from '../../src/listen/guard.js';
import { CARD_EVERY_MS, Listener, overlaps, type ListenerDeps } from '../../src/listen/listener.js';
import type { LaunchSpec, RunOptions, RunOutcome } from '../../src/listen/runner.js';
import { emptyState, type ListenState } from '../../src/listen/state.js';
import { parseCard } from '../../src/listen/words.js';
import { baseConfig, FakeZas, ISSUER, job, OTHER, row, sealed, T0, abs, WIN } from './helpers.js';

interface Call { spec: LaunchSpec; prompt: string; options: RunOptions; finish(o: Partial<RunOutcome>): void }

class Harness {
  now = T0;
  zas = new FakeZas();
  calls: Call[] = [];
  saved: string[] = [];
  logs: Array<[string, Record<string, unknown>]> = [];
  hash = 'h1';
  realpaths = new Map<string, string>();
  uuids = 0;
  snapshots: string[] = [];
  restores: string[] = [];
  guardReport: GuardReport = { changed: [], failed: [] };
  lateReport: GuardReport = { changed: [], failed: [] };
  guardFails = false;
  listener: Listener;
  state: ListenState;
  /** Extra deps for one test: `lang`, `card`. Call `make()` again after a change. */
  extra: Partial<ListenerDeps> = {};

  constructor(public config: ListenConfig = baseConfig(), state?: ListenState) {
    this.state = state ?? emptyState(T0 - 1000);
    for (const p of Object.values(config.projects)) this.realpaths.set(p.path, p.realPath);
    this.listener = this.make();
  }

  make(): Listener {
    const deps: ListenerDeps = {
      config: this.config,
      configHash: 'h1',
      currentConfigHash: () => this.hash,
      zas: this.zas,
      state: this.state,
      save: (s) => { this.saved.push(JSON.stringify(s)); },
      now: () => this.now,
      log: (event, fields = {}) => { this.logs.push([event, fields]); },
      realpath: (p) => this.realpaths.get(p) ?? null,
      run: (spec, prompt, options) => new Promise<RunOutcome>((resolve) => {
        const call: Call = {
          spec, prompt, options,
          finish: (o) => resolve({ code: 0, timedOut: false, killed: false, overflow: false, stdout: '', stderrTail: '', ...o }),
        };
        this.calls.push(call);
        options.onStart?.(1234);
        options.signal?.addEventListener('abort', () => call.finish({ code: null, killed: true }));
      }),
      guard: {
        snapshot: (root) => {
          if (this.guardFails) throw new GuardError('guarded path is not a plain file: .vscode');
          this.snapshots.push(root);
          return new Map();
        },
        restore: (root) => {
          this.restores.push(root);
          // The second look finds what a late process changed.
          return this.restores.length % 2 === 0 ? this.lateReport : this.guardReport;
        },
      },
      delay: async () => {},
      claudeFiles: { mcp: abs('p', 'mcp.json'), settings: abs('p', 'settings.json') },
      nodePath: abs('node', 'node.exe'),
      env: { PATH: abs('bin'), HOOK_SECRET: 's3cret', ZAS_TOKEN: 'x' },
      uuid: () => `00000000-0000-4000-8000-${String(++this.uuids).padStart(12, '0')}`,
      ...this.extra,
    };
    return new Listener(deps);
  }

  /** A crash: a new listener over the last saved state. */
  restart(): void {
    this.state = JSON.parse(this.saved[this.saved.length - 1]) as ListenState;
    this.listener = this.make();
    this.listener.recover();
  }

  send(j: ReturnType<typeof job>, over = {}, at = this.now): ReturnType<typeof row> {
    const r = row(sealed(j, at), over, at);
    this.zas.rows.push(r);
    return r;
  }

  statuses(jobId?: string): string[] {
    return this.zas.results().filter((r) => !jobId || r.job === jobId).map((r) => String(r.status));
  }

  async settle(): Promise<void> { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); }
}

const claudeDone = (text: string) => ({ code: 0, stdout: JSON.stringify({ type: 'result', is_error: false, result: text }) });
const codexDone = (thread: string, text: string) => ({
  code: 0,
  stdout: [
    JSON.stringify({ type: 'thread.started', thread_id: thread }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }),
    JSON.stringify({ type: 'turn.completed' }),
  ].join('\n'),
});

describe('listener', () => {
  it('runs a new Claude job and answers received, running, done', async () => {
    const h = new Harness();
    const j = job({ prompt: 'a "quoted" & | % ^ < > prompt\nwith lines' });
    h.send(j);
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    const { spec, prompt } = h.calls[0];
    expect(prompt).toBe(j.prompt);
    expect(spec.args.join(' ')).not.toContain('quoted');
    expect(spec.args).toEqual(expect.arrayContaining(['--setting-sources', '', '--strict-mcp-config', '--permission-mode', 'plan', '--session-id']));
    expect(spec.env.HOOK_SECRET).toBeUndefined();
    expect(spec.env.ZAS_TOKEN).toBeUndefined();
    expect(spec.env.ZAS_LISTEN_JOB).toBe(j.job);
    h.calls[0].finish(claudeDone('hello'));
    await h.settle();
    await h.listener.flush();
    expect(h.statuses(j.job)).toEqual(['received', 'running', 'done']);
    expect(h.zas.results().at(-1)).toMatchObject({ result: 'hello', job: j.job });
    expect(JSON.stringify(h.zas.results())).not.toContain('Say hello');
  });

  it('resumes the same Claude session for the same conversation', async () => {
    const h = new Harness();
    const first = job({ conversation: 'chat-1' });
    h.send(first);
    await h.listener.tick();
    const session = h.calls[0].spec.args.at(-1);
    h.calls[0].finish(claudeDone('my favourite colour is noted'));
    await h.settle();
    h.now += 60_000;
    h.send(job({ op: 'resume', conversation: 'chat-1', prompt: 'what colour?' }));
    await h.listener.tick();
    expect(h.calls[1].spec.args.slice(-2)).toEqual(['--resume', session]);
  });

  it('keeps the Codex thread id from the first line and resumes it', async () => {
    const h = new Harness();
    const thread = '019a0000-0000-7000-8000-000000000001';
    h.send(job({ provider: 'codex', conversation: 'cx' }));
    await h.listener.tick();
    expect(h.calls[0].spec.file).toBe(abs('node', 'node.exe'));
    expect(h.calls[0].spec.args).toEqual([abs('bin', 'codex.js'), 'exec', '-s', 'read-only', '--json', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-']);
    h.calls[0].options.onLine?.(JSON.stringify({ type: 'thread.started', thread_id: thread }));
    h.calls[0].finish(codexDone(thread, 'ok'));
    await h.settle();
    h.send(job({ provider: 'codex', op: 'resume', conversation: 'cx' }));
    await h.listener.tick();
    // The sandbox flag belongs to `exec` and must come before `resume`.
    expect(h.calls[1].spec.args.slice(1, 6)).toEqual(['exec', '-s', 'read-only', 'resume', thread]);
  });

  it('puts back guarded files a write job changed and fails the job', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    h.guardReport = { changed: ['.git/hooks/pre-commit'], failed: [] };
    const j = job({ project: 'rw', provider: 'codex' });
    h.send(j);
    await h.listener.tick();
    expect(h.snapshots).toEqual([abs('work', 'rw')]);
    h.calls[0].finish(codexDone('019a0000-0000-7000-8000-000000000009', 'did it'));
    await h.settle();
    await h.listener.flush();
    expect(h.restores).toEqual([abs('work', 'rw'), abs('work', 'rw')]);
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'failed', reason: 'guarded_files_changed', guarded: ['.git/hooks/pre-commit'] });
    expect(JSON.stringify(h.zas.results())).not.toContain('did it');
  });

  it('runs a write job with no guarded change as done', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    const j = job({ project: 'rw' });
    h.send(j);
    await h.listener.tick();
    h.calls[0].finish(claudeDone('edited'));
    await h.settle();
    await h.listener.flush();
    expect(h.restores).toEqual([abs('work', 'rw'), abs('work', 'rw')]);
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'done', result: 'edited' });
  });

  it('fails a write job when a late process changes a guarded file', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    h.lateReport = { changed: ['AGENTS.md'], failed: [] };
    h.send(job({ project: 'rw' }));
    await h.listener.tick();
    h.calls[0].finish(claudeDone('edited'));
    await h.settle();
    await h.listener.flush();
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'failed', reason: 'guarded_files_changed', guarded: ['AGENTS.md'] });
    expect(h.logs.some(([e]) => e === 'guard_late_change')).toBe(true);
    expect(h.state.blocked[abs('work', 'rw')]).toMatchObject({ why: 'late_change', project: 'rw' });
    // No job, read-only or not, uses a blocked project.
    h.send(job({ project: 'rw', conversation: 'after', job: 'job-after' }));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(1);
    expect(h.zas.results().at(-1)).toMatchObject({ job: 'job-after', status: 'refused', reason: 'project_blocked' });
  });

  it('blocks the project when the guard could not put everything back', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    h.guardReport = { changed: ['sub/.git/config'], failed: ['(project tree)'] };
    h.send(job({ project: 'rw' }));
    await h.listener.tick();
    h.calls[0].finish(claudeDone('edited'));
    await h.settle();
    await h.listener.flush();
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'failed', not_restored: ['(project tree)'] });
    expect(h.state.blocked[abs('work', 'rw')]).toMatchObject({ why: 'not_restored' });
  });

  it('refuses another project name for a blocked folder or a folder inside it', async () => {
    const config = baseConfig();
    config.projects.alias = { ...config.projects.demo, path: abs('alias'), realPath: abs('work', 'rw', 'sub') };
    config.issuers[0].projects.push('alias');
    const h = new Harness(config);
    h.state.blocked[abs('work', 'rw')] = { at: T0, job: 'old', project: 'rw', why: 'not_restored' };
    h.send(job({ project: 'alias' }));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'refused', reason: 'project_blocked' });
  });

  it('tells whether two folders overlap', () => {
    expect(overlaps(abs('work', 'rw'), abs('work', 'rw'))).toBe(true);
    expect(overlaps(abs('work', 'rw'), abs('work', 'rw', 'sub'))).toBe(true);
    expect(overlaps(abs('work', 'rw', 'sub'), abs('work'))).toBe(true);
    expect(overlaps(abs('work', 'rw'), abs('work', 'rw2'))).toBe(false);
    expect(overlaps(abs('work', 'rw'), abs('other'))).toBe(false);
  });

  it('does not block a project whose guarded change was put back in full', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    h.guardReport = { changed: ['AGENTS.md'], failed: [] };
    h.send(job({ project: 'rw' }));
    await h.listener.tick();
    h.calls[0].finish(claudeDone('edited'));
    await h.settle();
    expect(h.state.blocked).toEqual({});
  });

  it('refuses a write job when the snapshot fails, and never launches it', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    h.guardFails = true;
    const j = job({ project: 'rw' });
    h.send(j);
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'failed', reason: 'guard_failed' });
  });

  it('runs a write job alone in its project', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    h.send(job({ project: 'rw', conversation: 'w1' }));
    h.send(job({ project: 'rw', conversation: 'w2', provider: 'codex' }));
    h.send(job({ project: 'demo', conversation: 'r1' }));
    await h.listener.tick();
    // The second write job waits; a job in another project does not.
    expect(h.calls.map((c) => c.spec.cwd)).toEqual([abs('work', 'rw'), abs('work', 'demo')]);
    h.calls[0].finish(claudeDone('one'));
    h.calls[1].finish(claudeDone('two'));
    await h.settle();
    await h.listener.tick();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2].spec.cwd).toBe(abs('work', 'rw'));
  });

  it('holds a write job while a job runs in a folder that overlaps, under another name', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    // A second name for a folder inside `rw`, read-only.
    config.projects.inner = { ...config.projects.demo, path: abs('inner'), realPath: abs('work', 'rw', 'sub') };
    // A second name for the `rw` folder itself, with write modes.
    config.projects.twin = { ...config.projects.rw, path: abs('twin') };
    config.issuers[0].projects.push('inner', 'twin');
    const h = new Harness(config);
    h.send(job({ project: 'rw', conversation: 'w1' }));
    h.send(job({ project: 'twin', conversation: 'w2' }));
    h.send(job({ project: 'inner', conversation: 'r1' }));
    await h.listener.tick();
    expect(h.calls.map((c) => c.spec.cwd)).toEqual([abs('work', 'rw')]);
    h.calls[0].finish(claudeDone('one'));
    await h.settle();
    await h.listener.tick();
    // The twin write job runs next; the read job inside its folder still waits.
    expect(h.calls.map((c) => c.spec.cwd)).toEqual([abs('work', 'rw'), abs('work', 'rw')]);
    h.calls[1].finish(claudeDone('two'));
    await h.settle();
    await h.listener.tick();
    expect(h.calls[2].spec.cwd).toBe(abs('work', 'rw', 'sub'));
  });

  it('blocks the folder of a write job that a crash cut off before the restore', async () => {
    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const h = new Harness(config);
    const j = job({ project: 'rw' });
    h.send(j);
    await h.listener.tick();
    expect(h.state.jobs[j.job].guarded).toBe(abs('work', 'rw'));
    h.restart();
    expect(h.state.jobs[j.job].phase).toBe('interrupted');
    expect(h.state.jobs[j.job].guarded).toBeUndefined();
    expect(h.state.blocked[abs('work', 'rw')]).toMatchObject({ job: j.job, project: 'rw', why: 'interrupted' });
    h.send(job({ project: 'rw' }));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(1);
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'refused', reason: 'project_blocked' });
  });

  it('does not block after a crash in a read-only job, or after a write job that ended', async () => {
    const h = new Harness();
    h.send(job());
    await h.listener.tick();
    h.restart();
    expect(h.state.blocked).toEqual({});

    const config = baseConfig();
    config.issuers[0].allow_write = true;
    const w = new Harness(config);
    const j = job({ project: 'rw' });
    w.send(j);
    await w.listener.tick();
    w.calls[0].finish(claudeDone('ok'));
    await w.settle();
    expect(w.state.jobs[j.job].guarded).toBeUndefined();
    w.restart();
    expect(w.state.blocked).toEqual({});
  });

  it('takes no snapshot for a read-only job', async () => {
    const h = new Harness();
    h.send(job());
    await h.listener.tick();
    h.calls[0].finish(claudeDone('ok'));
    await h.settle();
    expect(h.snapshots).toEqual([]);
    expect(h.restores).toEqual([]);
  });

  it('ignores a forged thread id', async () => {
    const h = new Harness();
    h.send(job({ provider: 'codex', conversation: 'cx' }));
    await h.listener.tick();
    h.calls[0].options.onLine?.(JSON.stringify({ type: 'thread.started', thread_id: '--dangerous' }));
    h.calls[0].finish({ code: 0, stdout: '' });
    await h.settle();
    expect(h.state.conversations.cx.lost).toBe(true);
    h.send(job({ provider: 'codex', op: 'resume', conversation: 'cx' }));
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.statuses().at(-1)).toBe('refused');
  });

  it('runs a job once across a restart and a redelivery of the same row', async () => {
    const h = new Harness();
    const j = job();
    h.send(j);
    await h.listener.tick();
    h.calls[0].finish(claudeDone('one'));
    await h.settle();
    await h.listener.flush();
    h.restart();
    h.now += 30_000;
    await h.listener.tick(); // the 2-minute overlap delivers the row again
    expect(h.calls).toHaveLength(1);
    expect(h.statuses(j.job).filter((s) => s === 'done')).toHaveLength(1);
  });

  it('reports a crash in launching or running as interrupted and never reruns', async () => {
    for (const phase of ['launching', 'running'] as const) {
      const h = new Harness();
      const j = job();
      h.send(j);
      await h.listener.tick();
      // The last save before or after the start: pick the one in this phase.
      const snapshot = h.saved.find((s) => (JSON.parse(s) as ListenState).jobs[j.job]?.phase === phase)!;
      h.saved.push(snapshot);
      h.restart();
      await h.listener.tick();
      expect(h.calls).toHaveLength(1);
      expect(h.state.jobs[j.job].phase).toBe('interrupted');
      expect(h.statuses(j.job)).toContain('interrupted');
    }
  });

  it('republishes a finished result after a crash without running again', async () => {
    const h = new Harness();
    const j = job();
    h.send(j);
    await h.listener.tick();
    h.zas.failPost = true;
    h.calls[0].finish(claudeDone('kept'));
    await h.settle();
    await h.listener.flush();
    h.restart();
    h.zas.failPost = false;
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.zas.results().filter((r) => r.status === 'done')).toHaveLength(1);
  });

  it('refuses at accept when the grant is revoked or missing', async () => {
    const h = new Harness();
    h.zas.grants.set(ISSUER, { status: 'revoked', send: true });
    h.send(job());
    h.zas.grants.set(OTHER, null);
    h.send(job(), { agent: OTHER });
    await h.listener.tick();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.results().map((r) => r.reason)).toEqual(['grant_inactive', 'grant_inactive']);
  });

  it('kills a running job when the grant goes away', async () => {
    const h = new Harness();
    const j = job();
    h.send(j);
    await h.listener.tick();
    h.zas.grants.set(ISSUER, { status: 'active', send: false });
    await h.listener.tick();
    await h.settle();
    await h.listener.flush();
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'failed', reason: 'grant_inactive', job: j.job });
  });

  it('refuses before launch when the config file changed or the project moved', async () => {
    const h = new Harness(baseConfig({ max_concurrent: 1 }));
    h.send(job());
    h.send(job());
    await h.listener.tick();
    h.hash = 'h2';
    h.calls[0].finish(claudeDone('x'));
    await h.settle();
    await h.listener.tick();
    expect(h.zas.results().at(-1)).toMatchObject({ reason: 'config_changed' });

    const h2 = new Harness();
    h2.realpaths.set(abs('work', 'demo'), 'D:\\elsewhere');
    h2.send(job());
    await h2.listener.tick();
    expect(h2.zas.results().at(-1)).toMatchObject({ reason: 'project_moved' });
  });

  it('keeps one run per conversation, a concurrency cap, and a busy limit', async () => {
    const h = new Harness(baseConfig({ max_concurrent: 1 }));
    const a = job({ conversation: 'c' });
    h.send(a);
    await h.listener.tick();
    for (let i = 0; i < 4; i += 1) h.send(job({ op: 'resume', conversation: 'c' }));
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    const reasons = h.zas.results().filter((r) => r.status === 'refused').map((r) => r.reason);
    expect(reasons).toEqual(['busy']);
    const queued = h.zas.results().filter((r) => r.status === 'received' && r.queued);
    expect(queued).toHaveLength(3);
  });

  it('reports permission denials and timeouts', async () => {
    const h = new Harness();
    h.send(job());
    h.send(job());
    await h.listener.tick();
    h.calls[0].finish({ code: 1, stdout: JSON.stringify({ type: 'result', is_error: true, result: '', permission_denials: [{ tool_name: 'Bash' }] }) });
    h.calls[1].finish({ code: null, timedOut: true });
    await h.settle();
    await h.listener.flush();
    const ends = h.zas.results().filter((r) => r.status === 'failed');
    expect(ends.map((r) => r.reason).sort()).toEqual(['permission_denied', 'timeout']);
    expect(ends.find((r) => r.reason === 'permission_denied')?.denied).toEqual(['Bash']);
  });

  it('says in the result note what the CLI said about a failure', async () => {
    const h = new Harness();
    h.send(job());
    h.send(job());
    await h.listener.tick();
    h.calls[0].finish({ code: 1, stdout: JSON.stringify({ type: 'result', is_error: true, result: 'Failed to authenticate: this login reached its time limit' }) });
    h.calls[1].finish({ code: 1, stdout: 'not json' });
    await h.settle();
    await h.listener.flush();
    const ends = h.zas.results().filter((r) => r.status === 'failed');
    expect(ends.map((r) => r.reason)).toEqual(['cli_error', 'cli_error']);
    expect(ends.map((r) => r.detail).sort()).toEqual(['Failed to authenticate: this login reached its time limit', undefined]);
  });

  it('pauses launches while a channel check fails', async () => {
    const h = new Harness();
    h.zas.channelProblems = ['the inbox channel has other members'];
    h.send(job());
    await h.listener.tick();
    expect(h.calls).toHaveLength(0);
    expect(h.state.jobs[Object.keys(h.state.jobs)[0]].phase).toBe('received');
  });

  it('caps jobs per issuer per hour and says so once', async () => {
    const h = new Harness(baseConfig({ max_jobs_per_hour: 2, max_concurrent: 8 }));
    for (let i = 0; i < 5; i += 1) h.send(job());
    await h.listener.tick();
    expect(h.calls).toHaveLength(2);
    expect(h.zas.results().filter((r) => r.reason === 'rate_limited')).toHaveLength(1);
  });

  it('never answers a row from outside the trusted set, and ignores its own notes', async () => {
    const h = new Harness();
    h.send(job(), { agent: 'stranger-agent' });
    h.send(job(), { agent: 'listener-agent-01' });
    h.send(job(), { sender: 'not-the-owner' });
    h.send(job(), { foreign: ['pedido_id'] });
    await h.listener.tick();
    expect(h.zas.posted).toHaveLength(0);
    expect(h.calls).toHaveLength(0);
  });

  it('runs a job from an unlisted agent only while any_agent is on', async () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ any_agent }));
    h.zas.grants.set('grok-agent-0001', { status: 'active', send: true });
    const mine = job();
    h.send(mine, { agent: 'grok-agent-0001' });
    const tooMuch = job({ provider: 'codex' });
    h.send(tooMuch, { agent: 'grok-agent-0001' });
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.statuses(mine.job)).toEqual(['received', 'running']);
    expect(h.zas.results().find((r) => r.job === tooMuch.job)).toMatchObject({ status: 'refused', reason: 'not_for_issuer' });
    expect(h.state.jobs[mine.job].issuer).toBe('grok-agent-0001');
  });

  it('refuses an unlisted agent with no Send grant, also while any_agent is on', async () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ any_agent }));
    h.send(job(), { agent: 'no-grant-agent' });
    h.zas.grants.set('reader-agent-01', { status: 'active', send: false });
    h.send(job(), { agent: 'reader-agent-01' });
    await h.listener.tick();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.results().map((r) => r.reason)).toEqual(['grant_inactive', 'grant_inactive']);
  });

  it('kills the job of an unlisted agent when its grant goes away', async () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ any_agent }));
    h.zas.grants.set('grok-agent-0001', { status: 'active', send: true });
    const j = job();
    h.send(j, { agent: 'grok-agent-0001' });
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    h.zas.grants.set('grok-agent-0001', { status: 'revoked', send: true });
    await h.listener.tick();
    await h.settle();
    await h.listener.flush();
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'failed', reason: 'grant_inactive', job: j.job });
    expect(h.logs.map(([event]) => event)).toContain('grant_lost_during_run');
  });

  it('refuses a queued job of an unlisted agent whose grant went away before its turn', async () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ any_agent, max_concurrent: 1 }));
    h.zas.grants.set('grok-agent-0001', { status: 'active', send: true });
    h.send(job());
    const queued = job();
    h.send(queued, { agent: 'grok-agent-0001' });
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    h.zas.grants.set('grok-agent-0001', null);
    h.calls[0].finish(claudeDone('x'));
    await h.settle();
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.zas.results().find((r) => r.job === queued.job && r.status === 'refused')).toMatchObject({ reason: 'grant_inactive' });
  });

  it('refuses a job with no title from an unlisted agent', async () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ any_agent }));
    h.zas.grants.set('grok-agent-0001', { status: 'active', send: true });
    h.zas.rows.push(row(sealed(job(), T0, { title: '' }), { agent: 'grok-agent-0001' }));
    await h.listener.tick();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.results().map((r) => r.reason)).toEqual(['bad_job']);
  });

  it('does not run a queued job after a restart under another config', async () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ any_agent, max_concurrent: 1 }));
    h.zas.grants.set('grok-agent-0001', { status: 'active', send: true });
    h.send(job());
    const queued = job();
    h.send(queued, { agent: 'grok-agent-0001' });
    await h.listener.tick();
    expect(h.state.jobs[queued.job].phase).toBe('received');
    // The person stops the listener, turns any_agent off and starts again.
    h.state = JSON.parse(h.saved[h.saved.length - 1]) as ListenState;
    h.config = baseConfig({ max_concurrent: 1 });
    const fresh = h.make();
    (fresh as unknown as { deps: ListenerDeps }).deps.configHash = 'h2';
    h.hash = 'h2';
    h.listener = fresh;
    h.listener.recover();
    await h.listener.tick();
    await h.settle();
    expect(h.calls).toHaveLength(1);
    expect(h.zas.results().find((r) => r.job === queued.job && r.status === 'refused')).toMatchObject({ reason: 'config_changed' });
  });

  it('gives each unlisted agent its own hourly limit and its own conversations', async () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const, 'resume' as const], allow_write: false };
    const h = new Harness(baseConfig({ any_agent, max_jobs_per_hour: 1, max_concurrent: 8 }));
    h.zas.grants.set('agent-one-0001', { status: 'active', send: true });
    h.zas.grants.set('agent-two-0001', { status: 'active', send: true });
    const first = job();
    h.send(first, { agent: 'agent-one-0001' });
    h.send(job(), { agent: 'agent-one-0001' });
    h.send(job(), { agent: 'agent-two-0001' });
    await h.listener.tick();
    expect(h.calls).toHaveLength(2);
    expect(h.zas.results().filter((r) => r.reason === 'rate_limited')).toHaveLength(1);
    h.calls[0].finish(claudeDone('ok'));
    await h.settle();
    h.now += 3_600_000;
    const steal = job({ op: 'resume', conversation: first.conversation, expires_at: new Date(h.now + 3_600_000).toISOString() });
    h.send(steal, { agent: 'agent-two-0001' });
    await h.listener.tick();
    expect(h.zas.results().find((r) => r.job === steal.job)).toMatchObject({ status: 'refused', reason: 'not_your_conversation' });
  });

  it('runs a job a person pasted with no title', async () => {
    const owner_devices = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ owner_devices }));
    const j = job();
    h.zas.rows.push(row(sealed(JSON.stringify(j, null, 2), T0, { title: '' }), { agent: undefined }));
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.statuses(j.job)).toEqual(['received', 'running']);
  });

  it('refuses a pasted job whose title was set later, which changes the row', async () => {
    const owner_devices = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const h = new Harness(baseConfig({ owner_devices }));
    h.zas.rows.push(row(sealed(job()), { agent: undefined, updateTime: '2026-12-07T12:00:09.000000Z' }));
    await h.listener.tick();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.results().map((r) => r.reason)).toEqual(['edited']);
  });

  it('leaves ordinary notes alone: no reply, and no count toward the hourly limit', async () => {
    const h = new Harness(baseConfig({ max_jobs_per_hour: 1 }));
    for (let i = 0; i < 5; i += 1) h.zas.rows.push(row(sealed(`Note ${i}`, T0, { title: '' })));
    h.zas.rows.push(row(sealed('Edited later', T0, { title: 'Plan' }), { updateTime: '2026-12-07T12:00:09.000000Z' }));
    h.zas.rows.push(row(sealed(job(), T0, { kind: 'file' })));
    await h.listener.tick();
    expect(h.zas.posted).toHaveLength(0);
    expect(h.state.ignored.not_a_job).toBe(7);
    const j = job();
    h.send(j);
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.statuses(j.job)).toEqual(['received', 'running']);
  });

  it('still answers a row that does not open', async () => {
    const h = new Harness();
    h.zas.rows.push(row(undefined));
    await h.listener.tick();
    expect(h.zas.results().map((r) => r.reason)).toEqual(['bad_job']);
  });

  it('stays silent for another machine', async () => {
    const h = new Harness();
    h.send(job({ machine: 'mac' }));
    await h.listener.tick();
    expect(h.zas.posted).toHaveLength(0);
  });

  it('does not run rows from before its first start', async () => {
    const state = emptyState(T0);
    const h = new Harness(baseConfig(), state);
    h.send(job(), {}, T0 - 60_000);
    h.now = T0 + 1000;
    await h.listener.tick();
    expect(h.calls).toHaveLength(0);
  });

  it('records a delivery gap and posts a note for a long one', async () => {
    const h = new Harness();
    await h.listener.tick();
    h.now += 25 * 60 * 60 * 1000;
    await h.listener.tick();
    expect(h.state.last_gap).toBeDefined();
    expect(h.statuses()).toContain('gap');
  });

  it('pages past 50 rows in one poll', async () => {
    const h = new Harness(baseConfig({ max_jobs_per_hour: 600, max_concurrent: 8 }));
    for (let i = 0; i < 120; i += 1) h.send(job({ machine: 'mac' }), {}, T0 + i);
    h.now = T0 + 1000;
    await h.listener.tick();
    expect(Object.keys(h.state.rows)).toHaveLength(120);
  });

  it('stop interrupts running jobs', async () => {
    const h = new Harness();
    const j = job();
    h.send(j);
    await h.listener.tick();
    await h.listener.stop();
    await h.listener.flush();
    expect(h.statuses(j.job).at(-1)).toBe('interrupted');
  });
});

const mine = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const, 'resume' as const], allow_write: false };
const plainNote = (text: string, at = T0) => row(sealed(text, at, { title: '' }), { agent: undefined }, at);

describe('listener: a job in plain words', () => {
  it('runs "@job" from the person and answers twice, in words', async () => {
    const h = new Harness(baseConfig({ owner_devices: mine }));
    const r = plainNote('@job say hello');
    h.zas.rows.push(r);
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].prompt).toBe('say hello');
    h.calls[0].finish(claudeDone('Hello from demo.'));
    await h.settle();
    await h.listener.flush();
    const words = h.zas.words();
    expect(words).toHaveLength(2);
    expect(words[0]).toContain('demo');
    expect(words[1]).toContain('Hello from demo.');
    expect(words[1]).toContain(`[note-${r.id}]`);
    expect(h.zas.results()).toHaveLength(0);
  });

  it('continues that conversation with "@job continue"', async () => {
    const h = new Harness(baseConfig({ owner_devices: mine }));
    h.zas.rows.push(plainNote('@job say hello'));
    await h.listener.tick();
    h.calls[0].finish(claudeDone('Hello.'));
    await h.settle();
    h.now += 60_000;
    h.zas.rows.push(plainNote('@job continue: and in Spanish', h.now));
    await h.listener.tick();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].spec.args).toContain('--resume');
    expect(h.calls[1].prompt).toBe('and in Spanish');
  });

  it('answers in the language of the listener', async () => {
    const h = new Harness(baseConfig({ owner_devices: { ...mine, projects: ['demo', 'rw'] } }));
    h.extra = { lang: 'es' };
    h.listener = h.make();
    h.zas.rows.push(plainNote('@job decime hola'));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.words()).toHaveLength(1);
    expect(h.zas.words()[0]).toContain('demo, rw');
    expect(h.zas.words()[0]).toMatch(/proyecto/i);
  });

  it('answers "@job help" with its note, and runs nothing', async () => {
    const h = new Harness(baseConfig({ owner_devices: mine }));
    h.zas.rows.push(plainNote('@job help'));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.cards()).toHaveLength(1);
    expect(h.zas.cards()[0]).toContain('@job');
  });

  it('leaves a note for another machine alone', async () => {
    const h = new Harness(baseConfig({ owner_devices: mine }));
    h.zas.rows.push(plainNote('@mac say hello'));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.posted).toHaveLength(0);
  });

  it('tells a person why, when their device may not send jobs', async () => {
    const h = new Harness();
    h.zas.rows.push(plainNote('@job say hello'));
    await h.listener.tick();
    await h.listener.flush();
    h.zas.rows.push(plainNote('@job say hello again'));
    h.zas.rows.push(row(sealed(job(), T0, { title: '' }), { agent: undefined }));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.calls).toHaveLength(0);
    expect(h.zas.words()).toHaveLength(1);
    expect(h.zas.words()[0]).toContain('owner_devices');
    expect(h.zas.results()).toHaveLength(0);
  });

  it('runs a titled plain note from an agent and answers in words', async () => {
    const h = new Harness();
    h.zas.rows.push(row(sealed('demo: say hello')));
    await h.listener.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].prompt).toBe('say hello');
    await h.listener.flush();
    expect(h.zas.words()).toHaveLength(1);
  });

  it('tells a JSON sender which field is wrong', async () => {
    const h = new Harness();
    h.zas.rows.push(row(sealed(JSON.stringify({ ...job(), machine: undefined }))));
    await h.listener.tick();
    await h.listener.flush();
    expect(h.zas.results().at(-1)).toMatchObject({ status: 'refused', reason: 'bad_job', hint: 'the field "machine" is missing' });
  });
});

describe('listener: its own note', () => {
  const withCard = (config = baseConfig()) => {
    const h = new Harness(config);
    h.extra = { card: { version: '0.14.0' } };
    h.listener = h.make();
    return h;
  };

  it('posts no note unless asked to', async () => {
    const h = new Harness();
    await h.listener.tick();
    await h.listener.flush();
    expect(h.zas.cards()).toHaveLength(0);
  });

  it('posts one note at the start, with what a sender needs', async () => {
    const h = withCard();
    await h.listener.tick();
    await h.listener.tick();
    await h.listener.flush();
    expect(h.zas.cards()).toHaveLength(1);
    const card = parseCard(h.zas.cards()[0])!;
    expect(card).toMatchObject({
      machine: 'win-box', listener: h.zas.selfUid, version: '0.14.0', inbox: 'Jobs', results: 'Job results',
      accepts: { owner_devices: false, any_agent: false, issuers: 2 },
    });
    expect(card.projects.demo).toEqual({ providers: ['claude', 'codex'], writes: false });
    expect(card.projects.rw.writes).toBe(true);
    expect(h.zas.cards()[0]).not.toContain(abs('work'));
  });

  it('posts it again after four days, and after a new version', async () => {
    const h = withCard();
    await h.listener.tick();
    h.now += CARD_EVERY_MS - 60_000;
    await h.listener.tick();
    await h.listener.flush();
    expect(h.zas.cards()).toHaveLength(1);
    h.now += 120_000;
    await h.listener.tick();
    await h.listener.flush();
    expect(h.zas.cards()).toHaveLength(2);
    h.extra = { card: { version: '0.15.0' } };
    h.listener = h.make();
    h.now += 60_000;
    await h.listener.tick();
    await h.listener.flush();
    expect(h.zas.cards()).toHaveLength(3);
  });
});

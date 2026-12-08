import { describe, expect, it } from 'vitest';
import { ListenConfigError, parseConfig, type ConfigFs } from '../../src/listen/config.js';
import { clip, parseJob, zonedTime } from '../../src/listen/job.js';
import { emptyState } from '../../src/listen/state.js';
import { assessJob, assessRow, looksLikeJob, countRate, grantLive, unmodified, type Issuer } from '../../src/listen/trust.js';
import { baseConfig, ISSUER, job, OTHER, OWNER, row, sealed, SELF, T0, abs, WIN } from './helpers.js';

describe('job wire format', () => {
  it('parses a well-formed job', () => {
    const j = job();
    expect(parseJob(JSON.stringify(j))).toEqual(j);
  });

  it('refuses an unknown field, so an older listener never drops a limit', () => {
    expect(parseJob(JSON.stringify({ ...job(), sandbox: 'danger-full-access' }))).toBeNull();
  });

  it.each([
    ['bad json', '{'],
    ['array', '[]'],
    ['wrong version', JSON.stringify({ ...job(), zas_job: 2 })],
    ['bad op', JSON.stringify({ ...job(), op: 'delete' })],
    ['bad provider', JSON.stringify({ ...job(), provider: 'gemini' })],
    ['job id with dash first', JSON.stringify({ ...job(), job: '-rf----' })],
    ['project path', JSON.stringify({ ...job(), project: '../etc' })],
    ['empty prompt', JSON.stringify({ ...job(), prompt: '' })],
    ['nul in prompt', JSON.stringify({ ...job(), prompt: 'a\0b' })],
    ['huge prompt', JSON.stringify({ ...job(), prompt: 'x'.repeat(40_000) })],
    ['date without zone', JSON.stringify({ ...job(), expires_at: '2026-12-07T13:00:00' })],
    ['date only', JSON.stringify({ ...job(), expires_at: '2026-12-07' })],
  ])('refuses %s', (_name, text) => {
    expect(parseJob(text)).toBeNull();
  });

  it('reads only zoned ISO times', () => {
    expect(zonedTime('2026-12-07T12:00:00Z')).toBe(T0);
    expect(zonedTime('2026-12-07T09:00:00-03:00')).toBe(T0);
    expect(zonedTime('Mon Dec 07 2026')).toBeNull();
    expect(zonedTime(T0)).toBeNull();
  });

  it('clips without splitting a surrogate pair', () => {
    expect(clip('ab😀', 3)).toEqual({ text: 'ab', truncated: true });
    expect(clip('abc', 3)).toEqual({ text: 'abc', truncated: false });
  });
});

const fsWin = (dirs: string[], files: string[]): ConfigFs => ({
  platform: 'win32',
  realpath: (p) => (dirs.includes(p) || files.includes(p) ? p : null),
  kind: (p) => (dirs.includes(p) ? 'dir' : files.includes(p) ? 'file' : null),
});

function rawConfig(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    enabled: true,
    machine: 'win-box',
    inbox: 'Jobs',
    results: 'Job results',
    issuers: [{ agent_uid: ISSUER, label: 'mac', projects: ['demo'], providers: ['claude'], ops: ['new', 'resume'] }],
    projects: { demo: { path: abs('work', 'demo'), claude: { permission_mode: 'plan' } } },
    providers: { claude: { command: abs('bin', 'claude.exe'), env: [] } },
    ...over,
  });
}

const FS = fsWin([abs('work', 'demo'), abs()], [abs('bin', 'claude.exe'), abs('bin', 'claude.cmd'), abs('bin', 'codex.js')]);

function problems(raw: string): string[] {
  try { parseConfig(raw, FS); } catch (err) { if (err instanceof ListenConfigError) return err.problems; throw err; }
  return [];
}

describe('config', () => {
  it('accepts a minimal valid file and fills defaults', () => {
    const { config } = parseConfig(rawConfig(), FS);
    expect(config.poll_seconds).toBe(15);
    expect(config.providers.claude?.runner).toBe('native');
  });

  it('runs a .js command with Node', () => {
    const { config } = parseConfig(rawConfig({ providers: { codex: { command: abs('bin', 'codex.js') } } }), FS);
    expect(config.providers.codex?.runner).toBe('node');
  });

  it.each([
    ['bypassPermissions', { projects: { demo: { path: abs('work', 'demo'), claude: { permission_mode: 'bypassPermissions' } } } }, /full account access/],
    ['danger-full-access', { projects: { demo: { path: abs('work', 'demo'), codex: { sandbox: 'danger-full-access' } } } }, /full account access/],
    ['.cmd command', { providers: { claude: { command: abs('bin', 'claude.cmd') } } }, /needs a shell/],
    ['relative command', { providers: { claude: { command: 'claude.exe' } } }, /absolute path/],
    ['relative project', { projects: { demo: { path: 'work\\demo', claude: {} } } }, /absolute path/],
    ['drive root project', { projects: { demo: { path: abs(), claude: {} } } }, /root/],
    ['remote http webhook', { webhook: { url: 'http://example.com/hook', secret_env: 'HOOK' } }, /https/],
    ['webhook with password', { webhook: { url: 'https://u:p@example.com/', secret_env: 'HOOK' } }, /user name/],
    ['ZAS_ env name', { providers: { claude: { command: abs('bin', 'claude.exe'), env: ['ZAS_TOKEN'] } } }, /Zas variable/],
    ['unknown top field', { shell: true }, /unknown field "shell"/],
    ['poll too fast', { poll_seconds: 1 }, /poll_seconds/],
    ['a switch that is not true or false', { allow_other_channels: 'yes' }, /allow_other_channels must be true or false/],
  ])('refuses %s', (_name, over, re) => {
    expect(problems(rawConfig(over as Record<string, unknown>)).join('\n')).toMatch(re);
  });

  it('keeps both simple-mode switches off when the file leaves them out', () => {
    const { config, warnings } = parseConfig(rawConfig(), FS);
    expect(config.allow_other_channels).toBe(false);
    expect(config.allow_single_channel).toBe(false);
    expect(warnings.join(' ')).not.toMatch(/allow_(other|single)/);
  });

  it('warns for each simple-mode switch that is on', () => {
    const { config, warnings } = parseConfig(rawConfig({ allow_other_channels: true, allow_single_channel: true }), FS);
    expect(config.allow_other_channels).toBe(true);
    expect(config.allow_single_channel).toBe(true);
    expect(warnings.join(' ')).toMatch(/allow_other_channels is on/);
    expect(warnings.join(' ')).toMatch(/allow_single_channel is on/);
  });

  it('keeps any_agent off unless the file turns it on, and warns when it is on', () => {
    const off = parseConfig(rawConfig(), FS);
    expect(off.config.any_agent).toEqual({ allowed: false, projects: [], providers: [], ops: [], allow_write: false });
    expect(off.warnings.join('\n')).not.toMatch(/any_agent/);
    const scope = { allowed: true, projects: ['demo'], providers: ['claude'], ops: ['new'] };
    const on = parseConfig(rawConfig({ any_agent: scope }), FS);
    expect(on.config.any_agent).toEqual({ ...scope, allow_write: false });
    expect(on.warnings.join('\n')).toMatch(/any_agent\.allowed is on: every agent of your account.*R10/);
    expect(on.warnings.join('\n')).not.toMatch(/any_agent\.allow_write/);
    expect(parseConfig(rawConfig({ any_agent: { ...scope, allow_write: true } }), FS).warnings.join('\n'))
      .toMatch(/any_agent\.allow_write is on/);
  });

  it('checks any_agent like the other scopes', () => {
    expect(problems(rawConfig({ any_agent: true })).join(' ')).toMatch(/any_agent must be an object/);
    expect(problems(rawConfig({ any_agent: {} })).join(' ')).toMatch(/any_agent\.allowed must be true or false/);
    expect(problems(rawConfig({ any_agent: { allowed: true, everyone: true } })).join(' ')).toMatch(/any_agent: unknown field "everyone"/);
    expect(problems(rawConfig({ any_agent: { allowed: true, projects: ['nowhere'] } })).join(' ')).toMatch(/any_agent names project "nowhere"/);
    expect(problems(rawConfig({ any_agent: { allowed: true, providers: ['gpt'] } })).join(' ')).toMatch(/any_agent\.providers/);
  });

  it('names the unelevated Windows sandbox for Codex unless the file names one', () => {
    const codex = (over: Record<string, unknown> = {}) => ({ providers: { codex: { command: abs('bin', 'codex.js'), ...over } } });
    expect(parseConfig(rawConfig(codex()), FS).config.providers.codex?.windows_sandbox).toBe('unelevated');
    expect(parseConfig(rawConfig(codex({ windows_sandbox: 'elevated' })), FS).config.providers.codex?.windows_sandbox).toBe('elevated');
    const linux: ConfigFs = { ...FS, platform: 'linux' };
    expect(parseConfig(rawConfig(codex()), linux).config.providers.codex?.windows_sandbox).toBeUndefined();
    expect(problems(rawConfig(codex({ windows_sandbox: 'none' }))).join(' ')).toMatch(/windows_sandbox must be/);
    expect(problems(rawConfig({ providers: { claude: { command: abs('bin', 'claude.exe'), windows_sandbox: 'elevated' } } })).join(' '))
      .toMatch(/unknown field "windows_sandbox"/);
  });

  it('allows plain http only to localhost', () => {
    expect(problems(rawConfig({ webhook: { url: 'http://127.0.0.1:8080/x', secret_env: 'HOOK' } }))).toEqual([]);
  });

  it('warns when a scope reaches a write mode without allow_write', () => {
    const { warnings } = parseConfig(rawConfig({ projects: { demo: { path: abs('work', 'demo'), claude: { permission_mode: 'acceptEdits' } } } }), FS);
    expect(warnings.join('\n')).toMatch(/allow_write/);
  });
});

describe('trust: plain metadata (checks 3 and 4)', () => {
  const config = baseConfig();
  it.each([
    ['bar', row(undefined, { bar: true }), 'unreadable'],
    ['drop-off', row(undefined, { foreign: ['dropoff_id'] }), 'foreign_row'],
    ['wrong sender', row(undefined, { sender: 'someone-else' }), 'wrong_sender'],
    ['own result note', row(undefined, { agent: SELF }), 'own_note'],
    ['unlisted agent', row(undefined, { agent: 'stranger-agent' }), 'unlisted_agent'],
    ['owner device while off', row(undefined, { agent: undefined }), 'owner_device_off'],
  ])('ignores %s', (_n, r, reason) => {
    expect(assessRow(r, config, OWNER, SELF)).toEqual({ kind: 'ignore', reason });
  });

  it('accepts a listed agent and, when allowed, the person', () => {
    expect(assessRow(row(undefined), config, OWNER, SELF)).toMatchObject({ kind: 'issuer', issuer: { id: ISSUER } });
    const on = baseConfig({ owner_devices: { allowed: true, projects: ['demo'], providers: ['claude'], ops: ['new'], allow_write: false } });
    expect(assessRow(row(undefined, { agent: undefined }), on, OWNER, SELF)).toMatchObject({ kind: 'issuer', issuer: { id: 'owner' } });
  });

  it('takes an unlisted agent only when any_agent is on, with the shared scope', () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude'], ops: ['new'], allow_write: false } as const;
    const on = baseConfig({ any_agent: { ...any_agent, projects: [...any_agent.projects], providers: [...any_agent.providers], ops: [...any_agent.ops] } });
    const verdict = assessRow(row(undefined, { agent: 'stranger-agent' }), on, OWNER, SELF);
    expect(verdict).toMatchObject({ kind: 'issuer', issuer: { id: 'stranger-agent', scope: on.any_agent } });
    // A listed agent keeps its own scope, and every other rule still holds.
    expect(assessRow(row(undefined), on, OWNER, SELF)).toMatchObject({ kind: 'issuer', issuer: { id: ISSUER, scope: on.issuers[0] } });
    expect(assessRow(row(undefined, { agent: SELF }), on, OWNER, SELF)).toEqual({ kind: 'ignore', reason: 'own_note' });
    // An agent uid never stands in for the person's device, which skips the grant check.
    for (const agent of ['', 'owner', '__proto__', 'constructor', 'a/b/c/d/e', 'x'.repeat(129)]) {
      expect(assessRow(row(undefined, { agent }), on, OWNER, SELF)).toEqual({ kind: 'ignore', reason: 'bad_agent_uid' });
    }
    expect(assessRow(row(undefined, { agent: 'stranger-agent', sender: 'someone-else' }), on, OWNER, SELF)).toEqual({ kind: 'ignore', reason: 'wrong_sender' });
    expect(assessRow(row(undefined, { agent: 'stranger-agent', foreign: ['dropoff_id'] }), on, OWNER, SELF)).toEqual({ kind: 'ignore', reason: 'foreign_row' });
    expect(assessRow(row(undefined, { agent: undefined }), on, OWNER, SELF)).toEqual({ kind: 'ignore', reason: 'owner_device_off' });
  });

  it('sees an edited row (PATCH or overwrite moves updateTime)', () => {
    expect(unmodified(row(undefined))).toBe(true);
    expect(unmodified(row(undefined, { updateTime: '2026-12-07T12:00:01.000000Z' }))).toBe(false);
    expect(unmodified(row(undefined, { createTime: undefined }))).toBe(false);
  });

  it('reads a grant as live only when active with send', () => {
    expect(grantLive({ status: 'active', send: true })).toBe(true);
    expect(grantLive({ status: 'active', send: false })).toBe(false);
    expect(grantLive({ status: 'revoked', send: true })).toBe(false);
    expect(grantLive(null)).toBe(false);
  });
});

describe('trust: the sealed job (checks 6 to 11)', () => {
  const config = baseConfig();
  const issuer: Issuer = { id: ISSUER, label: 'mac', scope: config.issuers[0] };
  const state = () => emptyState(T0);

  it('accepts a good job with a deadline', () => {
    const v = assessJob(sealed(job()), issuer, config, state(), T0);
    expect(v.kind).toBe('accept');
  });

  it.each([
    ['missing sealed time', sealed(job(), T0, { created_at: undefined }), 'bad_job'],
    ['loose sealed time', sealed(job(), T0, { created_at: '2026-12-07' }), 'bad_job'],
    ['bad json', sealed('{nope'), 'bad_job'],
    ['out of scope project', sealed(job({ project: 'secret' })), 'not_for_issuer'],
    ['write mode without allow_write', sealed(job({ project: 'rw' })), 'write_not_allowed'],
    ['expired by expires_at', sealed(job({ expires_at: new Date(T0 - 1000).toISOString() })), 'expired'],
    ['expired by age', sealed(job(), T0 - 61 * 60_000), 'expired'],
    ['sealed in the future', sealed(job(), T0 + 10 * 60_000), 'expired'],
    ['resume of an unknown conversation', sealed(job({ op: 'resume' })), 'unknown_conversation'],
  ])('refuses %s', (_n, manifest, reason) => {
    expect(assessJob(manifest, issuer, config, state(), T0)).toMatchObject({ kind: 'refuse', reason });
  });

  const person: Issuer = { id: 'owner', label: 'your device', scope: config.issuers[0] };

  it('takes a job with no title from a person, as they paste it', () => {
    for (const title of [undefined, null, '', '  ']) {
      expect(assessJob(sealed(job(), T0, { title }), person, config, state(), T0).kind).toBe('accept');
    }
    const padded = `\n  ${JSON.stringify(job(), null, 2)}\n`;
    expect(assessJob(sealed(padded, T0, { title: '' }), person, config, state(), T0).kind).toBe('accept');
  });

  it('refuses a job with no title from an agent: an agent sets the title', () => {
    expect(assessJob(sealed(job(), T0, { title: '' }), issuer, config, state(), T0)).toMatchObject({ kind: 'refuse', reason: 'bad_job' });
    expect(assessJob(sealed(job(), T0, { title: undefined }), issuer, config, state(), T0)).toMatchObject({ kind: 'refuse', reason: 'bad_job' });
  });

  it('refuses a title that is nearly right, so the sender is told', () => {
    for (const title of ['zas-job ', 'Zas-Job', ' ZAS-JOB']) {
      expect(assessJob(sealed(job(), T0, { title }), issuer, config, state(), T0)).toMatchObject({ kind: 'refuse', reason: 'bad_job' });
      expect(assessJob(sealed(job(), T0, { title }), person, config, state(), T0)).toMatchObject({ kind: 'refuse', reason: 'bad_job' });
    }
  });

  it('refuses a pasted job with a mistake in it, so the person is told', () => {
    const broken = JSON.stringify(job()).replace('"zas_job":1', '\u201czas_job\u201d:1');
    expect(assessJob(sealed(broken, T0, { title: '' }), person, config, state(), T0)).toMatchObject({ kind: 'refuse', reason: 'bad_job' });
    const extra = JSON.stringify({ ...job(), note: 'hi' });
    expect(assessJob(sealed(extra, T0, { title: '' }), person, config, state(), T0)).toMatchObject({ kind: 'refuse', reason: 'bad_job' });
  });

  it.each([
    ['a note with another title', sealed(job(), T0, { title: 'notes' })],
    ['a file', sealed(job(), T0, { kind: 'file' })],
    ['a plain note', sealed('Lunch at one?', T0, { title: '' })],
    ['a note about jobs', sealed('How does zas_job work?', T0, { title: undefined })],
    ['other JSON', sealed('{"hello":1}', T0, { title: '' })],
    ['a note with no text', { kind: 'text', title: '', created_at: new Date(T0).toISOString() }],
  ])('stays silent for %s: it is not a job', (_n, manifest) => {
    expect(looksLikeJob(manifest)).toBe(false);
    expect(assessJob(manifest, issuer, config, state(), T0)).toEqual({ kind: 'silent', reason: 'not_a_job' });
  });

  it('stays silent for another machine and for a duplicate job id', () => {
    expect(assessJob(sealed(job({ machine: 'mac' })), issuer, config, state(), T0)).toMatchObject({ kind: 'silent', reason: 'other_machine' });
    const s = state();
    const j = job();
    s.jobs[j.job] = { phase: 'done', row: 'r', op: 'new', issuer: ISSUER, conversation: 'c', workflow: 'w', provider: 'claude', project: 'demo', at: T0 };
    expect(assessJob(sealed(j), issuer, config, s, T0)).toMatchObject({ kind: 'silent', reason: 'duplicate' });
  });

  it("refuses a resume of another issuer's conversation", () => {
    const s = state();
    s.conversations.c1 = { provider: 'claude', project: 'demo', issuer: OTHER, session: 'x', created: T0, last: T0 };
    expect(assessJob(sealed(job({ op: 'resume', conversation: 'c1' })), issuer, config, s, T0))
      .toMatchObject({ kind: 'refuse', reason: 'not_your_conversation' });
  });

  it('counts the rate per issuer and notifies once an hour', () => {
    const s = state();
    for (let i = 0; i < 3; i += 1) expect(countRate(s, ISSUER, 3, T0).allowed).toBe(true);
    expect(countRate(s, ISSUER, 3, T0)).toEqual({ allowed: false, notify: true });
    expect(countRate(s, ISSUER, 3, T0)).toEqual({ allowed: false, notify: false });
    expect(countRate(s, OTHER, 3, T0).allowed).toBe(true);
    expect(countRate(s, ISSUER, 3, T0 + 3_600_000).allowed).toBe(true);
  });
});

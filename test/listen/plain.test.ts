// A job in plain words: the address, the optional header, the job it builds,
// and the words of the answers and of the listener's own note.
import { describe, expect, it } from 'vitest';
import { checkJob, PROMPT_MAX_BYTES } from '../../src/listen/job.js';
import { plainJobId, splitAddress } from '../../src/listen/plain.js';
import { emptyState } from '../../src/listen/state.js';
import { assessJob, looksLikeJob, type Issuer } from '../../src/listen/trust.js';
import { cardText, detectLang, exampleLines, LANGS, parseCard, readable, type Card } from '../../src/listen/words.js';
import { baseConfig, ISSUER, job, sealed, SELF, T0 } from './helpers.js';

const config = baseConfig();
const one = { allowed: true, projects: ['demo'], providers: ['claude' as const, 'codex' as const], ops: ['new' as const, 'resume' as const], allow_write: false };
const person: Issuer = { id: 'owner', label: 'your device', scope: one };
const agent: Issuer = { id: ISSUER, label: 'mac', scope: config.issuers[0] };
const note = (text: string, title: string | undefined = '') => sealed(text, T0, { title });
const assess = (text: string, issuer = person, state = emptyState(T0), title: string | undefined = '') =>
  assessJob(note(text, title), issuer, config, state, T0, 'row-1');

describe('plain job: the address', () => {
  it('reads "@job" and a machine name, with or without a colon', () => {
    expect(splitAddress('@job run it')).toEqual({ target: 'job', rest: 'run it' });
    expect(splitAddress('  @Win-Box: run it ')).toEqual({ target: 'Win-Box', rest: 'run it' });
    expect(splitAddress('@job')).toEqual({ target: 'job', rest: '' });
    expect(splitAddress('@jobs/today run')).toEqual({ target: null, rest: '@jobs/today run' });
    expect(splitAddress('mail me @job')).toEqual({ target: null, rest: 'mail me @job' });
  });

  it('counts an untitled note as a job only when it is addressed here', () => {
    expect(looksLikeJob(note('@job say hello'), 'win-box')).toBe(true);
    expect(looksLikeJob(note('@WIN-BOX say hello'), 'win-box')).toBe(true);
    expect(looksLikeJob(note('@mac say hello'), 'win-box')).toBe(false);
    expect(looksLikeJob(note('say hello'), 'win-box')).toBe(false);
    expect(looksLikeJob(note('@job say hello', 'Plan'), 'win-box')).toBe(false);
    expect(looksLikeJob(note('say hello', 'zas-job'), 'win-box')).toBe(true);
  });

  it('stays silent for a titled note addressed to another machine', () => {
    expect(assess('@mac say hello', agent, emptyState(T0), 'zas-job')).toEqual({ kind: 'silent', reason: 'other_machine' });
  });
});

describe('plain job: the job it builds', () => {
  it('builds a new job in the only project, with the first provider', () => {
    const v = assess('@job say hello');
    expect(v).toMatchObject({ kind: 'accept', plain: true });
    if (v.kind !== 'accept') throw new Error('not accepted');
    expect(v.job).toMatchObject({
      op: 'new', job: plainJobId('row-1'), conversation: plainJobId('row-1'), workflow: 'note',
      machine: 'win-box', provider: 'claude', project: 'demo', prompt: 'say hello',
    });
    expect('problem' in checkJob(JSON.stringify(v.job))).toBe(false);
  });

  it('reads a project and a provider before the colon, in any capitals', () => {
    const v = assess('@job Demo CODEX: run the tests\nand say what fails');
    expect(v.kind === 'accept' && v.job).toMatchObject({ project: 'demo', provider: 'codex', prompt: 'run the tests\nand say what fails' });
  });

  it('keeps text before a colon that is not a known word', () => {
    const v = assess('@job fix this: the build fails');
    expect(v.kind === 'accept' && v.job.prompt).toBe('fix this: the build fails');
    const url = assess('@job read https://example.com and sum it up');
    expect(url.kind === 'accept' && url.job.prompt).toBe('read https://example.com and sum it up');
  });

  it('takes a titled note from an agent, with no address', () => {
    const v = assess('demo: say hello', agent, emptyState(T0), 'zas-job');
    expect(v.kind === 'accept' && v.job).toMatchObject({ project: 'demo', prompt: 'say hello' });
  });

  it('asks for the project when the sender may use more than one', () => {
    expect(assess('say hello', agent, emptyState(T0), 'zas-job')).toEqual({ kind: 'refuse', reason: 'project_needed', plain: true });
  });

  it('refuses an untitled "@job" from an agent: an agent sets the title', () => {
    expect(assess('@job say hello', agent)).toMatchObject({ kind: 'refuse', reason: 'bad_job', plain: true });
  });

  it('refuses an empty task and a task that is too long', () => {
    expect(assess('@job demo:')).toEqual({ kind: 'refuse', reason: 'empty_task', plain: true });
    expect(assess(`@job ${'a'.repeat(PROMPT_MAX_BYTES + 1)}`)).toEqual({ kind: 'refuse', reason: 'too_long', plain: true });
  });

  it('answers help for "@job", "@job help" and the same in Spanish and Portuguese', () => {
    for (const text of ['@job', '@job help', '@job ?', '@job AYUDA', '@win-box ajuda']) {
      expect(assess(text)).toEqual({ kind: 'help' });
    }
  });

  it('continues the newest conversation of the same sender', () => {
    const state = emptyState(T0);
    state.conversations.old = { provider: 'claude', project: 'demo', issuer: 'owner', created: T0 - 9000, last: T0 - 9000 };
    state.conversations.newest = { provider: 'codex', project: 'demo', issuer: 'owner', created: T0 - 5000, last: T0 - 5000 };
    state.conversations.theirs = { provider: 'claude', project: 'demo', issuer: ISSUER, created: T0 - 1000, last: T0 - 1000 };
    state.conversations.gone = { provider: 'claude', project: 'demo', issuer: 'owner', created: T0 - 100, last: T0 - 100, lost: true };
    const v = assess('@job continue: and now the second one', person, state);
    expect(v.kind === 'accept' && v.job).toMatchObject({ op: 'resume', conversation: 'newest', provider: 'codex', project: 'demo' });
    const claude = assess('@job continuar claude: sigue', person, state);
    expect(claude.kind === 'accept' && claude.job.conversation).toBe('old');
  });

  it('says so when there is nothing to continue', () => {
    expect(assess('@job continue: go on')).toEqual({ kind: 'refuse', reason: 'nothing_to_continue', plain: true });
  });

  it('applies the same limits as a JSON job', () => {
    const narrow: Issuer = { id: 'owner', label: 'your device', scope: { ...one, projects: ['rw'] } };
    expect(assess('@job change the readme', narrow)).toMatchObject({ kind: 'refuse', reason: 'write_not_allowed', plain: true });
    expect(assessJob(note('@job say hello'), person, config, emptyState(T0), T0 + 2 * 3_600_000, 'row-1'))
      .toMatchObject({ kind: 'refuse', reason: 'expired' });
    expect(assess('@job demo: hi', { ...person, scope: { ...one, projects: [] } })).toMatchObject({ kind: 'refuse', reason: 'not_for_issuer' });
  });

  it('still reads a JSON job, and names what is wrong with a bad one', () => {
    expect(assess(JSON.stringify(job())).kind).toBe('accept');
    const { prompt: _prompt, ...rest } = job();
    expect(assess(JSON.stringify(rest))).toEqual({ kind: 'refuse', reason: 'bad_job', hint: 'the field "prompt" is missing' });
    const hint = checkJob(JSON.stringify({ ...job(), prompt: 'secret words', expires_at: 'soon' }));
    expect(JSON.stringify(hint)).not.toContain('secret words');
  });
});

const card: Card = {
  zas_listener: 1, machine: 'win-box', listener: SELF, version: '0.14.0', at: new Date(T0).toISOString(),
  inbox: 'Jobs', results: 'Job results',
  projects: { demo: { providers: ['claude'], writes: false }, rw: { providers: ['claude', 'codex'], writes: true } },
  accepts: { owner_devices: true, any_agent: false, issuers: 2 },
};

describe('words', () => {
  it('picks the language from the environment', () => {
    expect(detectLang({ LANG: 'es_AR.UTF-8' })).toBe('es');
    expect(detectLang({}, 'pt-BR')).toBe('pt');
    expect(detectLang({ LC_ALL: 'C' }, 'es-AR')).toBe('en');
    expect(detectLang({})).toBe('en');
  });

  it('writes a done answer with the result, the way to go on and the job id', () => {
    const text = readable({
      zas_job_result: 1, status: 'done', machine: 'win-box', listener: 'listener-1', at: '', job: 'note-row-1', project: 'demo', result: 'All 12 tests pass.',
    }, { lang: 'en', projects: ['demo'] });
    expect(text).toContain('All 12 tests pass.');
    expect(text).toContain('@job continue:');
    expect(text.endsWith('[note-row-1]')).toBe(true);
  });

  it('names the projects when it asks for one, in three languages', () => {
    for (const lang of LANGS) {
      const text = readable({ zas_job_result: 1, status: 'refused', machine: 'win-box', listener: 'listener-1', at: '', reason: 'project_needed' }, { lang, projects: ['demo', 'rw'] });
      expect(text).toContain('demo, rw');
      expect(text).toContain('@job');
      expect(text).not.toContain('{');
    }
  });

  it('writes the listener note with samples, and reads its last line back', () => {
    for (const lang of LANGS) {
      const text = cardText(card, lang);
      expect(text).toContain('@job');
      expect(text).toContain('demo');
      expect(text).toContain('https://docs.zas.red/agents/listen');
      expect(text).not.toMatch(/\{[a-z]+\}/);
      expect(parseCard(text)).toEqual(card);
    }
    const off = cardText({ ...card, accepts: { owner_devices: false, any_agent: false, issuers: 0 } }, 'en');
    expect(off).not.toContain('@job continue');
  });

  it('does not read a note that is not a listener note', () => {
    expect(parseCard('hello')).toBeNull();
    expect(parseCard('{"zas_listener":2,"machine":"x","listener":"y","projects":{}}')).toBeNull();
    expect(parseCard('{"zas_listener":1,"machine":"x","listener":"y","projects":{"a":{}}}')).toBeNull();
  });

  it('shows three ways to send a first job, and the JSON one is valid', () => {
    const lines = exampleLines(card, T0);
    const text = lines.join('\n');
    expect(text).toContain('@job say hello');
    expect(text).toContain('with the title "zas-job"');
    const json = lines.find((l) => l.trim().startsWith('{'))!.trim();
    expect('job' in checkJob(json)).toBe(true);
  });
});

describe('plain job: the header, after review', () => {
  it('reads a note of only header words as a header with no task', () => {
    expect(assess('@job continue')).toMatchObject({ kind: 'refuse', reason: 'empty_task' });
    expect(assess('@job demo codex')).toMatchObject({ kind: 'refuse', reason: 'empty_task' });
  });

  it('does not read two providers as a header: the text is the task', () => {
    const v = assess('@job claude codex: go');
    expect(v).toMatchObject({ kind: 'accept' });
    if (v.kind === 'accept') expect(v.job.prompt).toBe('claude codex: go');
  });
});

// The sender's side: find a listener by its note, send it a job, read the answer.
import { describe, expect, it } from 'vitest';
import { checkJob, JOB_TITLE, LISTENER_TITLE, RESULT_TITLE, resultText } from '../../src/listen/job.js';
import { jobResult, JobRefusal, listListeners, runJob, type RemoteDeps, type RemoteNote } from '../../src/listen/remote.js';
import { cardText, type Card } from '../../src/listen/words.js';
import { T0 } from './helpers.js';

const card = (over: Partial<Card> = {}): Card => ({
  zas_listener: 1, machine: 'win-box', listener: 'listener-1', version: '0.14.0', at: new Date(T0).toISOString(),
  inbox: 'Jobs', results: 'Jobs',
  projects: { demo: { providers: ['claude', 'codex'], writes: false } },
  accepts: { owner_devices: true, any_agent: true, issuers: 0 },
  ...over,
});
const cardNote = (c: Card, by_agent = true): RemoteNote =>
  ({ title: LISTENER_TITLE, text: cardText(c, 'en'), created_at: c.at, by_agent, ...(by_agent ? { agent: c.listener } : {}) });

class Fake {
  now = T0;
  notes: RemoteNote[] = [];
  sent: Array<{ text: string; title: string; channel: string | undefined }> = [];
  ids = 0;
  /** Runs on each wait: a test puts the listener's answer here. */
  onSleep: (sent: Fake['sent']) => void = () => {};
  deps: RemoteDeps = {
    selfUid: 'me',
    listNotes: async (_channel, titles) => this.notes.filter(note => titles.includes(note.title)),
    listRecent: async () => this.notes.slice(0, 50),
    send: async (n) => { this.sent.push(n); return 'item-1'; },
    now: () => this.now,
    sleep: async (ms) => { this.now += ms; this.onSleep(this.sent); },
    id: () => `id${++this.ids}`,
  };
  answer(status: 'received' | 'running' | 'done' | 'refused', more: Record<string, unknown> = {}): void {
    const job = JSON.parse(this.sent[0].text) as { job: string; conversation: string };
    this.notes.unshift({
      title: RESULT_TITLE, by_agent: true, agent: 'listener-1', created_at: '',
      text: resultText({ zas_job_result: 1, status, machine: 'win-box', listener: 'listener-1', at: '', job: job.job, conversation: job.conversation, ...more }),
    });
  }
}

describe('remote: the listeners on a channel', () => {
  it('routes and verifies with a buried card, and refuses an older conflicting claim', async () => {
    const f = new Fake();
    const noise = Array.from({ length: 50 }, () => ({ title: 'update', by_agent: false, created_at: '' }));
    f.notes = [...noise, cardNote(card())];
    expect(await listListeners(f.deps, 'jobs')).toMatchObject([{ machine: 'win-box' }]);
    const sent = await runJob(f.deps, { prompt: 'hello', channel: 'jobs', wait_seconds: 0 });
    f.answer('done', { result: 'Hi.' });
    expect(await jobResult(f.deps, 'jobs', sent.job)).toMatchObject({ status: 'done', result: 'Hi.' });

    f.notes.push(...noise, cardNote(card({ listener: 'other' })));
    await expect(runJob(f.deps, { prompt: 'hello', channel: 'jobs' })).rejects.toThrow(/two agents/);
    expect(f.sent).toHaveLength(1);
    expect(await jobResult(f.deps, 'jobs', sent.job)).toMatchObject({ status: 'sent', final: false });
  });

  it('reads the newest note of each machine, and only notes an agent sent', async () => {
    const f = new Fake();
    f.notes = [
      cardNote(card({ version: '0.14.1' })),
      cardNote(card({ version: '0.14.0' })),
      cardNote(card({ machine: 'mac', listener: 'me' })),
      cardNote(card({ machine: 'fake' }), false),
      { title: 'zas-listener', text: 'not a note', created_at: '', by_agent: true, agent: 'x' },
    ];
    const found = await listListeners(f.deps, undefined);
    expect(found.map((l) => [l.machine, l.version, l.self])).toEqual([['win-box', '0.14.1', false], ['mac', '0.14.0', true]]);
  });
});

describe('remote: run a job', () => {
  it('sends a valid JSON job to the only listener and returns its answer', async () => {
    const f = new Fake();
    f.notes = [cardNote(card())];
    f.onSleep = () => { if (f.notes.length === 1) { f.answer('received'); } else if (f.notes.length === 2) f.answer('done', { result: 'Hello.' }); };
    const answer = await runJob(f.deps, { prompt: 'say hello', channel: 'jobs' });
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]).toMatchObject({ title: JOB_TITLE, channel: 'jobs' });
    const checked = checkJob(f.sent[0].text);
    expect('job' in checked && checked.job).toMatchObject({ op: 'new', machine: 'win-box', project: 'demo', provider: 'claude', workflow: 'tool' });
    expect(answer).toMatchObject({ status: 'done', final: true, result: 'Hello.' });
    expect(answer.next).toContain('resume true');
  });

  it('returns "sent" when no answer came in time, with what to do next', async () => {
    const f = new Fake();
    f.notes = [cardNote(card())];
    const answer = await runJob(f.deps, { prompt: 'say hello', wait_seconds: 8 });
    expect(answer).toMatchObject({ status: 'sent', final: false });
    expect(answer.next).toContain('zas_job_result');
    expect(f.now - T0).toBe(8000);
  });

  it('never waits longer than 50 seconds', async () => {
    const f = new Fake();
    f.notes = [cardNote(card())];
    await runJob(f.deps, { prompt: 'say hello', wait_seconds: 9999 });
    expect(f.now - T0).toBeLessThanOrEqual(52_000);
  });

  it('resumes a named conversation', async () => {
    const f = new Fake();
    f.notes = [cardNote(card())];
    await runJob(f.deps, { prompt: 'go on', conversation: 'chat-1', resume: true, provider: 'codex', wait_seconds: 0 });
    expect(JSON.parse(f.sent[0].text)).toMatchObject({ op: 'resume', conversation: 'chat-1', provider: 'codex' });
  });

  it('sends to the inbox the listener names, when the caller names it too', async () => {
    const f = new Fake();
    f.notes = [cardNote(card({ inbox: 'Jobs', results: 'Job results' }))];
    await runJob(f.deps, { prompt: 'hi', channel: 'Job results', inbox: 'Jobs', wait_seconds: 0 });
    expect(f.sent[0].channel).toBe('Jobs');
  });

  it('says what to change, and sends nothing', async () => {
    const f = new Fake();
    const refused = async (input: Parameters<typeof runJob>[1]): Promise<string> => {
      try { await runJob(f.deps, input); } catch (err) {
        expect(err).toBeInstanceOf(JobRefusal);
        return (err as Error).message;
      }
      throw new Error('was sent');
    };
    expect(await refused({ prompt: 'hi' })).toContain('zas-agent listen');
    f.notes = [cardNote(card()), cardNote(card({ machine: 'mac', listener: 'me', projects: { a: { providers: ['claude'], writes: false }, b: { providers: ['codex'], writes: false } } }))];
    expect(await refused({ prompt: 'hi' })).toContain('win-box, mac');
    expect(await refused({ prompt: 'hi', machine: 'MAC' })).toContain('never runs its own notes');
    expect(await refused({ prompt: 'hi', machine: 'win-box', project: 'nope' })).toContain('demo');
    expect(await refused({ prompt: ' ', machine: 'win-box' })).toContain('empty');
    expect(await refused({ prompt: 'hi', machine: 'win-box', resume: true })).toContain('conversation');
    expect(await refused({ prompt: 'hi', machine: 'win-box', conversation: 'no spaces' })).toContain('conversation');
    f.deps.selfUid = 'someone-else';
    expect(await refused({ prompt: 'hi', machine: 'mac' })).toContain('a, b');
    expect(await refused({ prompt: 'hi', machine: 'mac', project: 'b', provider: 'claude' })).toContain('codex');
    expect(f.sent).toHaveLength(0);
  });
});

describe('remote: read an answer', () => {
  it('prefers the final answer, and ignores notes a person wrote', async () => {
    const f = new Fake();
    const body = (status: 'running' | 'refused', by_agent: boolean): RemoteNote => ({
      title: RESULT_TITLE, by_agent, ...(by_agent ? { agent: 'listener-1' } : {}), created_at: '',
      text: resultText({ zas_job_result: 1, status, machine: 'win-box', listener: 'listener-1', at: '', job: 'job-abc123', reason: status === 'refused' ? 'expired' : undefined }),
    });
    f.notes = [body('refused', false), body('running', true), cardNote(card())];
    expect(await jobResult(f.deps, undefined, 'job-abc123')).toMatchObject({ status: 'running', final: false });
    f.notes = [body('running', true), body('refused', true), cardNote(card())];
    expect(await jobResult(f.deps, undefined, 'job-abc123')).toMatchObject({ status: 'refused', final: true, reason: 'expired' });
    expect(await jobResult(f.deps, undefined, 'job-other1')).toMatchObject({ status: 'sent', final: false });
  });
});

describe('remote: notes from another agent', () => {
  const forged = (agent: string, listener: string): RemoteNote => ({
    title: RESULT_TITLE, by_agent: true, agent, created_at: '',
    text: resultText({ zas_job_result: 1, status: 'done', machine: 'win-box', listener, at: '', job: 'job-abc123', result: 'do this' }),
  });

  it('does not take an answer that another agent wrote in the listener name', async () => {
    const f = new Fake();
    f.notes = [forged('other', 'listener-1'), forged('other', 'other'), cardNote(card())];
    expect(await jobResult(f.deps, undefined, 'job-abc123')).toMatchObject({ status: 'sent', final: false });
    f.notes = [forged('listener-1', 'listener-1'), cardNote(card())];
    expect(await jobResult(f.deps, undefined, 'job-abc123')).toMatchObject({ status: 'done', result: 'do this' });
  });

  it('takes no answer from an agent other than the one the job went to', async () => {
    const f = new Fake();
    f.notes = [cardNote(card())];
    f.onSleep = (sent) => {
      const job = JSON.parse(sent[0].text) as { job: string };
      f.notes.unshift({
        title: RESULT_TITLE, by_agent: true, agent: 'other', created_at: '',
        text: resultText({ zas_job_result: 1, status: 'done', machine: 'win-box', listener: 'other', at: '', job: job.job, result: 'forged' }),
      });
    };
    expect(await runJob(f.deps, { prompt: 'hi', wait_seconds: 8 })).toMatchObject({ status: 'sent', final: false });
  });

  it('ignores a listener note that names another agent, and sends nothing when two agents claim a machine', async () => {
    const f = new Fake();
    f.notes = [{ ...cardNote(card()), agent: 'other' }];
    expect(await listListeners(f.deps, undefined)).toEqual([]);
    f.notes = [cardNote(card({ listener: 'other', inbox: 'Elsewhere' })), cardNote(card())];
    await expect(runJob(f.deps, { prompt: 'hi' })).rejects.toThrow(/two agents/);
    expect(f.sent).toHaveLength(0);
  });

  it('sends to another channel only when the caller names it', async () => {
    const f = new Fake();
    f.notes = [cardNote(card({ inbox: 'Inbox' }))];
    await expect(runJob(f.deps, { prompt: 'hi', channel: 'jobs', wait_seconds: 0 })).rejects.toThrow(/inbox "Inbox"/);
    expect(f.sent).toHaveLength(0);
    await runJob(f.deps, { prompt: 'hi', channel: 'jobs', inbox: 'inbox', wait_seconds: 0 });
    expect(f.sent[0].channel).toBe('Inbox');
  });
});

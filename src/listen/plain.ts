// A job in plain words. A person, or a chat assistant that can only send a
// note, writes "@job demo: run the tests" and the listener builds the same Job
// a JSON note would carry. Fixed rules read the text, never a model, so the
// same note always gives the same job. The job then passes every check a JSON
// job passes: nothing here widens what an issuer may do.
import { isWriteMode, type ListenConfig, type Scope } from './config.js';
import { PROMPT_MAX_BYTES, PROVIDERS, type Job, type Provider } from './job.js';
import type { ListenState } from './state.js';

/** The address that every listener on the channel answers to. */
export const ANY_TARGET = 'job';

const ADDRESS_RE = /^@([A-Za-z0-9][A-Za-z0-9_.-]{0,63})(?=[\s:,]|$)[:,]?[ \t]*/;
const CONTINUE_WORDS = new Set(['continue', 'resume', 'continuar', 'seguir']);
const HELP_WORDS = new Set(['', 'help', '?', 'ayuda', 'ajuda']);
const HEADER_MAX_WORDS = 4;

export interface Address {
  /** The name after "@", or null when the text has no address. */
  target: string | null;
  rest: string;
}

export function splitAddress(text: string): Address {
  const trimmed = text.trim();
  const m = ADDRESS_RE.exec(trimmed);
  if (!m) return { target: null, rest: trimmed };
  return { target: m[1], rest: trimmed.slice(m[0].length).trim() };
}

/** Whether an address names this listener: "@job", or its machine name in
 *  any capitals. */
export function addressedHere(target: string, machine: string): boolean {
  const t = target.toLowerCase();
  return t === ANY_TARGET || t === machine.toLowerCase();
}

export type PlainOutcome =
  | { kind: 'help' }
  | { kind: 'refuse'; reason: string }
  | { kind: 'job'; job: Job };

export interface PlainInput {
  /** The text after the address. */
  rest: string;
  rowId: string;
  issuerId: string;
  scope: Scope;
  config: ListenConfig;
  state: ListenState;
  /** When the job stops being valid, in milliseconds. */
  deadline: number;
}

/** The id a plain job gets: the row id is unique, so the job id is too. */
export function plainJobId(rowId: string): string {
  return `note-${rowId.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 58)}`;
}

function pickProvider(input: PlainInput, projectName: string): Provider {
  const project = input.config.projects[projectName];
  const usable = PROVIDERS.filter((p) => input.scope.providers.includes(p)
    && input.config.providers[p] && project && (p === 'claude' ? project.claude : project.codex));
  // A provider this issuer may not use in write mode comes last: the job
  // would only be refused.
  const allowed = usable.filter((p) => input.scope.allow_write || !isWriteMode(project!, p));
  return allowed[0] ?? usable[0] ?? 'claude';
}

/** Builds the job a plain note asks for. The header before the first colon
 *  counts only when every word in it is known (a project, a provider or
 *  "continue"); any other text before a colon is part of the task. */
export function plainJob(input: PlainInput): PlainOutcome {
  const { rest, config, scope, state } = input;
  if (HELP_WORDS.has(rest.toLowerCase())) return { kind: 'help' };

  const projectNames = Object.keys(config.projects);
  const projectOf = (word: string): string | undefined =>
    projectNames.find((name) => name.toLowerCase() === word.toLowerCase());

  let project: string | undefined;
  let provider: Provider | undefined;
  let resume = false;
  let task = rest;
  const firstLine = rest.split('\n', 1)[0];
  const colon = firstLine.indexOf(':');
  // With no colon, a note that is only header words ("@job continue") is a
  // header with no task, not a task of one word.
  const headerOnly = colon < 0 && !rest.includes('\n');
  if (colon > 0 || headerOnly) {
    const words = (headerOnly ? rest : firstLine.slice(0, colon)).trim().split(/\s+/);
    const kindOf = (w: string): 'continue' | 'provider' | 'project' | undefined => {
      const lower = w.toLowerCase();
      if (CONTINUE_WORDS.has(lower)) return 'continue';
      if ((PROVIDERS as readonly string[]).includes(lower)) return 'provider';
      return projectOf(w) !== undefined ? 'project' : undefined;
    };
    const kinds = words.map(kindOf);
    // Two projects or two providers do not say which one: the text is then
    // not a header.
    const once = (kind: string): boolean => kinds.filter((k) => k === kind).length <= 1;
    if (words.length <= HEADER_MAX_WORDS && kinds.every((k) => k !== undefined) && once('project') && once('provider')) {
      words.forEach((w, i) => {
        if (kinds[i] === 'continue') resume = true;
        else if (kinds[i] === 'provider') provider = w.toLowerCase() as Provider;
        else project = projectOf(w);
      });
      task = headerOnly ? '' : rest.slice(colon + 1).trim();
    }
  }

  if (task === '' || task.includes('\0')) return { kind: 'refuse', reason: 'empty_task' };
  if (Buffer.byteLength(task, 'utf8') > PROMPT_MAX_BYTES) return { kind: 'refuse', reason: 'too_long' };

  const id = plainJobId(input.rowId);
  let conversation = id;
  if (resume) {
    const latest = Object.entries(state.conversations)
      .filter(([, c]) => c.issuer === input.issuerId && !c.lost
        && (project === undefined || c.project === project)
        && (provider === undefined || c.provider === provider))
      .sort((a, b) => b[1].last - a[1].last)[0];
    if (!latest) return { kind: 'refuse', reason: 'nothing_to_continue' };
    conversation = latest[0];
    project = latest[1].project;
    provider = latest[1].provider;
  } else if (project === undefined) {
    const mine = scope.projects.filter((name) => config.projects[name]);
    if (mine.length !== 1) return { kind: 'refuse', reason: mine.length === 0 ? 'not_for_issuer' : 'project_needed' };
    project = mine[0];
  }

  return {
    kind: 'job',
    job: {
      zas_job: 1,
      op: resume ? 'resume' : 'new',
      job: id,
      workflow: 'note',
      machine: config.machine,
      provider: provider ?? pickProvider(input, project!),
      project: project!,
      conversation,
      prompt: task,
      expires_at: new Date(input.deadline).toISOString(),
    },
  };
}

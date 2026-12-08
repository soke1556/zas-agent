// The listener's local configuration: the only place that says what a job may
// do on this machine. It is trusted because only the person writes it, so the
// rules here are about catching mistakes and refusing settings that would give
// a remote issuer more than listen mode is meant to give.
import { createHash } from 'node:crypto';
import { isAbsolute, join, parse as parsePath } from 'node:path';
import { NAME_RE, OPS, PROVIDERS, type Op, type Provider } from './job.js';

export const CONFIG_FILE = 'listen.json';
export const STATE_FILE = 'listen-state.json';

export const CLAUDE_MODES = ['plan', 'default', 'acceptEdits'] as const;
export const CODEX_SANDBOXES = ['read-only', 'workspace-write'] as const;
export type ClaudeMode = typeof CLAUDE_MODES[number];
export type CodexSandbox = typeof CODEX_SANDBOXES[number];
/** Modes that let the CLI change files. A project that uses one needs
 *  `allow_write` on every issuer that may reach it. */
const WRITE_MODES = new Set<string>(['acceptEdits', 'workspace-write']);
/** Modes listen mode never passes: a remote issuer does not get full account
 *  access, whatever the config says. */
const REFUSED_MODES = new Set<string>(['bypassPermissions', 'danger-full-access']);

/** The form of an agent uid. `owner`, the issuer id of a person's own
 *  device, is too short to match, so the two can never be confused. */
export const AGENT_UID_RE = /^[A-Za-z0-9_-]{6,128}$/;
/** Names that must never become a key of the state's maps. */
const RESERVED_UIDS = new Set(['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', 'valueOf']);

/** Whether a uid may name an issuer. */
export function isAgentUid(value: unknown): value is string {
  return typeof value === 'string' && AGENT_UID_RE.test(value) && !RESERVED_UIDS.has(value);
}

/** An environment variable name a provider may receive. */
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export interface Scope {
  projects: string[];
  providers: Provider[];
  ops: Op[];
  allow_write: boolean;
}

export interface IssuerConfig extends Scope {
  agent_uid: string;
  label: string;
}

export interface OwnerDevices extends Scope {
  allowed: boolean;
}

/** One scope for every agent of the account that is not in `issuers`. The
 *  channel's own Send grants then say who may start a job. */
export interface AnyAgent extends Scope {
  allowed: boolean;
}

export interface ProjectConfig {
  path: string;
  /** The real path at start, symlinks and junctions resolved. */
  realPath: string;
  claude?: { permission_mode: ClaudeMode };
  codex?: { sandbox: CodexSandbox };
}

export interface ProviderConfig {
  command: string;
  /** `node` when the command is a script the listener runs with its own Node. */
  runner: 'native' | 'node';
  env: string[];
  /** Codex on Windows only: the sandbox that runs its commands. The user
   *  config that would name it is not loaded, so the listener names it. */
  windows_sandbox?: WindowsSandbox;
}

export const WINDOWS_SANDBOXES = ['unelevated', 'elevated'] as const;
export type WindowsSandbox = (typeof WINDOWS_SANDBOXES)[number];

export interface WebhookConfig {
  url: string;
  secret_env: string;
}

export interface ListenConfig {
  enabled: boolean;
  machine: string;
  inbox: string;
  results: string;
  /** Simple mode: the listener's agent may reach channels besides its two. */
  allow_other_channels: boolean;
  /** Simple mode: the inbox and the results may be one channel. */
  allow_single_channel: boolean;
  poll_seconds: number;
  max_concurrent: number;
  max_job_age_minutes: number;
  job_timeout_minutes: number;
  max_result_chars: number;
  max_jobs_per_hour: number;
  owner_devices: OwnerDevices;
  any_agent: AnyAgent;
  issuers: IssuerConfig[];
  projects: Record<string, ProjectConfig>;
  providers: Partial<Record<Provider, ProviderConfig>>;
  webhook?: WebhookConfig;
  /** The language of answers to plain jobs. Absent: this machine's own. */
  language?: 'en' | 'es' | 'pt';
}

export interface ConfigFs {
  platform: NodeJS.Platform;
  /** The real path, or null when the path does not exist. */
  realpath(path: string): string | null;
  kind(path: string): 'file' | 'dir' | 'other' | null;
}

export class ListenConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`listen.json has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
  }
}

export interface ParsedConfig {
  config: ListenConfig;
  warnings: string[];
  /** SHA-256 of the file's bytes, compared before each launch. */
  hash: string;
}

export function configHash(raw: string | Buffer): string {
  return createHash('sha256').update(raw).digest('hex');
}

const TOP_KEYS = new Set([
  'enabled', 'machine', 'inbox', 'results', 'allow_other_channels',
  'allow_single_channel', 'poll_seconds', 'max_concurrent',
  'max_job_age_minutes', 'job_timeout_minutes', 'max_result_chars',
  'max_jobs_per_hour', 'owner_devices', 'any_agent', 'issuers', 'projects', 'providers',
  'webhook', 'language',
]);

const NUMBERS: Array<[keyof ListenConfig, number, number, number]> = [
  ['poll_seconds', 5, 600, 15],
  ['max_concurrent', 1, 8, 2],
  ['max_job_age_minutes', 1, 1440, 60],
  ['job_timeout_minutes', 1, 240, 30],
  ['max_result_chars', 200, 30000, 4000],
  ['max_jobs_per_hour', 1, 600, 30],
];

export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function unknownKeys(o: Record<string, unknown>, allowed: string[], where: string, problems: string[]): void {
  for (const key of Object.keys(o)) {
    if (!allowed.includes(key)) problems.push(`${where}: unknown field "${key}"`);
  }
}

function stringList<T extends string>(
  value: unknown, where: string, problems: string[], allowed?: readonly T[], re?: RegExp,
): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) { problems.push(`${where} must be a list`); return []; }
  const out: T[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || (allowed && !allowed.includes(item as T)) || (re && !re.test(item))) {
      problems.push(`${where}: "${String(item)}" is not allowed`);
      continue;
    }
    out.push(item as T);
  }
  return out;
}

function scopeOf(o: Record<string, unknown>, where: string, problems: string[]): Scope {
  if (o.allow_write !== undefined && typeof o.allow_write !== 'boolean') {
    problems.push(`${where}.allow_write must be true or false`);
  }
  return {
    projects: stringList(o.projects, `${where}.projects`, problems, undefined, NAME_RE),
    providers: stringList(o.providers, `${where}.providers`, problems, PROVIDERS),
    ops: stringList(o.ops, `${where}.ops`, problems, OPS),
    allow_write: o.allow_write === true,
  };
}

function isRoot(path: string): boolean {
  return parsePath(path).root === path || parsePath(path).root.replace(/[\\/]$/, '') === path;
}

/** Hosts a webhook may use over plain http. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function parseConfig(raw: string, fs: ConfigFs): ParsedConfig {
  const problems: string[] = [];
  const warnings: string[] = [];
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new ListenConfigError(['the file is not valid JSON']); }
  if (!isObject(value)) throw new ListenConfigError(['the file must hold one JSON object']);
  const o = value;
  unknownKeys(o, [...TOP_KEYS], 'listen.json', problems);

  if (typeof o.enabled !== 'boolean') problems.push('enabled must be true or false');
  if (typeof o.machine !== 'string' || !NAME_RE.test(o.machine)) {
    problems.push('machine must be 1 to 64 letters, digits, ".", "_" or "-", starting with a letter or digit');
  }
  for (const key of ['inbox', 'results'] as const) {
    if (typeof o[key] !== 'string' || (o[key] as string).trim() === '') problems.push(`${key} must name a channel`);
  }

  const numbers: Record<string, number> = {};
  for (const [key, min, max, fallback] of NUMBERS) {
    const v = o[key];
    if (v === undefined) { numbers[key] = fallback; continue; }
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      problems.push(`${key} must be a whole number from ${min} to ${max}`);
      numbers[key] = fallback;
    } else numbers[key] = v;
  }

  // Projects first: issuer scopes are checked against them.
  const projects: Record<string, ProjectConfig> = {};
  if (!isObject(o.projects)) problems.push('projects must be an object');
  else {
    for (const [alias, entry] of Object.entries(o.projects)) {
      const where = `projects.${alias}`;
      if (!NAME_RE.test(alias)) { problems.push(`${where}: the alias is not a valid name`); continue; }
      if (!isObject(entry)) { problems.push(`${where} must be an object`); continue; }
      unknownKeys(entry, ['path', 'claude', 'codex'], where, problems);
      const path = entry.path;
      if (typeof path !== 'string' || !isAbsolute(path)) { problems.push(`${where}.path must be an absolute path`); continue; }
      const real = fs.realpath(path);
      if (real === null || fs.kind(real) !== 'dir') { problems.push(`${where}.path is not an existing folder`); continue; }
      if (isRoot(real)) { problems.push(`${where}.path must not be a drive or file-system root`); continue; }
      const project: ProjectConfig = { path, realPath: real };
      if (entry.claude !== undefined) {
        if (!isObject(entry.claude)) problems.push(`${where}.claude must be an object`);
        else {
          unknownKeys(entry.claude, ['permission_mode'], `${where}.claude`, problems);
          const mode = entry.claude.permission_mode ?? 'default';
          if (REFUSED_MODES.has(String(mode))) problems.push(`${where}.claude.permission_mode "${String(mode)}" gives full account access and is not allowed in listen mode`);
          else if (!CLAUDE_MODES.includes(mode as ClaudeMode)) problems.push(`${where}.claude.permission_mode must be one of ${CLAUDE_MODES.join(', ')}`);
          else project.claude = { permission_mode: mode as ClaudeMode };
        }
      }
      if (entry.codex !== undefined) {
        if (!isObject(entry.codex)) problems.push(`${where}.codex must be an object`);
        else {
          unknownKeys(entry.codex, ['sandbox'], `${where}.codex`, problems);
          const sandbox = entry.codex.sandbox ?? 'read-only';
          if (REFUSED_MODES.has(String(sandbox))) problems.push(`${where}.codex.sandbox "${String(sandbox)}" gives full account access and is not allowed in listen mode`);
          else if (!CODEX_SANDBOXES.includes(sandbox as CodexSandbox)) problems.push(`${where}.codex.sandbox must be one of ${CODEX_SANDBOXES.join(', ')}`);
          else project.codex = { sandbox: sandbox as CodexSandbox };
        }
      }
      if (!project.claude && !project.codex) warnings.push(`${where} has no provider, so no job can use it`);
      projects[alias] = project;
    }
  }

  const providers: Partial<Record<Provider, ProviderConfig>> = {};
  if (!isObject(o.providers)) problems.push('providers must be an object');
  else {
    unknownKeys(o.providers, [...PROVIDERS], 'providers', problems);
    for (const name of PROVIDERS) {
      const entry = o.providers[name];
      if (entry === undefined) continue;
      const where = `providers.${name}`;
      if (!isObject(entry)) { problems.push(`${where} must be an object`); continue; }
      unknownKeys(entry, name === 'codex' ? ['command', 'env', 'windows_sandbox'] : ['command', 'env'], where, problems);
      const command = entry.command;
      if (typeof command !== 'string' || !isAbsolute(command)) { problems.push(`${where}.command must be an absolute path`); continue; }
      const real = fs.realpath(command);
      if (real === null || fs.kind(real) !== 'file') { problems.push(`${where}.command is not an existing file`); continue; }
      const ext = parsePath(real).ext.toLowerCase();
      let runner: ProviderConfig['runner'];
      if (['.js', '.mjs', '.cjs'].includes(ext)) runner = 'node';
      else if (['.cmd', '.bat', '.ps1', '.vbs', '.wsf', '.com'].includes(ext)) {
        problems.push(`${where}.command is a ${ext} file, which needs a shell. Use the real program behind it (\`zas-agent listen init\` finds it).`);
        continue;
      } else if (fs.platform === 'win32' && ext !== '.exe') {
        problems.push(`${where}.command must be an .exe or a .js file on Windows`);
        continue;
      } else runner = 'native';
      const env = stringList<string>(entry.env, `${where}.env`, problems, undefined, ENV_NAME_RE)
        .filter((n) => {
          if (/^ZAS_/i.test(n)) { problems.push(`${where}.env: "${n}" is a Zas variable and is never passed`); return false; }
          return true;
        });
      let windowsSandbox: WindowsSandbox | undefined;
      if (name === 'codex') {
        const chosen = entry.windows_sandbox;
        if (chosen !== undefined && !WINDOWS_SANDBOXES.includes(chosen as WindowsSandbox)) {
          problems.push(`${where}.windows_sandbox must be "unelevated" or "elevated"`);
        } else if (fs.platform === 'win32') windowsSandbox = (chosen as WindowsSandbox | undefined) ?? 'unelevated';
      }
      providers[name] = { command: real, runner, env, ...(windowsSandbox ? { windows_sandbox: windowsSandbox } : {}) };
    }
  }

  // The two simple-mode switches. Left out means off.
  const relax = { allow_other_channels: false, allow_single_channel: false };
  for (const key of ['allow_other_channels', 'allow_single_channel'] as const) {
    if (o[key] === undefined) continue;
    if (typeof o[key] !== 'boolean') problems.push(`${key} must be true or false`);
    else relax[key] = o[key] as boolean;
  }
  if (relax.allow_other_channels) {
    warnings.push('allow_other_channels is on: a job can read the keys of this agent, and with them every channel this agent can reach');
  }
  if (relax.allow_single_channel) {
    warnings.push('allow_single_channel is on: jobs and answers may share one channel, and this agent may send into the channel it takes jobs from');
  }

  const ownerRaw = o.owner_devices === undefined ? { allowed: false } : o.owner_devices;
  let owner_devices: OwnerDevices = { allowed: false, projects: [], providers: [], ops: [], allow_write: false };
  if (!isObject(ownerRaw)) problems.push('owner_devices must be an object');
  else {
    unknownKeys(ownerRaw, ['allowed', 'projects', 'providers', 'ops', 'allow_write'], 'owner_devices', problems);
    if (typeof ownerRaw.allowed !== 'boolean') problems.push('owner_devices.allowed must be true or false');
    owner_devices = { allowed: ownerRaw.allowed === true, ...scopeOf(ownerRaw, 'owner_devices', problems) };
    if (owner_devices.allowed) warnings.push('owner_devices.allowed is on: every device signed in to your account can start jobs (risk R6)');
  }

  // Left out means off, so a file written before 0.13.3 keeps its meaning.
  const anyRaw = o.any_agent === undefined ? { allowed: false } : o.any_agent;
  let any_agent: AnyAgent = { allowed: false, projects: [], providers: [], ops: [], allow_write: false };
  if (!isObject(anyRaw)) problems.push('any_agent must be an object');
  else {
    unknownKeys(anyRaw, ['allowed', 'projects', 'providers', 'ops', 'allow_write'], 'any_agent', problems);
    if (typeof anyRaw.allowed !== 'boolean') problems.push('any_agent.allowed must be true or false');
    any_agent = { allowed: anyRaw.allowed === true, ...scopeOf(anyRaw, 'any_agent', problems) };
    if (any_agent.allowed) {
      warnings.push('any_agent.allowed is on: every agent of your account that may send to the inbox can start jobs, also one you connect later (risk R10)');
      if (any_agent.allow_write) {
        warnings.push('any_agent.allow_write is on: each of those agents can start a job that changes files');
      }
    }
  }

  const issuers: IssuerConfig[] = [];
  if (!Array.isArray(o.issuers)) problems.push('issuers must be a list');
  else {
    const seen = new Set<string>();
    o.issuers.forEach((entry, i) => {
      const where = `issuers[${i}]`;
      if (!isObject(entry)) { problems.push(`${where} must be an object`); return; }
      unknownKeys(entry, ['agent_uid', 'label', 'projects', 'providers', 'ops', 'allow_write'], where, problems);
      if (!isAgentUid(entry.agent_uid)) {
        problems.push(`${where}.agent_uid is not a valid agent id`);
        return;
      }
      if (seen.has(entry.agent_uid)) { problems.push(`${where}: the same agent is listed twice`); return; }
      seen.add(entry.agent_uid);
      const label = typeof entry.label === 'string' ? entry.label.slice(0, 64) : entry.agent_uid;
      issuers.push({ agent_uid: entry.agent_uid, label, ...scopeOf(entry, where, problems) });
    });
  }

  for (const scope of [...issuers.map((s) => ({ s, where: `issuer ${s.label}` })), { s: owner_devices as Scope, where: 'owner_devices' }, { s: any_agent as Scope, where: 'any_agent' }]) {
    for (const p of scope.s.projects) {
      const project = projects[p];
      if (!project) { problems.push(`${scope.where} names project "${p}", which is not in projects`); continue; }
      const writes = isWriteMode(project, 'claude') || isWriteMode(project, 'codex');
      if (writes && !scope.s.allow_write) {
        warnings.push(`${scope.where} may not use the write modes of project "${p}" (no allow_write); its jobs there are refused`);
      }
    }
  }

  let webhook: WebhookConfig | undefined;
  if (o.webhook !== undefined) {
    if (!isObject(o.webhook)) problems.push('webhook must be an object');
    else {
      unknownKeys(o.webhook, ['url', 'secret_env'], 'webhook', problems);
      let url: URL | null = null;
      try { url = typeof o.webhook.url === 'string' ? new URL(o.webhook.url) : null; } catch { url = null; }
      if (!url) problems.push('webhook.url is not a URL');
      else if (url.username || url.password) problems.push('webhook.url must not hold a user name or password');
      else if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
        problems.push('webhook.url must use https (plain http only to localhost)');
      }
      if (typeof o.webhook.secret_env !== 'string' || !ENV_NAME_RE.test(o.webhook.secret_env)) {
        problems.push('webhook.secret_env must name an environment variable');
      }
      if (url && typeof o.webhook.secret_env === 'string') webhook = { url: url.toString(), secret_env: o.webhook.secret_env };
    }
  }

  if (o.language !== undefined && o.language !== 'en' && o.language !== 'es' && o.language !== 'pt') {
    problems.push('language must be "en", "es" or "pt"');
  }

  if (problems.length > 0) throw new ListenConfigError(problems);
  const config: ListenConfig = {
    enabled: o.enabled as boolean,
    machine: o.machine as string,
    inbox: (o.inbox as string).trim(),
    results: (o.results as string).trim(),
    ...relax,
    poll_seconds: numbers.poll_seconds,
    max_concurrent: numbers.max_concurrent,
    max_job_age_minutes: numbers.max_job_age_minutes,
    job_timeout_minutes: numbers.job_timeout_minutes,
    max_result_chars: numbers.max_result_chars,
    max_jobs_per_hour: numbers.max_jobs_per_hour,
    owner_devices,
    any_agent,
    issuers,
    projects,
    providers,
    ...(webhook ? { webhook } : {}),
    ...(o.language !== undefined ? { language: o.language as 'en' | 'es' | 'pt' } : {}),
  };
  return { config, warnings, hash: configHash(raw) };
}

/** Whether a project's mode for this provider changes files. */
export function isWriteMode(project: ProjectConfig, provider: Provider): boolean {
  if (provider === 'claude') return !!project.claude && WRITE_MODES.has(project.claude.permission_mode);
  return !!project.codex && WRITE_MODES.has(project.codex.sandbox);
}

export function configPath(dir: string): string {
  return join(dir, CONFIG_FILE);
}

/** What `listen init` writes: disabled, with no issuer, so it does nothing
 *  until the person fills it in. */
export function templateConfig(machine: string, commands: Partial<Record<Provider, string>>): string {
  const template = {
    enabled: false,
    machine,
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
    issuers: [],
    projects: {},
    providers: Object.fromEntries(
      Object.entries(commands).map(([name, command]) => [name, { command, env: [] }]),
    ),
  };
  return `${JSON.stringify(template, null, 2)}\n`;
}

// `zas-agent listen` and its subcommands. Listen mode is off until the person
// writes `enabled: true` into listen.json; nothing here turns it on.
//
//   listen          run in the foreground until stopped
//   listen init     write a disabled listen.json to fill in
//   listen check    read the config and the files it trusts, say what is wrong
//   listen status   what the last run left in the state file
//   listen stop     ask a running listener to stop
//   listen unblock  let jobs use blocked projects again, after a check by hand
//   listen example  show how to send a first job: plain words, an assistant, JSON
import { randomUUID } from 'node:crypto';
import {
  appendFileSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { ZasClient } from '../client.js';
import { ZasError } from '../errors.js';
import { agentHome, loadIdentity, profileDir } from '../identity.js';
import { checkPaths, type AclDeps, realAclDeps } from './acl.js';
import {
  configHash, configPath, isWriteMode, ListenConfigError, parseConfig, STATE_FILE, templateConfig,
  type ConfigFs, type ListenConfig,
} from './config.js';
import { realGuard } from './guard.js';
import { ServerZas, type RosterEntry } from './inbox.js';
import { NAME_RE, PROVIDERS, type Provider } from './job.js';
import { Listener, type LogFields } from './listener.js';
import { FolderLock, HEARTBEAT_MS, LockHeldError, readLock } from './lock.js';
import { claudeSettings, EMPTY_MCP, runProcess } from './runner.js';
import { emptyState, loadState, OPEN_PHASES, saveState, StateError, type BlockedProject, type ListenState } from './state.js';
import { sendWebhook } from './webhook.js';
import { detectLang, exampleLines, type Card } from './words.js';

export type ListenSub = 'run' | 'init' | 'check' | 'status' | 'stop' | 'unblock' | 'example';
export const LISTEN_SUBS: readonly ListenSub[] = ['run', 'init', 'check', 'status', 'stop', 'unblock', 'example'];

export const LOG_FILE = 'listen.log';
export const LOG_MAX_BYTES = 1024 * 1024;
export const STOP_FILE = 'listen.stop';
export const MAX_BACKOFF_MS = 5 * 60 * 1000;
export const RATE_LIMIT_MIN_MS = 60 * 1000;

export interface ListenPaths {
  dir: string;
  config: string;
  state: string;
  log: string;
  stop: string;
  lock: string;
  claudeMcp: string;
  claudeSettings: string;
}

export function listenPaths(profile: string): ListenPaths {
  const dir = profileDir(profile);
  return {
    dir,
    config: configPath(dir),
    state: join(dir, STATE_FILE),
    log: join(dir, LOG_FILE),
    stop: join(dir, STOP_FILE),
    lock: join(dir, 'listen.lock'),
    claudeMcp: join(dir, 'listen-claude-mcp.json'),
    claudeSettings: join(dir, 'listen-claude-settings.json'),
  };
}

export function machineLockPath(machine: string): string {
  return join(agentHome(), `listen-${machine}.lock`);
}

/** The wait before the next poll. Failures double it up to 5 minutes; a rate
 *  limit waits at least a minute. A tenth of jitter keeps many listeners from
 *  polling in step. */
export function nextDelay(
  failures: number, pollSeconds: number, error: unknown, random: () => number = Math.random,
): number {
  let ms = pollSeconds * 1000;
  if (failures > 0) ms = Math.min(MAX_BACKOFF_MS, ms * 2 ** failures);
  if (error instanceof ZasError) {
    if (error.code === 'rate_limited') ms = Math.max(ms, RATE_LIMIT_MIN_MS, error.retryAfterMs ?? 0);
  }
  return Math.round(ms * (0.9 + random() * 0.2));
}

export const realConfigFs: ConfigFs = {
  platform: process.platform,
  realpath: (path) => { try { return realpathSync.native(path); } catch { return null; } },
  kind: (path) => {
    try {
      const s = statSync(path);
      return s.isFile() ? 'file' : s.isDirectory() ? 'dir' : 'other';
    } catch { return null; }
  },
};

export interface FindFs {
  exists(path: string): boolean;
  read(path: string): string;
}

const realFindFs: FindFs = {
  exists: (path) => { try { return statSync(path).isFile(); } catch { return false; } },
  read: (path) => readFileSync(path, 'utf8'),
};

/** The program behind an npm shim: npm writes `"%dp0%\node_modules\...\x.js"`
 *  into a .cmd file, and listen mode never runs a .cmd (cmd.exe would parse the
 *  arguments). The last quoted target that is an .exe or a script wins. */
export function shimTarget(shimPath: string, text: string): string | null {
  let found: string | null = null;
  for (const match of text.matchAll(/"%~?dp0%?\\([^"%]+)"/gi)) {
    const rel = match[1];
    if (/\.(exe|js|mjs|cjs)$/i.test(rel)) found = join(dirname(shimPath), rel);
  }
  return found;
}

/** Where a command lives on PATH, as something listen mode may start. */
export function findCommand(
  name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform,
  fs: FindFs = realFindFs,
): string | null {
  const path = env.PATH ?? env.Path ?? '';
  const dirs = path.split(platform === 'win32' ? ';' : delimiter).filter(Boolean);
  for (const dir of dirs) {
    if (platform !== 'win32') {
      const candidate = join(dir, name);
      if (fs.exists(candidate)) return candidate;
      continue;
    }
    const exe = join(dir, `${name}.exe`);
    if (fs.exists(exe)) return exe;
    const cmd = join(dir, `${name}.cmd`);
    if (fs.exists(cmd)) {
      const target = shimTarget(cmd, fs.read(cmd));
      if (target && fs.exists(target)) return target;
    }
  }
  return null;
}

export function machineName(host = hostname()): string {
  const cleaned = host.replace(/[^A-Za-z0-9_.-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64);
  return NAME_RE.test(cleaned) ? cleaned : 'machine';
}

function loadConfig(paths: ListenPaths, fs: ConfigFs): { config: ListenConfig; warnings: string[]; hash: string } {
  let raw: string;
  try { raw = readFileSync(paths.config, 'utf8'); } catch {
    throw new ListenConfigError([`no config at ${paths.config}; run "zas-agent listen init" first`]);
  }
  return parseConfig(raw, fs);
}

function currentHash(path: string): string | null {
  try { return configHash(readFileSync(path)); } catch { return null; }
}

/** For a script inside node_modules: every folder from the outermost
 *  node_modules down to the script. Node loads the script's imports from
 *  these, so nobody else may add a file to any of them. */
export function packageFolders(script: string): string[] {
  const out: string[] = [];
  let top = -1;
  const chain: string[] = [];
  for (let dir = dirname(script); dirname(dir) !== dir; dir = dirname(dir)) {
    chain.push(dir);
    if (basename(dir).toLowerCase() === 'node_modules') top = chain.length;
  }
  for (let i = 0; i < top; i += 1) out.push(chain[i]);
  return out;
}

/** Every `node_modules` folder that exists beside a folder above the script.
 *  Node looks in each of them for an import the package does not hold, so
 *  each must be as closed as the package itself. */
export function outerModuleFolders(script: string): string[] {
  const out: string[] = [];
  for (let dir = dirname(script); ; dir = dirname(dir)) {
    const modules = join(dir, 'node_modules');
    if (basename(dir).toLowerCase() !== 'node_modules' && existsSync(modules)) out.push(modules);
    if (dirname(dir) === dir) break;
  }
  return out;
}

/** The paths the listener trusts and the ones it only warns about. */
export function trustedPaths(
  paths: ListenPaths, config: ListenConfig, nodePath: string = process.execPath,
): { trusted: string[]; shared: string[] } {
  const trusted = new Set([paths.dir, paths.config]);
  if (existsSync(paths.state)) trusted.add(paths.state);
  for (const p of PROVIDERS) {
    const provider = config.providers[p];
    if (!provider) continue;
    // The file and its folder: whoever may write the folder may swap the file.
    trusted.add(provider.command).add(dirname(provider.command));
    if (provider.runner === 'node') {
      trusted.add(nodePath).add(dirname(nodePath));
      for (const dir of packageFolders(provider.command)) trusted.add(dir);
      for (const dir of outerModuleFolders(provider.command)) trusted.add(dir);
    }
  }
  const shared = Object.values(config.projects).map((p) => p.realPath);
  return { trusted: [...trusted], shared };
}

function rotateLog(path: string): void {
  try {
    if (statSync(path).size < LOG_MAX_BYTES) return;
    renameSync(path, `${path}.1`);
  } catch { /* no log yet */ }
}

/** A log line: one JSON object. Fields never hold a prompt or a result. */
export function makeLogger(path: string, echo: (line: string) => void): (event: string, fields?: LogFields) => void {
  return (event, fields = {}) => {
    const line = JSON.stringify({ t: new Date().toISOString(), event, ...fields });
    echo(line);
    try {
      rotateLog(path);
      appendFileSync(path, `${line}\n`, { mode: 0o600 });
    } catch { /* the log is a courtesy */ }
  };
}

/** What `listen check` says about the agents in a channel (spec section 5). */
export function rosterReport(
  which: 'inbox' | 'results', roster: RosterEntry[], selfUid: string, config: ListenConfig,
): string[] {
  const listed = new Map(config.issuers.map((i) => [i.agent_uid, i.label]));
  const lines: string[] = [];
  for (const entry of roster) {
    const who = `${entry.name || entry.uid} (${entry.uid}) [${entry.kind || 'unknown'}] ${entry.status}${entry.send ? ', may send' : ''}`;
    if (entry.uid === selfUid) { lines.push(`${which}: ${who}: listener (you)`); continue; }
    const label = listed.get(entry.uid);
    if (which === 'results') {
      lines.push(`${which}: ${who}${label ? `: issuer ${label}, reads results` : ''}`);
      continue;
    }
    if (label === undefined && config.any_agent.allowed && entry.send && entry.status === 'active') {
      const name = entry.name || entry.uid;
      lines.push(`${which}: ${who}: can start jobs (any_agent)`);
      lines.push(`Warning: ${name} can start jobs because any_agent.allowed is on. Remove it from the inbox if it must not (R10).`);
      if (entry.kind === 'claude_code' || entry.kind === 'codex') {
        lines.push(`Warning: ${name} is a coding agent. A job it sends can come from content it read (R3).`);
      } else if (entry.kind !== '') {
        lines.push(`Note: ${name} may be a hosted connector. Then the Zas service holds its keys and can send jobs as it (R1a).`);
      }
      continue;
    }
    if (label === undefined) {
      lines.push(`${which}: ${who}: other writer, its notes are ignored`);
      if (entry.send && entry.status === 'active') {
        lines.push(`Warning: ${entry.name || entry.uid} may send to the inbox but is not an issuer. Remove it from the inbox (R1).`);
      }
      continue;
    }
    lines.push(`${which}: ${who}: trusted issuer ${label}`);
    if (entry.kind === 'claude_code' || entry.kind === 'codex') {
      lines.push(`Warning: issuer ${label} is a coding agent. A job it sends can come from content it read (R3).`);
    } else if (entry.kind !== '') {
      lines.push(`Note: issuer ${label} may be a hosted connector. Then the Zas service holds its keys and can send jobs as it (R1a).`);
    }
  }
  for (const [uid, label] of listed) {
    if (which === 'results' && !roster.some((e) => e.uid === uid && e.read && e.status === 'active')) {
      lines.push(`Warning: issuer ${label} is not in the results channel with read access, so it cannot read the answers.`);
    }
  }
  return lines;
}

const BLOCK_REASONS: Record<BlockedProject['why'], string> = {
  late_change: 'a guarded file changed after the job ended',
  interrupted: 'the listener stopped before it could check the guarded files',
  not_restored: 'the guard could not scan or put back every guarded file',
};

/** Blocked projects, for `status` and `run`. */
export function blockedLines(state: ListenState): string[] {
  const lines = Object.entries(state.blocked).map(([path, b]) =>
    `Blocked: project ${b.project} (${path}) since ${new Date(b.at).toISOString()} after job ${b.job} (${BLOCK_REASONS[b.why] ?? BLOCK_REASONS.not_restored}).`);
  if (lines.length) {
    lines.push('No job uses a blocked project. Check its agent files, .git folders and editor settings by hand,');
    lines.push('then stop the listener and run "zas-agent listen unblock".');
  }
  return lines;
}

export interface ListenCliDeps {
  log: (line: string) => void;
  configFs?: ConfigFs;
  aclDeps?: AclDeps;
  env?: NodeJS.ProcessEnv;
  /** This package's version, for the listener's own note. */
  version?: string;
}

function channelNames(config: ListenConfig) {
  return {
    inbox: config.inbox,
    results: config.results,
    allow_other_channels: config.allow_other_channels,
    allow_single_channel: config.allow_single_channel,
  };
}

export async function runListen(sub: ListenSub, profile: string, deps: ListenCliDeps): Promise<number> {
  const { log } = deps;
  const fs = deps.configFs ?? realConfigFs;
  const acl = deps.aclDeps ?? realAclDeps;
  const env = deps.env ?? process.env;
  const paths = listenPaths(profile);

  if (sub === 'init') {
    if (!loadIdentity(profile)) { log(`Profile "${profile}" is not paired. Run "zas-agent pair --profile ${profile}" first.`); return 1; }
    const commands: Partial<Record<Provider, string>> = {};
    const claude = findCommand('claude', env);
    const codex = findCommand('codex', env);
    if (claude) commands.claude = claude;
    if (codex) commands.codex = codex;
    // "wx" fails when the file is there, so no check before the write can go stale.
    try {
      writeFileSync(paths.config, templateConfig(machineName(), commands), { mode: 0o600, flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      log(`${paths.config} already exists. Edit it by hand.`);
      return 1;
    }
    log(`Wrote ${paths.config}. It is disabled.`);
    log('Fill in issuers, projects and channels, set "enabled": true, then run "zas-agent listen check".');
    log('To see how to send a first job (plain words, an assistant, or JSON), run "zas-agent listen example".');
    if (!claude) log('Claude Code was not found on PATH; add providers.claude.command by hand if you want it.');
    if (!codex) log('Codex was not found on PATH; add providers.codex.command by hand if you want it.');
    return 0;
  }

  if (sub === 'example') {
    // Works before the config is valid: a first look at the feature must not
    // need a finished setup. The names come from the config when it reads.
    let card: Card = {
      zas_listener: 1, machine: machineName(), listener: '', version: deps.version ?? '', at: '',
      inbox: 'Jobs', results: 'Job results',
      projects: { demo: { providers: ['claude'], writes: false } },
      accepts: { owner_devices: true, any_agent: true, issuers: 0 },
    };
    try {
      const { config } = loadConfig(paths, fs);
      card = {
        ...card,
        machine: config.machine, inbox: config.inbox, results: config.results,
        projects: Object.fromEntries(Object.entries(config.projects).map(([name, p]) => [name, {
          providers: PROVIDERS.filter((provider) => config.providers[provider] && (provider === 'claude' ? p.claude : p.codex)),
          writes: isWriteMode(p, 'claude') || isWriteMode(p, 'codex'),
        }])),
        accepts: { owner_devices: config.owner_devices.allowed, any_agent: config.any_agent.allowed, issuers: config.issuers.length },
      };
    } catch {
      log('No valid listen.json yet: these samples use placeholder names. Run "zas-agent listen init" first.');
      log('');
    }
    for (const line of exampleLines(card, Date.now())) log(line);
    return 0;
  }

  if (sub === 'stop') {
    const owner = readLock(paths.lock);
    if (!owner) { log('No listener is running for this profile.'); return 0; }
    writeFileSync(paths.stop, String(Date.now()), { mode: 0o600 });
    log(`Asked listener (process ${owner.pid}) to stop. Running jobs end as "interrupted".`);
    return 0;
  }

  if (sub === 'status') {
    const owner = readLock(paths.lock);
    log(owner
      ? `Running: process ${owner.pid}, last heartbeat ${Math.round((Date.now() - owner.heartbeat) / 1000)} s ago.`
      : 'Not running.');
    let state: ListenState | null;
    try { state = loadState(paths.state); } catch (err) { log((err as Error).message); return 1; }
    if (!state) { log('No state yet.'); return 0; }
    const open = Object.entries(state.jobs).filter(([, j]) => OPEN_PHASES.has(j.phase));
    log(`Last poll: ${state.last_poll ? new Date(state.last_poll).toISOString() : 'never'}.`);
    log(`Open jobs: ${open.length}${open.length ? ` (${open.map(([id, j]) => `${id} ${j.phase}`).join(', ')})` : ''}.`);
    log(`Notes waiting to send: ${state.outbox.length}.`);
    log(`Conversations: ${Object.keys(state.conversations).length}.`);
    if (state.last_gap) log(`Last delivery gap: ${new Date(state.last_gap.from).toISOString()} to ${new Date(state.last_gap.to).toISOString()}.`);
    const ignored = Object.entries(state.ignored);
    if (ignored.length) log(`Ignored rows: ${ignored.map(([k, v]) => `${k} ${v}`).join(', ')}.`);
    for (const line of blockedLines(state)) log(line);
    return 0;
  }

  if (sub === 'unblock') {
    // Only while no listener runs: it holds the state in memory and would
    // write its own copy back.
    const lock = new FolderLock(paths.lock);
    try { lock.acquire(); } catch (err) {
      log(err instanceof LockHeldError ? 'Stop the listener first ("zas-agent listen stop").' : String(err));
      return 1;
    }
    try {
      let state: ListenState | null;
      try { state = loadState(paths.state); } catch (err) { log((err as Error).message); return 1; }
      const names = state ? Object.entries(state.blocked).map(([path, b]) => `${b.project} (${path})`) : [];
      if (!state || names.length === 0) { log('No project is blocked.'); return 0; }
      state.blocked = {};
      saveState(paths.state, state);
      log(`Unblocked: ${names.join(', ')}. Jobs may use these projects again.`);
      return 0;
    } finally { lock.release(); }
  }

  // check and run both read the config and the trusted files.
  let parsed: ReturnType<typeof loadConfig>;
  try { parsed = loadConfig(paths, fs); } catch (err) {
    log(err instanceof ListenConfigError ? err.message : `Cannot read the config: ${(err as Error).message}`);
    return 1;
  }
  const { config, warnings } = parsed;
  for (const w of warnings) log(`Warning: ${w}`);
  const codexIssuers = config.issuers.filter((i) => i.providers.includes('codex')).map((i) => i.label);
  if (config.owner_devices.allowed && config.owner_devices.providers.includes('codex')) codexIssuers.push('owner devices');
  if (config.any_agent.allowed && config.any_agent.providers.includes('codex')) codexIssuers.push('any agent');
  if (config.providers.codex && codexIssuers.length > 0) {
    log(`Warning: Codex jobs (from ${codexIssuers.join(', ')}) can read any file your account can read, even in read-only.`);
    log('That includes this profile folder, other Zas profiles and your keys. A job can send what it reads back in its result.');
  }
  const files = trustedPaths(paths, config);
  const report = checkPaths(files.trusted, files.shared, acl);
  for (const w of report.warn) log(`Warning: ${w}. A job could read or change what others put there.`);
  for (const r of report.refuse) log(`Refused: ${r}. Only your account may change it.`);
  const identity = loadIdentity(profile);
  if (!identity) { log(`Profile "${profile}" is not paired.`); return 1; }
  if (report.refuse.length > 0) return 1;

  if (sub === 'check') {
    log(`Config is valid. Machine "${config.machine}", inbox "${config.inbox}", results "${config.results}".`);
    log(`Listen mode is ${config.enabled ? 'ENABLED' : 'disabled'}.`);
    log(`Issuers: ${config.issuers.length ? config.issuers.map((i) => `${i.label} (${i.agent_uid})`).join(', ') : 'none'}; owner devices ${config.owner_devices.allowed ? 'allowed' : 'not allowed'}; any agent ${config.any_agent.allowed ? 'ALLOWED' : 'not allowed'}.`);
    const zas = new ServerZas(identity, new ZasClient(identity), profile, channelNames(config));
    try {
      const problems = await zas.checkChannels();
      if (problems.length) { for (const p of problems) log(`Channel problem: ${p}`); return 1; }
      log('Both channels pass the checks.');
      for (const line of rosterReport('inbox', await zas.roster('inbox'), identity.agent_uid, config)) log(line);
      for (const line of rosterReport('results', await zas.roster('results'), identity.agent_uid, config)) log(line);
      for (const [name, p] of Object.entries(config.projects)) {
        const modes = [p.claude && `Claude ${p.claude.permission_mode}`, p.codex && `Codex ${p.codex.sandbox}`].filter(Boolean).join(', ');
        const writes = isWriteMode(p, 'claude') || isWriteMode(p, 'codex');
        log(`Project ${name}: ${p.realPath} (${modes})${writes ? ': CAN CHANGE FILES' : ''}`);
      }
    } catch (err) {
      log(`Cannot check the channels: ${(err as Error).message}`);
      return 1;
    }
    return 0;
  }

  // run
  if (!config.enabled) { log('Listen mode is disabled in listen.json. Set "enabled": true to start.'); return 1; }
  let state: ListenState;
  try {
    state = loadState(paths.state) ?? emptyState(Date.now());
  } catch (err) {
    log(err instanceof StateError ? err.message : String(err));
    return 1;
  }

  const locks = [new FolderLock(paths.lock), new FolderLock(machineLockPath(config.machine))];
  const held: FolderLock[] = [];
  try {
    for (const lock of locks) { lock.acquire(); held.push(lock); }
  } catch (err) {
    for (const lock of held) lock.release();
    log(err instanceof LockHeldError ? `Cannot start: ${err.message}.` : String(err));
    return 1;
  }

  for (const line of blockedLines(state)) log(line);
  rmSync(paths.stop, { force: true });
  writeFileSync(paths.claudeMcp, EMPTY_MCP, { mode: 0o600 });
  writeFileSync(paths.claudeSettings, claudeSettings(), { mode: 0o600 });
  saveState(paths.state, state);

  const logger = makeLogger(paths.log, log);
  const zas = new ServerZas(identity, new ZasClient(identity), profile, channelNames(config));
  const listener = new Listener({
    config,
    configHash: parsed.hash,
    currentConfigHash: () => currentHash(paths.config),
    zas,
    state,
    save: (s) => saveState(paths.state, s),
    now: Date.now,
    log: logger,
    realpath: fs.realpath,
    run: runProcess,
    guard: realGuard,
    claudeFiles: { mcp: paths.claudeMcp, settings: paths.claudeSettings },
    nodePath: process.execPath,
    env,
    uuid: randomUUID,
    lang: config.language ?? detectLang(env, Intl.DateTimeFormat().resolvedOptions().locale),
    card: { version: deps.version ?? '' },
    ...(config.webhook ? { webhook: (payload: Record<string, unknown>) => sendWebhook(config.webhook!, payload, { env }) } : {}),
  });

  let stopping = false;
  let lockLost = false;
  const onSignal = (): void => { stopping = true; };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  // The heartbeat runs on its own timer, so a slow poll cannot make the lock
  // look stale to a second listener.
  const beat = setInterval(() => {
    if (!held.every((l) => l.beat())) { lockLost = true; stopping = true; }
  }, HEARTBEAT_MS);
  beat.unref();

  logger('started', { machine: config.machine, pid: process.pid });
  log(`Listening. To send a first job, write a note in the channel "${config.inbox}": @job say hello`);
  log('More samples: "zas-agent listen example".');
  try {
    listener.recover();
    let failures = 0;
    while (!stopping) {
      let error: unknown;
      try {
        await listener.tick();
        failures = 0;
      } catch (err) {
        error = err;
        failures += 1;
        logger('tick_failed', { failures, error: String((err as Error)?.message ?? err).slice(0, 160) });
        if (err instanceof StateError) { stopping = true; break; }
      }
      const wait = nextDelay(failures, config.poll_seconds, error);
      const until = Date.now() + wait;
      while (!stopping && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 1000));
        if (existsSync(paths.stop)) { stopping = true; break; }
      }
    }
  } finally {
    clearInterval(beat);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    logger('stopping', { lock_lost: lockLost });
    await listener.stop();
    await listener.flush().catch(() => {});
    if (!lockLost) for (const lock of held) lock.release();
    rmSync(paths.stop, { force: true });
    logger('stopped');
  }
  return lockLost ? 1 : 0;
}

export function isListenSub(value: string | undefined): value is ListenSub {
  return value !== undefined && (LISTEN_SUBS as readonly string[]).includes(value);
}

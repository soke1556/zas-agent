// Starting a coding CLI for one job. The prompt reaches the child on stdin and
// nowhere else; no shell ever sees an argument; the child gets an allowlisted
// environment and none of the person's own CLI setup (rules, hooks, MCP
// servers), because that setup was written for the person at the keyboard,
// not for a note from a remote issuer.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { CLAUDE_MODES, CODEX_SANDBOXES, WINDOWS_SANDBOXES, type ProjectConfig, type ProviderConfig } from './config.js';
import { GUARDED_DIRS, GUARDED_FILES, GUARDED_NAMES } from './guard.js';
import type { Op, Provider } from './job.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const STDOUT_MAX = 8 * 1024 * 1024;
const STDERR_KEEP = 4 * 1024;

/** Names a child may inherit. Matched without case, as Windows does. */
export const ENV_ALLOW = [
  'PATH', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'USER', 'USERNAME', 'LOGNAME', 'SHELL', 'CODEX_HOME',
];

export class LaunchError extends Error {}

export interface LaunchSpec {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

export interface LaunchInput {
  provider: Provider;
  op: Op;
  providerConfig: ProviderConfig;
  project: ProjectConfig;
  /** The real path checked just before launch. */
  cwd: string;
  /** Claude Code: the session id (chosen for `new`, saved for `resume`).
   *  Codex: the thread id, for `resume` only. */
  session?: string;
  /** Files the listener wrote for Claude Code. */
  claudeFiles?: { mcp: string; settings: string };
  jobId: string;
  sourceEnv: NodeJS.ProcessEnv;
  /** A variable never passed on, whatever the lists say. */
  secretEnv?: string;
  nodePath: string;
}

export function childEnv(
  source: NodeJS.ProcessEnv, extra: string[], jobId: string, secretEnv?: string,
): Record<string, string> {
  const wanted = new Set([...ENV_ALLOW, ...extra].map((n) => n.toLowerCase()));
  const secret = secretEnv?.toLowerCase();
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    const lower = name.toLowerCase();
    if (value === undefined || !wanted.has(lower) || lower === secret || lower.startsWith('zas_')) continue;
    env[name] = value;
  }
  env.ZAS_LISTEN_JOB = jobId;
  return env;
}

const CLAUDE_MODE_SET: ReadonlySet<string> = new Set(CLAUDE_MODES);
const CODEX_SANDBOX_SET: ReadonlySet<string> = new Set(CODEX_SANDBOXES);

function listenerFile(path: string | undefined): string {
  if (!path || !isAbsolute(path) || path.startsWith('-')) throw new LaunchError('bad listener file path');
  return path;
}

export function buildLaunch(input: LaunchInput): LaunchSpec {
  const { provider, op, providerConfig, project, session } = input;
  const args: string[] = [];
  if (provider === 'claude') {
    const mode = project.claude?.permission_mode;
    if (!mode || !CLAUDE_MODE_SET.has(mode)) throw new LaunchError('bad permission mode');
    if (!session || !UUID_RE.test(session)) throw new LaunchError('bad session id');
    const files = input.claudeFiles;
    args.push(
      '-p', '--output-format', 'json', '--permission-mode', mode,
      // The one value allowed to be empty: load no settings file at all.
      '--setting-sources', '',
      '--strict-mcp-config', '--mcp-config', listenerFile(files?.mcp),
      '--settings', listenerFile(files?.settings),
      op === 'new' ? '--session-id' : '--resume', session,
    );
  } else {
    const sandbox = project.codex?.sandbox;
    if (!sandbox || !CODEX_SANDBOX_SET.has(sandbox)) throw new LaunchError('bad sandbox');
    // `-s` belongs to `exec`: `exec resume` has no sandbox option of its own,
    // so the flag must come before `resume`.
    args.push('exec', '-s', sandbox);
    // On Windows the sandbox itself is named in the user config, which the
    // listener does not load. With none named, Codex refuses every command.
    const windows = providerConfig.windows_sandbox;
    if (windows !== undefined) {
      if (!WINDOWS_SANDBOXES.includes(windows)) throw new LaunchError('bad Windows sandbox');
      args.push('-c', `windows.sandbox="${windows}"`);
    }
    if (op === 'resume') {
      if (!session || !UUID_RE.test(session)) throw new LaunchError('bad thread id');
      args.push('resume', session);
    } else if (session !== undefined) throw new LaunchError('a new Codex job has no thread id');
    // The project list in listen.json is the trust list; the user config that
    // holds Codex's own is ignored, so its git-repo check is skipped.
    args.push('--json', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-');
  }
  for (const arg of args) {
    if (arg.includes('\0') || /[\r\n]/.test(arg)) throw new LaunchError('bad argument');
  }
  const file = providerConfig.runner === 'node' ? input.nodePath : providerConfig.command;
  const full = providerConfig.runner === 'node' ? [providerConfig.command, ...args] : args;
  return {
    file,
    args: full,
    cwd: input.cwd,
    env: childEnv(input.sourceEnv, providerConfig.env, input.jobId, input.secretEnv),
  };
}

/** The deny rules Claude Code gets on every run: files that would raise what a
 *  later run, or the person's own terminal, does. Built from the guard's own
 *  lists, so the rules and the restore cover the same files. */
export function claudeSettings(): string {
  const paths = [
    ...GUARDED_FILES,
    ...GUARDED_DIRS.map((d) => `${d}/**`),
    ...[...GUARDED_NAMES].map((n) => `**/${n}`),
    '.git/**', '**/.git', '**/.git/**',
  ];
  const deny = paths.flatMap((p) => [`Edit(${p})`, `Write(${p})`]);
  return `${JSON.stringify({ permissions: { deny }, disableAllHooks: true }, null, 2)}\n`;
}

export const EMPTY_MCP = '{"mcpServers":{}}\n';

export interface RunOutcome {
  code: number | null;
  timedOut: boolean;
  killed: boolean;
  overflow: boolean;
  stdout: string;
  stderrTail: string;
  spawnError?: string;
}

export type SpawnFn = (file: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface RunOptions {
  timeoutMs: number;
  /** Each stdout line as it arrives (Codex prints JSONL). */
  onLine?: (line: string) => void;
  onStart?: (pid: number | undefined) => void;
  /** Aborting kills the process tree (stop request, lost grant). */
  signal?: AbortSignal;
  spawn?: SpawnFn;
  killTree?: (child: ChildProcess) => void;
  maxStdout?: number;
}

/** A Windows tool by its full path, so a file of the same name in the current
 *  folder or on PATH is never run in its place. */
export function systemTool(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot ?? env.windir ?? 'C:\\Windows';
  return join(isAbsolute(root) ? root : 'C:\\Windows', 'System32', name);
}

export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const killer = nodeSpawn(systemTool('taskkill.exe'), ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true });
    killer.on('error', () => { try { child.kill('SIGKILL'); } catch { /* gone */ } });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  }
}

export function runProcess(spec: LaunchSpec, prompt: string, options: RunOptions): Promise<RunOutcome> {
  const spawnFn = options.spawn ?? nodeSpawn;
  const kill = options.killTree ?? killTree;
  const max = options.maxStdout ?? STDOUT_MAX;
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnFn(spec.file, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        shell: false,
        windowsHide: true,
        // Its own process group on macOS and Linux, so the timeout kills the tree.
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: null, timedOut: false, killed: false, overflow: false, stdout: '', stderrTail: '', spawnError: (err as Error).message });
      return;
    }
    let stdout = '';
    let pending = '';
    let stderrTail = '';
    let timedOut = false;
    let killed = false;
    let overflow = false;
    let done = false;
    const finish = (outcome: Partial<RunOutcome>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({ code: null, timedOut, killed, overflow, stdout, stderrTail, ...outcome });
    };
    const stop = () => { if (!done) kill(child); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs);
    const onAbort = () => { killed = true; stop(); };
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort);

    child.on('error', (err) => finish({ spawnError: err.message }));
    child.on('spawn', () => options.onStart?.(child.pid));
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (overflow) return;
      if (stdout.length + chunk.length > max) { overflow = true; stop(); return; }
      stdout += chunk;
      if (options.onLine) {
        pending += chunk;
        let at: number;
        while ((at = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, at).trim();
          pending = pending.slice(at + 1);
          if (line) options.onLine(line);
        }
      }
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-STDERR_KEEP);
    });
    child.on('close', (code) => {
      // On macOS and Linux the job had its own process group: end whatever
      // it left running, so nothing outlives the job and changes files later.
      if (process.platform !== 'win32' && child.pid !== undefined && !options.spawn) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the group is gone */ }
      }
      finish({ code });
    });
    child.stdin?.on('error', () => { /* the child closed stdin early; its exit code says why */ });
    child.stdin?.end(prompt, 'utf8');
  });
}

export interface ParsedOutput {
  ok: boolean;
  text: string;
  denied: string[];
  /** What the CLI itself said about a failure: one line, cut short. */
  error?: string;
}

export const ERROR_DETAIL_MAX = 300;

/** One short line of printable text, or undefined when nothing is left. */
export function errorLine(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const line = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!line) return undefined;
  const chars = [...line];
  return chars.length > ERROR_DETAIL_MAX ? `${chars.slice(0, ERROR_DETAIL_MAX).join('')}…` : line;
}

/** Claude Code's `--output-format json`: one object at the end. */
export function parseClaudeOutput(stdout: string): ParsedOutput | null {
  const trimmed = stdout.trim();
  const start = trimmed.lastIndexOf('\n{');
  const candidate = start >= 0 ? trimmed.slice(start + 1) : trimmed;
  let value: unknown;
  try { value = JSON.parse(candidate); } catch { return null; }
  if (!value || typeof value !== 'object') return null;
  const o = value as Record<string, unknown>;
  const denied = Array.isArray(o.permission_denials)
    ? [...new Set(o.permission_denials
      .map((d) => (d && typeof d === 'object' ? (d as Record<string, unknown>).tool_name : undefined))
      .filter((n): n is string => typeof n === 'string')
      .map((n) => n.slice(0, 64)))].slice(0, 20)
    : [];
  const ok = o.is_error !== true && o.type === 'result';
  const error = ok ? undefined : errorLine(o.result);
  return {
    ok,
    text: typeof o.result === 'string' ? o.result : '',
    denied,
    ...(error ? { error } : {}),
  };
}

/** The thread id in the first line of Codex JSONL, or null. Only a top-level
 *  `thread.started` with a well-formed id counts. */
export function codexThreadId(line: string): string | null {
  let value: unknown;
  try { value = JSON.parse(line); } catch { return null; }
  if (!value || typeof value !== 'object') return null;
  const o = value as Record<string, unknown>;
  if (o.type !== 'thread.started' || typeof o.thread_id !== 'string') return null;
  return UUID_RE.test(o.thread_id) ? o.thread_id : null;
}

/** Codex JSONL: the last agent message is the answer; a failed turn or an
 *  error event makes it a failure. */
export function parseCodexOutput(stdout: string): ParsedOutput | null {
  let text = '';
  let failed = false;
  let completed = false;
  let any = false;
  let error: string | undefined;
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let value: unknown;
    try { value = JSON.parse(trimmed); } catch { continue; }
    if (!value || typeof value !== 'object') continue;
    any = true;
    const o = value as Record<string, unknown>;
    if (o.type === 'item.completed' && o.item && typeof o.item === 'object') {
      const item = o.item as Record<string, unknown>;
      if (item.type === 'agent_message' && typeof item.text === 'string') text = item.text;
    } else if (o.type === 'turn.completed') completed = true;
    else if (o.type === 'turn.failed' || o.type === 'error') {
      failed = true;
      const inner = o.error && typeof o.error === 'object' ? (o.error as Record<string, unknown>).message : undefined;
      error = errorLine(o.message) ?? errorLine(inner) ?? error;
    }
  }
  if (!any) return null;
  const ok = completed && !failed;
  return { ok, text, denied: [], ...(!ok && error ? { error } : {}) };
}

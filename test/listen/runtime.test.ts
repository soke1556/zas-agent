import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArgs } from '../../src/cli.js';
import { checkPaths, foldersAbove, otherWriters, ownerOf, writableByOthers, type AclDeps } from '../../src/listen/acl.js';
import { findCommand, machineName, nextDelay, outerModuleFolders, packageFolders, shimTarget, trustedPaths } from '../../src/listen/cli.js';
import { FolderLock, LockHeldError, STALE_MS } from '../../src/listen/lock.js';
import { buildLaunch, claudeSettings, ERROR_DETAIL_MAX, errorLine, LaunchError, parseClaudeOutput, parseCodexOutput, runProcess, type LaunchInput } from '../../src/listen/runner.js';
import { emptyState, loadState, saveState, StateError, type WriteFs } from '../../src/listen/state.js';
import { sendWebhook, signWebhook } from '../../src/listen/webhook.js';
import { ZasError } from '../../src/errors.js';
import { baseConfig, abs, WIN } from './helpers.js';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'zas-listen-'));
  dirs.push(d);
  return d;
}
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

const SESSION = '00000000-0000-4000-8000-000000000001';

function input(over: Partial<LaunchInput> = {}): LaunchInput {
  const config = baseConfig();
  return {
    provider: 'claude',
    op: 'new',
    providerConfig: config.providers.claude!,
    project: config.projects.demo,
    cwd: config.projects.demo.realPath,
    session: SESSION,
    claudeFiles: { mcp: abs('p', 'mcp.json'), settings: abs('p', 's.json') },
    jobId: 'job-000001',
    sourceEnv: { PATH: 'x', Path: 'y', HOOK: 'secret', zas_token: 't', CODEX_HOME: 'c' },
    secretEnv: 'HOOK',
    nodePath: abs('node.exe'),
    ...over,
  };
}

describe('launch arguments', () => {
  it('builds the Claude command with no user setup', () => {
    const spec = buildLaunch(input());
    expect(spec.file).toBe(abs('bin', 'claude.exe'));
    expect(spec.args).toEqual([
      '-p', '--output-format', 'json', '--permission-mode', 'plan', '--setting-sources', '',
      '--strict-mcp-config', '--mcp-config', abs('p', 'mcp.json'), '--settings', abs('p', 's.json'),
      '--session-id', SESSION,
    ]);
    expect(Object.keys(spec.env).sort()).toEqual(['CODEX_HOME', 'PATH', 'Path', 'ZAS_LISTEN_JOB']);
  });

  it('refuses a session or thread id that is not a uuid', () => {
    expect(() => buildLaunch(input({ session: '--dangerously-skip-permissions' }))).toThrow(LaunchError);
    expect(() => buildLaunch(input({ provider: 'codex', op: 'resume', providerConfig: baseConfig().providers.codex!, session: '-x' }))).toThrow(LaunchError);
  });

  it('refuses a mode it does not know, whatever the config object says', () => {
    const project = { ...baseConfig().projects.demo, claude: { permission_mode: 'bypassPermissions' as never } };
    expect(() => buildLaunch(input({ project }))).toThrow(LaunchError);
  });
});

describe('Codex on Windows', () => {
  const codex = (over: Partial<LaunchInput> = {}) => input({
    provider: 'codex', session: undefined,
    providerConfig: { ...baseConfig().providers.codex!, windows_sandbox: 'unelevated' },
    ...over,
  });

  it('names the Windows sandbox, because the user config that holds it is not loaded', () => {
    expect(buildLaunch(codex()).args).toEqual([
      abs('bin', 'codex.js'), 'exec', '-s', 'read-only', '-c', 'windows.sandbox="unelevated"',
      '--json', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-',
    ]);
  });

  it('names it before `resume` too', () => {
    const args = buildLaunch(codex({ op: 'resume', session: SESSION })).args;
    expect(args.indexOf('-c')).toBeLessThan(args.indexOf('resume'));
  });

  it('refuses a sandbox name it does not know', () => {
    const providerConfig = { ...baseConfig().providers.codex!, windows_sandbox: 'none" x="y' as never };
    expect(() => buildLaunch(codex({ providerConfig }))).toThrow(LaunchError);
  });
});

describe('what the CLI said about a failure', () => {
  it('keeps the error text of Claude Code as one short line', () => {
    const out = JSON.stringify({ type: 'result', is_error: true, result: 'Failed to authenticate:\n  run `claude auth login`' });
    expect(parseClaudeOutput(out)?.error).toBe('Failed to authenticate: run `claude auth login`');
  });

  it('has no error text for a good answer', () => {
    const out = JSON.stringify({ type: 'result', is_error: false, result: 'fine' });
    expect(parseClaudeOutput(out)).toEqual({ ok: true, text: 'fine', denied: [] });
  });

  it('reads the error of Codex from an error event or a failed turn', () => {
    const lines = (...events: unknown[]) => events.map((e) => JSON.stringify(e)).join('\n');
    expect(parseCodexOutput(lines({ type: 'error', message: 'stream disconnected' }))?.error).toBe('stream disconnected');
    expect(parseCodexOutput(lines({ type: 'turn.failed', error: { message: 'usage limit reached' } }))?.error).toBe('usage limit reached');
    expect(parseCodexOutput(lines({ type: 'turn.completed' }))?.error).toBeUndefined();
  });

  it('cuts a long text and drops control characters', () => {
    expect([...errorLine('x'.repeat(1000))!].length).toBe(ERROR_DETAIL_MAX + 1);
    expect(errorLine('a\u0000b\u001b[31mc')).toBe('a b [31mc');
    expect(errorLine('  \n ')).toBeUndefined();
    expect(errorLine(42)).toBeUndefined();
  });
});

describe('running a process', () => {
  const node = process.execPath;

  it('gives the prompt on stdin only, byte for byte', async () => {
    const dir = tmp();
    const script = join(dir, 'echo.js');
    writeFileSync(script, "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>process.stdout.write(JSON.stringify({argv:process.argv.slice(2),s})));");
    const prompt = 'a "b" & c | d % e ^ f < g > h\nline 2\n`$(whoami)`';
    const out = await runProcess({ file: node, args: [script, 'x'], cwd: dir, env: { PATH: process.env.PATH ?? '' } }, prompt, { timeoutMs: 10_000 });
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual({ argv: ['x'], s: prompt });
  });

  it('kills a process that runs past the timeout', async () => {
    const dir = tmp();
    const script = join(dir, 'hang.js');
    writeFileSync(script, 'setInterval(()=>{},1000);');
    const started = Date.now();
    const out = await runProcess({ file: node, args: [script], cwd: dir, env: {} }, '', { timeoutMs: 300 });
    expect(out.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(8000);
  });

  it('stops when the abort signal fires', async () => {
    const dir = tmp();
    const script = join(dir, 'hang.js');
    writeFileSync(script, 'setInterval(()=>{},1000);');
    const abort = new AbortController();
    const run = runProcess({ file: node, args: [script], cwd: dir, env: {} }, '', { timeoutMs: 60_000, signal: abort.signal, onStart: () => setTimeout(() => abort.abort(), 100) });
    const out = await run;
    expect(out.killed).toBe(true);
  });

  it('reports a missing program as a spawn error', async () => {
    const out = await runProcess({ file: join(tmp(), 'nope.exe'), args: [], cwd: tmp(), env: {} }, '', { timeoutMs: 1000 });
    expect(out.spawnError).toBeTruthy();
  });

  it('stops reading at the output cap', async () => {
    const dir = tmp();
    const script = join(dir, 'flood.js');
    writeFileSync(script, "const b='x'.repeat(65536);function w(){while(process.stdout.write(b));process.stdout.once('drain',w)}w();");
    const out = await runProcess({ file: node, args: [script], cwd: dir, env: {} }, '', { timeoutMs: 10_000, maxStdout: 100_000 });
    expect(out.overflow).toBe(true);
  });
});

describe('state file', () => {
  it('stops on a corrupt file instead of starting over', () => {
    const dir = tmp();
    const path = join(dir, 's.json');
    writeFileSync(path, '{"v":1,');
    expect(() => loadState(path)).toThrow(StateError);
    writeFileSync(path, '{"v":9}');
    expect(() => loadState(path)).toThrow(StateError);
    expect(loadState(join(dir, 'missing.json'))).toBeNull();
  });

  it('saves and reads back, and waits out a briefly locked file', () => {
    const dir = tmp();
    const path = join(dir, 's.json');
    const state = emptyState(1000);
    saveState(path, state);
    expect(loadState(path)).toEqual(state);
    let fails = 2;
    const fs: WriteFs = {
      write: (p, d) => writeFileSync(p, d),
      rename: (from, to) => {
        if (fails-- > 0) throw Object.assign(new Error('busy'), { code: 'EPERM' });
        writeFileSync(to, readFileSync(from)); rmSync(from);
      },
      syncDir: () => {},
      sleep: () => {},
    };
    state.cursor = 5;
    saveState(path, state, fs);
    expect(loadState(path)?.cursor).toBe(5);
  });
});

describe('lock', () => {
  it('lets one holder in and refuses the second', () => {
    const dir = join(tmp(), 'l.lock');
    const a = new FolderLock(dir);
    a.acquire();
    expect(() => new FolderLock(dir).acquire()).toThrow(LockHeldError);
    expect(a.beat()).toBe(true);
    a.release();
    new FolderLock(dir).acquire();
  });

  it('takes over a stale lock, and the old holder learns it lost', () => {
    const dir = join(tmp(), 'l.lock');
    let now = 1_000_000;
    const a = new FolderLock(dir, () => now);
    a.acquire();
    now += STALE_MS + 1;
    const b = new FolderLock(dir, () => now);
    b.acquire();
    expect(a.beat()).toBe(false);
    expect(b.beat()).toBe(true);
  });

  it('takes over an empty lock folder left by a crash once it is old', () => {
    const dir = join(tmp(), 'l.lock');
    mkdirSync(dir);
    expect(() => new FolderLock(dir).acquire()).toThrow(LockHeldError);
    const old = new Date(Date.now() - 2 * STALE_MS);
    utimesSync(dir, old, old);
    new FolderLock(dir).acquire();
  });
});

describe('who may change trusted files', () => {
  it('finds every other writer in a DACL', () => {
    const me = 'S-1-12-1-1';
    expect(otherWriters('D:PAI(A;OICI;FA;;;S-1-12-1-1)(A;;FA;;;SY)(A;;FA;;;BA)', me)).toEqual([]);
    expect(otherWriters('D:AI(A;ID;FA;;;BA)(A;ID;0x1301bf;;;AU)(A;ID;0x1200a9;;;BU)', me)).toEqual(['AU']);
    expect(otherWriters('D:(A;OICIIO;FA;;;WD)', me)).toEqual([]); // inherit only
    expect(otherWriters('D:(D;;FA;;;WD)', me)).toEqual([]); // deny
    expect(otherWriters('D:(A;;FR;;;WD)', me)).toEqual([]);
    expect(otherWriters('D:(A;;ZZ;;;BU)', me)).toEqual(['BU']); // unknown right counts as write
    // One named account is "someone else" too, not only the broad groups.
    expect(otherWriters('D:(A;;FA;;;S-1-5-21-1-2-3-1002)', me)).toEqual(['S-1-5-21-1-2-3-1002']);
    // Object and conditional allow entries count.
    expect(otherWriters('D:(XA;;FW;;;WD;(@User.Title=="x"))(OA;;FW;;;AU)', me)).toEqual(['WD', 'AU']);
    // A sandboxed app of the same account is not another account.
    expect(otherWriters('D:(A;;FA;;;AC)(A;;FA;;;S-1-15-3-1024-1-2)(A;;FA;;;S-1-15-2-1)', me)).toEqual([]);
    // No access list at all is open to everyone.
    expect(otherWriters('D:NO_ACCESS_CONTROL', me)).toHaveLength(1);
    expect(otherWriters('', me)).toHaveLength(1);
  });

  it('trusts the folder of a provider command, and Node for a script', () => {
    const paths = { dir: '/p', config: '/p/listen.json', state: '/p/none.json' } as never;
    const config = { ...baseConfig(), providers: {
      claude: { command: '/opt/a/claude', runner: 'native', env: [] },
      codex: { command: '/opt/b/codex.js', runner: 'node', env: [] },
    } } as never;
    const { trusted } = trustedPaths(paths, config, '/usr/bin/node');
    for (const p of ['/opt/a/claude', '/opt/a', '/opt/b/codex.js', '/opt/b', '/usr/bin/node', '/usr/bin']) {
      expect(trusted, p).toContain(p);
    }
  });

  it('refuses a Windows file that another account owns', () => {
    const me = 'S-1-12-1-1';
    const win = (sddl: string): AclDeps => ({
      platform: 'win32', sddl: () => sddl, sid: () => me, stat: () => ({ mode: 0, uid: 0 }), uid: () => 0,
    });
    expect(ownerOf('O:S-1-12-1-1G:S-1-12-1-9D:(A;;FA;;;SY)')).toBe(me);
    expect(ownerOf('O:BAG:SYD:PAI(A;;FA;;;BA)')).toBe('BA');
    expect(ownerOf('D:(A;;FA;;;BA)')).toBeNull();
    expect(writableByOthers(abs('x'), win(`O:${me}G:SYD:(A;;FA;;;${me})`))).toBeNull();
    expect(writableByOthers(abs('x'), win('O:BAG:SYD:(A;;FA;;;SY)'))).toBeNull();
    // The owner may always change the access list, so a strange owner is a refusal,
    // and "Owner Rights" then names that owner.
    expect(writableByOthers(abs('x'), win(`O:S-1-5-21-1-2-3-1002G:SYD:(A;;FA;;;${me})(A;;FA;;;OW)`))).toMatch(/another account/);
    expect(writableByOthers(abs('x'), win(`O:${me}G:SYD:(A;;FA;;;OW)`))).toBeNull();
    // No owner in the answer: refuse.
    expect(writableByOthers(abs('x'), win(`D:(A;;FA;;;${me})`))).toMatch(/who owns/);
  });

  it('checks every folder above a trusted path for move rights only', () => {
    const me = 'S-1-12-1-1';
    const sddl: Record<string, string> = {
      [abs()]: 'O:S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464G:SYD:(A;;FA;;;BA)(A;;LC;;;AU)(A;OICIIO;SDGXGWGR;;;AU)',
      [abs('tools')]: `O:${me}G:SYD:(A;;FA;;;${me})(A;;0x1301bf;;;AU)`,
      [abs('tools', 'bin')]: `O:${me}G:SYD:(A;;FA;;;${me})`,
    };
    const deps: AclDeps = {
      platform: 'win32', sddl: (p) => sddl[p] ?? `O:${me}G:SYD:(A;;FA;;;${me})`, sid: () => me,
      stat: () => ({ mode: 0, uid: 0 }), uid: () => 0,
    };
    expect(foldersAbove([abs('tools', 'bin', 'x.exe'), abs('tools', 'bin')], deps)).toEqual([abs('tools'), abs()]);
    // Everyone may add a folder to the drive root; that moves nothing.
    expect(writableByOthers(abs(), deps, true)).toBeNull();
    const report = checkPaths([abs('tools', 'bin', 'x.exe'), abs('tools', 'bin')], [], deps);
    expect(report.refuse).toHaveLength(1);
    expect(report.refuse[0]).toContain('tools may be moved or replaced by AU');
  });

  it('trusts the package folders of a script in node_modules', () => {
    expect(packageFolders('/g/lib/node_modules/@scope/pkg/dist/cli.js')).toEqual([
      '/g/lib/node_modules/@scope/pkg/dist', '/g/lib/node_modules/@scope/pkg', '/g/lib/node_modules/@scope', '/g/lib/node_modules',
    ]);
    expect(packageFolders('/opt/b/codex.js')).toEqual([]);
    // A node_modules folder beside any folder above the script is trusted too.
    const top = mkdtempSync(join(tmpdir(), 'zas-mods-'));
    try {
      mkdirSync(join(top, 'node_modules'));
      mkdirSync(join(top, 'a', 'b'), { recursive: true });
      expect(outerModuleFolders(join(top, 'a', 'b', 'cli.js'))).toContain(join(top, 'node_modules'));
      expect(outerModuleFolders(join(top, 'a', 'b', 'cli.js'))).not.toContain(join(top, 'a', 'node_modules'));
    } finally { rmSync(top, { recursive: true, force: true }); }
  });

  it('checks mode bits and owner on POSIX', () => {
    const deps = (mode: number, uid = 501): AclDeps => ({
      platform: 'darwin', sddl: () => '', sid: () => '', stat: () => ({ mode, uid }), uid: () => 501,
    });
    expect(writableByOthers('/x', deps(0o100600))).toBeNull();
    expect(writableByOthers('/x', deps(0o100664))).toMatch(/group or other/);
    expect(writableByOthers('/x', deps(0o100600, 502))).toMatch(/another account/);
    // A folder above: a sticky one (/tmp) lets nobody move another's entry.
    expect(writableByOthers('/tmp', deps(0o41777, 0), true)).toBeNull();
    expect(writableByOthers('/srv', deps(0o40777, 0), true)).toMatch(/moved or replaced/);
  });
});

describe('webhook', () => {
  it('signs the timestamp and body, with a delivery id, and does not follow redirects', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const result = await sendWebhook(
      { url: 'https://hooks.example/x', secret_env: 'HOOK' },
      { job: 'job-1', status: 'done' },
      { env: { HOOK: 'k' }, now: () => 1_700_000_000_000, fetch: async (url, init) => { seen.push({ url, init }); return new Response(null, { status: 204 }); } },
    );
    expect(result).toBe('sent');
    const { init } = seen[0];
    const headers = init.headers as Record<string, string>;
    const body = String(init.body);
    expect(JSON.parse(body)).toMatchObject({ job: 'job-1', status: 'done', delivery: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(headers['X-Zas-Signature']).toBe(signWebhook('k', '1700000000', body));
    expect(headers['X-Zas-Signature']).toBe(`sha256=${createHmac('sha256', 'k').update(`1700000000.${body}`).digest('hex')}`);
    expect(init.redirect).toBe('manual');
  });

  it('makes no call without a secret and does not retry a redirect', async () => {
    let calls = 0;
    const fetch = async () => { calls += 1; return new Response(null, { status: 302 }); };
    expect(await sendWebhook({ url: 'https://h/x', secret_env: 'HOOK' }, {}, { env: {}, fetch })).toBe('no_secret');
    expect(calls).toBe(0);
    expect(await sendWebhook({ url: 'https://h/x', secret_env: 'HOOK' }, {}, { env: { HOOK: 'k' }, fetch, sleep: async () => {} })).toBe('failed_302');
    expect(calls).toBe(1);
  });
});

describe('listen command line', () => {
  it('parses listen and its subcommands', () => {
    expect(parseArgs(['listen'])).toMatchObject({ command: 'listen', listen: 'run' });
    expect(parseArgs(['listen', 'check', '--profile', 'codex'])).toMatchObject({ command: 'listen', listen: 'check', profile: 'codex' });
    expect(parseArgs(['listen', 'nuke'])).toMatchObject({ command: 'invalid' });
  });

  it('backs off on failure and waits at least a minute on a rate limit', () => {
    const mid = () => 0.5;
    expect(nextDelay(0, 15, undefined, mid)).toBe(15_000);
    expect(nextDelay(2, 15, new Error('x'), mid)).toBe(60_000);
    expect(nextDelay(10, 15, new Error('x'), mid)).toBe(300_000);
    expect(nextDelay(1, 15, new ZasError('rate_limited', 429), mid)).toBe(60_000);
  });

  it.skipIf(!WIN)('finds the real program behind an npm shim and never returns a .cmd', () => {
    const shim = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n';
    expect(shimTarget('C:\\npm\\codex.cmd', shim)).toBe(join('C:\\npm', 'node_modules\\@openai\\codex\\bin\\codex.js'));
    const files = new Map([
      [join('C:\\npm', 'codex.cmd'), shim],
      [join('C:\\npm', 'node_modules\\@openai\\codex\\bin\\codex.js'), ''],
    ]);
    const fs = { exists: (p: string) => files.has(p), read: (p: string) => files.get(p) ?? '' };
    expect(findCommand('codex', { PATH: 'C:\\npm' }, 'win32', fs)).toBe(join('C:\\npm', 'node_modules\\@openai\\codex\\bin\\codex.js'));
    expect(findCommand('claude', { PATH: 'C:\\npm' }, 'win32', fs)).toBeNull();
  });

  it('makes a machine name from the host name', () => {
    expect(machineName('DESKTOP-ABC 1')).toBe('DESKTOP-ABC-1');
    expect(machineName('---')).toBe('machine');
  });
});

describe('deny rules for Claude Code', () => {
  it('cover the guarded files, and name unblock in the unknown-command message', () => {
    const deny: string[] = JSON.parse(claudeSettings()).permissions.deny;
    const paths = [
      '.claude/**', '.mcp.json', 'CLAUDE.md', 'CLAUDE.local.md', '**/CLAUDE.md', '**/CLAUDE.local.md',
      'AGENTS.md', '**/AGENTS.md', '.codex/**', '.agents/**', '.git', '.git/**', '**/.git', '**/.git/**',
      '.gitmodules', '**/.gitmodules', '.gitattributes', '**/.gitattributes',
      '.vscode/**', '.idea/**', '.husky/**',
    ];
    expect([...deny].sort()).toEqual(paths.flatMap((p) => [`Edit(${p})`, `Write(${p})`]).sort());
    expect(parseArgs(['listen', 'nope']).message).toContain('init, check, status, stop, unblock');
  });
});

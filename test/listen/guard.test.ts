import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GuardError, guardLimits, restore, snapshot } from '../../src/listen/guard.js';
import { rosterReport } from '../../src/listen/cli.js';
import { layoutProblems, otherChannels } from '../../src/listen/inbox.js';
import { systemTool } from '../../src/listen/runner.js';
import { baseConfig, ISSUER, OTHER, SELF } from './helpers.js';

let root = '';
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });

function project(): string {
  root = mkdtempSync(join(tmpdir(), 'zas-guard-'));
  mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
  mkdirSync(join(root, 'src', 'deep'), { recursive: true });
  writeFileSync(join(root, '.git', 'config'), '[core]\n');
  writeFileSync(join(root, '.git', 'hooks', 'pre-commit.sample'), 'sample');
  writeFileSync(join(root, 'AGENTS.md'), 'rules');
  writeFileSync(join(root, 'src', 'deep', 'AGENTS.md'), 'sub rules');
  writeFileSync(join(root, 'src', 'app.ts'), 'code');
  return root;
}

describe('guard', () => {
  it('never writes a restore into a file that has a second name', () => {
    const r = project();
    const snap = snapshot(r);
    const outside = mkdtempSync(join(tmpdir(), 'zas-guard-out-'));
    try {
      const victim = join(outside, 'victim.txt');
      writeFileSync(victim, 'mine');
      rmSync(join(r, 'AGENTS.md'));
      linkSync(victim, join(r, 'AGENTS.md'));
      const report = restore(r, snap);
      expect(report.failed).toEqual([]);
      expect(report.changed).toContain('AGENTS.md');
      expect(readFileSync(join(r, 'AGENTS.md'), 'utf8')).toBe('rules');
      expect(readFileSync(victim, 'utf8')).toBe('mine');
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });

  it('snapshots the guarded files only', () => {
    const snap = snapshot(project());
    expect([...snap.keys()].sort()).toEqual(['.git/config', '.git/hooks/pre-commit.sample', 'AGENTS.md', 'src/deep/AGENTS.md']);
  });

  it('reports nothing when nothing guarded changed', () => {
    const r = project();
    const snap = snapshot(r);
    writeFileSync(join(r, 'src', 'app.ts'), 'new code');
    expect(restore(r, snap)).toEqual({ changed: [], failed: [] });
    expect(readFileSync(join(r, 'src', 'app.ts'), 'utf8')).toBe('new code');
  });

  it('puts back changed, removed and new guarded files', () => {
    const r = project();
    const snap = snapshot(r);
    writeFileSync(join(r, '.git', 'config'), '[core]\nhooksPath = evil\n');
    rmSync(join(r, 'AGENTS.md'));
    writeFileSync(join(r, '.git', 'hooks', 'pre-commit'), 'evil');
    mkdirSync(join(r, '.vscode'));
    writeFileSync(join(r, '.vscode', 'tasks.json'), '{}');
    writeFileSync(join(r, 'src', 'CLAUDE.md'), 'new rules');
    const report = restore(r, snap);
    expect(report.failed).toEqual([]);
    expect(report.changed).toEqual(['.git/config', '.git/hooks/pre-commit', '.vscode/tasks.json', 'AGENTS.md', 'src/CLAUDE.md']);
    expect(readFileSync(join(r, '.git', 'config'), 'utf8')).toBe('[core]\n');
    expect(readFileSync(join(r, 'AGENTS.md'), 'utf8')).toBe('rules');
    expect(existsSync(join(r, '.git', 'hooks', 'pre-commit'))).toBe(false);
    expect(existsSync(join(r, '.vscode', 'tasks.json'))).toBe(false);
    expect(existsSync(join(r, 'src', 'CLAUDE.md'))).toBe(false);
  });

  it('puts back a guarded file the job turned into a folder', () => {
    const r = project();
    const snap = snapshot(r);
    rmSync(join(r, 'AGENTS.md'));
    mkdirSync(join(r, 'AGENTS.md'));
    writeFileSync(join(r, 'AGENTS.md', 'x'), 'x');
    const report = restore(r, snap);
    expect(report.failed).toEqual([]);
    expect(readFileSync(join(r, 'AGENTS.md'), 'utf8')).toBe('rules');
  });

  it('removes a link put where .git was and never writes through it', () => {
    const r = project();
    const snap = snapshot(r);
    const outside = mkdtempSync(join(tmpdir(), 'zas-guard-out-'));
    try {
      writeFileSync(join(outside, 'config'), 'outside');
      rmSync(join(r, '.git'), { recursive: true });
      symlinkSync(outside, join(r, '.git'), 'junction');
      const report = restore(r, snap);
      expect(report.failed).toEqual([]);
      expect(report.changed).toContain('.git');
      expect(readFileSync(join(outside, 'config'), 'utf8')).toBe('outside');
      expect(lstatSync(join(r, '.git')).isDirectory()).toBe(true);
      expect(readFileSync(join(r, '.git', 'config'), 'utf8')).toBe('[core]\n');
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });

  it('refuses a project whose .git is a link', () => {
    const r = project();
    const outside = mkdtempSync(join(tmpdir(), 'zas-guard-out-'));
    try {
      rmSync(join(r, '.git'), { recursive: true });
      symlinkSync(outside, join(r, '.git'), 'junction');
      expect(() => snapshot(r)).toThrow(GuardError);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });

  it('guards nested repositories and a root .git file', () => {
    const r = project();
    mkdirSync(join(r, 'vendor', 'lib', '.git', 'hooks'), { recursive: true });
    writeFileSync(join(r, 'vendor', 'lib', '.git', 'config'), 'sub');
    const snap = snapshot(r);
    expect(snap.has('vendor/lib/.git/config')).toBe(true);
    writeFileSync(join(r, 'vendor', 'lib', '.git', 'hooks', 'post-checkout'), 'evil');
    mkdirSync(join(r, 'other'));
    writeFileSync(join(r, 'other', '.git'), 'gitdir: C:/elsewhere');
    writeFileSync(join(r, '.gitattributes'), '* filter=evil');
    const report = restore(r, snap);
    expect(report.changed).toEqual(['.gitattributes', 'other/.git', 'vendor/lib/.git/hooks/post-checkout']);
    expect(existsSync(join(r, 'other', '.git'))).toBe(false);
  });

  it('guards git info, worktrees and per-worktree config, also in nested repositories', () => {
    const r = project();
    mkdirSync(join(r, 'vendor', 'lib', '.git'), { recursive: true });
    const snap = snapshot(r);
    mkdirSync(join(r, '.git', 'info'));
    writeFileSync(join(r, '.git', 'info', 'attributes'), '* filter=evil');
    writeFileSync(join(r, '.git', 'config.worktree'), '[core]\nfsmonitor = evil\n');
    mkdirSync(join(r, 'vendor', 'lib', '.git', 'worktrees', 'w'), { recursive: true });
    writeFileSync(join(r, 'vendor', 'lib', '.git', 'worktrees', 'w', 'config.worktree'), 'evil');
    writeFileSync(join(r, 'vendor', 'lib', '.git', 'commondir'), '../../elsewhere');
    writeFileSync(join(r, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    const report = restore(r, snap);
    expect(report.changed).toEqual([
      '.git/config.worktree', '.git/info/attributes',
      'vendor/lib/.git/commondir', 'vendor/lib/.git/worktrees/w/config.worktree',
    ]);
    // Ordinary git state is not guarded.
    expect(existsSync(join(r, '.git', 'HEAD'))).toBe(true);
  });

  it('guards submodule git folders under .git/modules, not their objects', () => {
    const r = project();
    const mod = join(r, '.git', 'modules', 'libs', 'a');
    mkdirSync(join(mod, 'hooks'), { recursive: true });
    mkdirSync(join(mod, 'objects', 'ab'), { recursive: true });
    writeFileSync(join(mod, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(mod, 'config'), '[core]\n');
    writeFileSync(join(mod, 'objects', 'ab', 'cdef'), 'blob');
    const snap = snapshot(r);
    expect(snap.has('.git/modules/libs/a/config')).toBe(true);
    expect(snap.has('.git/modules/libs/a/objects/ab/cdef')).toBe(false);
    writeFileSync(join(mod, 'config'), '[core]\nfsmonitor = evil\n');
    writeFileSync(join(mod, 'hooks', 'post-checkout'), 'evil');
    writeFileSync(join(mod, 'objects', 'ab', 'new'), 'blob');
    const report = restore(r, snap);
    expect(report.changed).toEqual(['.git/modules/libs/a/config', '.git/modules/libs/a/hooks/post-checkout']);
    expect(readFileSync(join(mod, 'config'), 'utf8')).toBe('[core]\n');
    expect(existsSync(join(mod, 'objects', 'ab', 'new'))).toBe(true);
  });

  it('finds a submodule git folder inside another one, and a HEAD does not hide files', () => {
    const r = project();
    const a = join(r, '.git', 'modules', 'a');
    mkdirSync(join(a, 'refs', 'heads'), { recursive: true });
    writeFileSync(join(a, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(a, 'refs', 'heads', 'main'), 'abc');
    const snap = snapshot(r);
    // A submodule named a/b lives inside the git folder of a.
    mkdirSync(join(a, 'b'));
    writeFileSync(join(a, 'b', 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(a, 'b', 'config'), '[core]\nfsmonitor = evil\n');
    // A planted HEAD in a plain name folder does not stop the walk.
    mkdirSync(join(r, '.git', 'modules', 'x', 'y'), { recursive: true });
    writeFileSync(join(r, '.git', 'modules', 'x', 'stray'), 'evil');
    writeFileSync(join(a, 'refs', 'heads', 'main'), 'def');
    const report = restore(r, snap);
    expect(report.changed).toEqual(['.git/modules/a/b/config', '.git/modules/x/stray']);
    expect(readFileSync(join(a, 'refs', 'heads', 'main'), 'utf8')).toBe('def');
  });

  it('a HEAD planted in .git/modules does not hide a submodule named objects', () => {
    const r = project();
    mkdirSync(join(r, '.git', 'modules'), { recursive: true });
    const snap = snapshot(r);
    writeFileSync(join(r, '.git', 'modules', 'HEAD'), 'ref: refs/heads/main\n');
    const sub = join(r, '.git', 'modules', 'objects');
    mkdirSync(sub);
    writeFileSync(join(sub, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(sub, 'config'), '[core]\nfsmonitor = evil\n');
    // And one inside a real submodule's object store.
    const a = join(r, '.git', 'modules', 'a');
    mkdirSync(join(a, 'objects', 'deep'), { recursive: true });
    writeFileSync(join(a, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(a, 'objects', 'deep', 'HEAD'), 'x');
    writeFileSync(join(a, 'objects', 'deep', 'config'), 'evil');
    const report = restore(r, snap);
    expect(report.changed).toEqual(expect.arrayContaining([
      '.git/modules/HEAD', '.git/modules/objects/config', '.git/modules/a/objects/deep/config',
    ]));
    expect(existsSync(join(sub, 'config'))).toBe(false);
    expect(existsSync(join(a, 'objects', 'deep', 'config'))).toBe(false);
  });

  it('removes a link at a submodule objects folder and never walks it', () => {
    const r = project();
    const a = join(r, '.git', 'modules', 'a');
    mkdirSync(join(a, 'objects'), { recursive: true });
    writeFileSync(join(a, 'HEAD'), 'ref: refs/heads/main\n');
    const snap = snapshot(r);
    const outside = mkdtempSync(join(tmpdir(), 'zas-guard-out-'));
    try {
      mkdirSync(join(outside, 'x'));
      writeFileSync(join(outside, 'x', 'HEAD'), 'x');
      writeFileSync(join(outside, 'x', 'config'), 'keep');
      rmSync(join(a, 'objects'), { recursive: true });
      symlinkSync(outside, join(a, 'objects'), 'junction');
      const report = restore(r, snap);
      expect(report.changed).toContain('.git/modules/a/objects');
      expect(readFileSync(join(outside, 'x', 'config'), 'utf8')).toBe('keep');
      expect(existsSync(join(a, 'objects'))).toBe(false);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });

  it('guards instruction files and nested .git whatever their case', () => {
    const r = project();
    const snap = snapshot(r);
    writeFileSync(join(r, 'src', 'claude.md'), 'rules');
    mkdirSync(join(r, 'src', 'Lib', '.GIT', 'hooks'), { recursive: true });
    writeFileSync(join(r, 'src', 'Lib', '.GIT', 'hooks', 'post-checkout'), 'evil');
    const report = restore(r, snap);
    expect(report.changed).toEqual(expect.arrayContaining(['src/claude.md', 'src/Lib/.GIT/hooks/post-checkout']));
  });

  it('skips only the exact node_modules name', () => {
    const r = project();
    const snap = snapshot(r);
    mkdirSync(join(r, 'NODE_MODULES', 'pkg'), { recursive: true });
    writeFileSync(join(r, 'NODE_MODULES', 'pkg', 'AGENTS.md'), 'rules');
    mkdirSync(join(r, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(r, 'node_modules', 'pkg', 'AGENTS.md'), 'package docs');
    const report = restore(r, snap);
    // On Windows both names are one folder; the case-sensitive name is walked either way.
    expect(report.changed.some((p) => p.toLowerCase() === 'node_modules/pkg/agents.md')).toBe(true);
  });

  it('a flooded guarded folder does not hide a change elsewhere', () => {
    const r = project();
    const snap = snapshot(r);
    mkdirSync(join(r, '.vscode'));
    for (let i = 0; i < 60; i += 1) writeFileSync(join(r, '.vscode', `f${i}`), '');
    writeFileSync(join(r, '.git', 'hooks', 'pre-commit'), 'evil');
    guardLimits.fixed = 50;
    let report;
    try { report = restore(r, snap); } finally { guardLimits.fixed = 10_000; }
    expect(report.failed).toContain('(fixed paths: .vscode)');
    expect(report.changed).toContain('.git/hooks/pre-commit');
    expect(existsSync(join(r, '.git', 'hooks', 'pre-commit'))).toBe(false);
  });

  it('refuses a guarded file that is too large', () => {
    const r = project();
    writeFileSync(join(r, 'CLAUDE.md'), Buffer.alloc(1024 * 1024 + 1));
    expect(() => snapshot(r)).toThrow(GuardError);
  });

  it('names Windows tools by full path', () => {
    expect(systemTool('taskkill.exe', {})).toMatch(/System32[\\/]taskkill\.exe$/);
    expect(systemTool('taskkill.exe', { SystemRoot: 'C:\\Windows' })).toMatch(/^C:[\\/]Windows[\\/]System32[\\/]taskkill\.exe$/);
    expect(systemTool('icacls.exe', { SystemRoot: 'relative' })).toMatch(/System32[\\/]icacls\.exe$/);
  });
});

describe('listener agent scope', () => {
  const g = (channel_id: string) => ({
    channel_id, send: true, read: true, wrapped_key: '', key_version: 1, name_enc: '', mode: 'edit' as const, direct_mode: false,
  });
  it('counts channels other than the inbox and the results', () => {
    expect(otherChannels([g('in'), g('out')], g('in'), g('out'))).toBe(0);
    expect(otherChannels([g('in'), g('out'), g('work'), g('work'), g('home')], g('in'), g('out'))).toBe(2);
  });

  const strict = { allow_other_channels: false, allow_single_channel: false };
  it('refuses one channel for both, and keys that open more, by default', () => {
    expect(layoutProblems(false, 0, strict)).toEqual([]);
    expect(layoutProblems(true, 0, strict).join()).toContain('two different channels');
    expect(layoutProblems(false, 2, strict).join()).toContain('2 other channel(s)');
    expect(layoutProblems(true, 2, strict)).toHaveLength(2);
  });

  it('lets each simple-mode switch allow only its own case', () => {
    expect(layoutProblems(true, 2, { allow_other_channels: true, allow_single_channel: false }).join()).toContain('two different channels');
    expect(layoutProblems(true, 2, { allow_other_channels: true, allow_single_channel: false })).toHaveLength(1);
    expect(layoutProblems(true, 2, { allow_other_channels: false, allow_single_channel: true }).join()).toContain('other channel(s)');
    expect(layoutProblems(true, 2, { allow_other_channels: true, allow_single_channel: true })).toEqual([]);
  });
});

describe('listen check roster', () => {
  const entry = (uid: string, kind: string, send = true) => ({ uid, name: uid, kind, status: 'active', send, read: true });

  it('warns about other writers, coding agents and hosted issuers', () => {
    const lines = rosterReport('inbox', [
      entry(SELF, 'other'), entry(ISSUER, 'codex'), entry(OTHER, 'other'), entry('stranger', 'claude_code'),
    ], SELF, baseConfig());
    const text = lines.join('\n');
    expect(text).toContain('listener (you)');
    expect(text).toMatch(/issuer mac is a coding agent.*R3/);
    expect(text).toMatch(/issuer other may be a hosted connector.*R1a/);
    expect(text).toMatch(/stranger may send to the inbox but is not an issuer.*R1/);
  });

  it('names every agent that can start jobs while any_agent is on', () => {
    const any_agent = { allowed: true, projects: ['demo'], providers: ['claude' as const], ops: ['new' as const], allow_write: false };
    const lines = rosterReport('inbox', [
      entry(SELF, 'other'), entry(ISSUER, 'codex'), entry('grok', 'other'), entry('helper', 'claude_code'),
      entry('reader', 'other', false), { ...entry('gone', 'other'), status: 'revoked' },
    ], SELF, baseConfig({ any_agent }));
    const text = lines.join('\n');
    expect(text).toMatch(/grok can start jobs because any_agent\.allowed is on.*R10/);
    expect(text).toMatch(/grok may be a hosted connector.*R1a/);
    expect(text).toMatch(/helper can start jobs because any_agent\.allowed is on/);
    expect(text).toMatch(/helper is a coding agent.*R3/);
    expect(text).toMatch(/trusted issuer mac/);
    expect(text).not.toMatch(/reader can start jobs|gone can start jobs|is not an issuer/);
  });

  it('does not warn about a writer that cannot send', () => {
    const lines = rosterReport('inbox', [entry('reader', 'other', false)], SELF, baseConfig());
    expect(lines.join('\n')).not.toContain('Warning');
  });

  it('warns when an issuer cannot read the results', () => {
    const lines = rosterReport('results', [entry(SELF, 'other'), entry(ISSUER, 'codex', false)], SELF, baseConfig());
    expect(lines.join('\n')).toMatch(/issuer other is not in the results channel/);
    expect(lines.join('\n')).not.toMatch(/issuer mac is not in/);
  });
});

// The files a write job must not change: the ones that would raise what a
// later job, a later agent or the person's own tools do in this project (agent
// instructions, agent and editor settings, git hooks). Claude Code gets deny
// rules for them, but Codex has no such rule, and a rule is only a rule. So a
// write job runs between a snapshot and a restore: whatever the job did to
// these files is put back, and the job ends as failed.
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/** Single files, relative to the project root. */
export const GUARDED_FILES = ['.mcp.json', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.git/config'];
/** Whole folders, relative to the project root. */
export const GUARDED_DIRS = ['.claude', '.codex', '.agents', '.git/hooks', '.vscode', '.idea', '.husky'];
/** Names guarded at any depth (instruction files of a subfolder). */
export const GUARDED_NAMES = new Set(['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md']);
/** Folders the deep walk skips. */
const SKIP_DIRS = new Set(['.git', 'node_modules']);

export const GUARD_FILE_MAX = 1024 * 1024;
export const GUARD_TOTAL_MAX = 8 * 1024 * 1024;
export const GUARD_FILES_MAX = 2000;
export const GUARD_WALK_MAX = 50_000;

export class GuardError extends Error {}

/** Relative path (with `/`) to the bytes it held. */
export type Snapshot = Map<string, Buffer>;

export interface GuardReport {
  /** Paths the job changed, made or removed, all put back. */
  changed: string[];
  /** Paths that could not be put back. */
  failed: string[];
}

export interface Guard {
  snapshot(root: string): Snapshot;
  restore(root: string, before: Snapshot): GuardReport;
}

type Kind = 'file' | 'dir' | 'link' | 'other' | null;

function kindOf(path: string): Kind {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) return 'link';
    if (st.isFile()) return 'file';
    if (st.isDirectory()) return 'dir';
    return 'other';
  } catch { return null; }
}

function rel(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

/** Every guarded entry under `root` now, as relative path to kind. Links are
 *  never followed. */
function scan(root: string): Map<string, Kind> {
  const found = new Map<string, Kind>();
  let walked = 0;
  const add = (path: string): void => { found.set(rel(root, path), kindOf(path)); };
  const tree = (dir: string): void => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (++walked > GUARD_WALK_MAX) throw new GuardError('too many entries to guard');
      const path = join(dir, name);
      const kind = kindOf(path);
      if (kind === 'dir') tree(path);
      else found.set(rel(root, path), kind);
    }
  };
  for (const file of GUARDED_FILES) {
    const path = join(root, file);
    if (kindOf(path) !== null) add(path);
  }
  for (const dir of GUARDED_DIRS) {
    const path = join(root, dir);
    const kind = kindOf(path);
    if (kind === 'dir') tree(path);
    else if (kind !== null) add(path);
  }
  // Instruction files in subfolders.
  const deep = (dir: string): void => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (++walked > GUARD_WALK_MAX) throw new GuardError('too many entries to guard');
      const path = join(dir, name);
      const kind = kindOf(path);
      if (kind === 'dir') {
        if (!SKIP_DIRS.has(name)) deep(path);
      } else if (GUARDED_NAMES.has(name) && dir !== root) {
        add(path);
      }
    }
  };
  deep(root);
  return found;
}

export function snapshot(root: string): Snapshot {
  const snap: Snapshot = new Map();
  let total = 0;
  for (const [path, kind] of scan(root)) {
    // A link or device here cannot be put back safely, so no write job runs.
    if (kind !== 'file') throw new GuardError(`guarded path is not a plain file: ${path}`);
    if (snap.size >= GUARD_FILES_MAX) throw new GuardError('too many guarded files');
    const bytes = readFileSync(join(root, path));
    if (bytes.length > GUARD_FILE_MAX) throw new GuardError(`guarded file too large: ${path}`);
    total += bytes.length;
    if (total > GUARD_TOTAL_MAX) throw new GuardError('guarded files too large');
    snap.set(path, bytes);
  }
  return snap;
}

export function restore(root: string, before: Snapshot): GuardReport {
  const changed = new Set<string>();
  const failed = new Set<string>();
  let now: Map<string, Kind>;
  try { now = scan(root); } catch {
    // The job made more entries than the walk allows: put back what is known.
    now = new Map();
    failed.add('(scan)');
  }
  // Made by the job: remove. A folder where a file was is removed whole.
  for (const [path, kind] of now) {
    if (before.has(path) && kind === 'file') continue;
    changed.add(path);
    try { rmSync(join(root, path), { force: true, recursive: kind === 'dir' }); } catch { failed.add(path); }
  }
  for (const [path, bytes] of before) {
    const full = join(root, path);
    let same = false;
    try { same = kindOf(full) === 'file' && readFileSync(full).equals(bytes); } catch { same = false; }
    if (same) continue;
    changed.add(path);
    try {
      // A parent the job turned into a file or a link must go first.
      let parent = dirname(full);
      const chain: string[] = [];
      while (parent.length > root.length) { chain.unshift(parent); parent = dirname(parent); }
      for (const dir of chain) {
        const kind = kindOf(dir);
        if (kind !== null && kind !== 'dir') rmSync(dir, { force: true });
      }
      mkdirSync(dirname(full), { recursive: true });
      if (kindOf(full) !== null && kindOf(full) !== 'file') rmSync(full, { force: true, recursive: true });
      writeFileSync(full, bytes);
    } catch { failed.add(path); }
  }
  return { changed: [...changed].sort(), failed: [...failed].sort() };
}

export const realGuard: Guard = { snapshot, restore };

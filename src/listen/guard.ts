// The files a write job must not change: the ones that would raise what a
// later job, a later agent or the person's own tools do in this project (agent
// instructions, agent and editor settings, git hooks and git config). Claude
// Code gets deny rules for them, but Codex has no such rule, and a rule is only
// a rule. So a write job runs between a snapshot and a restore: whatever the
// job did to these files is put back, and the job ends as failed.
//
// No link is ever followed: a link (or junction) on the way to a guarded path
// is itself the guarded entry, so a restore never writes through it.
import {
  closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, type Dirent,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/** Parts of a git folder that can make git run code or read another place:
 *  config (also per worktree), hooks, info (attributes, exclude), the link to a
 *  shared folder, other object stores, and linked worktrees. Objects, refs,
 *  logs and the index change with ordinary git work and stay unguarded. */
export const GIT_FILES = ['config', 'config.worktree', 'commondir', 'objects/info/alternates'];
export const GIT_DIRS = ['hooks', 'info', 'worktrees'];
/** Single files, relative to the project root. The root `.git` folder's parts
 *  are scanned by `scanGitDir`, with its submodules. */
export const GUARDED_FILES = [
  '.git', '.gitmodules', '.gitattributes', '.mcp.json', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md',
];
/** Whole folders, relative to the project root. */
export const GUARDED_DIRS = ['.claude', '.codex', '.agents', '.vscode', '.idea', '.husky'];
/** Names guarded at any depth (instruction files of a subfolder). */
export const GUARDED_NAMES = new Set(['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.gitmodules', '.gitattributes']);
/** Names are compared without case: Windows and macOS ignore it, so a tool
 *  that opens `CLAUDE.md` also opens `claude.md`. Erring this way only guards more. */
const GUARDED_LOWER = new Set([...GUARDED_NAMES].map((n) => n.toLowerCase()));
const lower = (name: string): string => name.toLowerCase();
/** Whether a folder holds a HEAD, by the file system's own case rules. */
const hasHead = (dir: string): boolean => kindOf(join(dir, 'HEAD')) !== null;
/** Folders the deep walk does not enter. A nested `.git` is guarded instead. */
const SKIP_DIRS = new Set(['.git', 'node_modules']);

export const GUARD_FILE_MAX = 1024 * 1024;
export const GUARD_TOTAL_MAX = 8 * 1024 * 1024;
export const GUARD_FILES_MAX = 2000;
/** Entry budgets. Each fixed path (`.git`, each guarded file and folder) has
 *  its own budget of GUARD_FIXED_MAX, and the deep walk has GUARD_WALK_MAX, so
 *  a job that floods one place cannot hide a change in another. */
export const GUARD_FIXED_MAX = 10_000;
export const GUARD_WALK_MAX = 50_000;
/** The entry budgets in use; tests lower them. */
export const guardLimits = { fixed: GUARD_FIXED_MAX, walk: GUARD_WALK_MAX };

export class GuardError extends Error {}

/** Relative path (with `/`) to the bytes it held. */
export type Snapshot = Map<string, Buffer>;

export interface GuardReport {
  /** Paths the job changed, made or removed. */
  changed: string[];
  /** Paths that could not be put back, or parts that could not be scanned. */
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

class Budget {
  private used = 0;
  constructor(private readonly max: number, private readonly what: string) {}
  take(): void { if (++this.used > this.max) throw new GuardError(`too many entries to guard (${this.what})`); }
}

/** The first part of `relPath` (from the root down, the path itself included)
 *  that is not a plain folder: where a walk must stop. */
function stopAt(root: string, relPath: string): { path: string; kind: Kind } | null {
  const parts = relPath.split('/');
  let at = root;
  for (let i = 0; i < parts.length; i += 1) {
    at = join(at, parts[i]);
    const kind = kindOf(at);
    if (kind === null) return null;
    if (kind !== 'dir' || i === parts.length - 1) return { path: at, kind };
  }
  return null;
}

function walkTree(root: string, dir: string, found: Map<string, Kind>, budget: Budget): void {
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    budget.take();
    const path = join(dir, name);
    const kind = kindOf(path);
    if (kind === 'dir') walkTree(root, path, found, budget);
    // An entry that went away between the listing and the look is not there.
    else if (kind !== null) found.set(rel(root, path), kind);
  }
}

/** A fixed path: a file, a folder walked whole, or the link or file that
 *  stands where a folder should be. */
function scanFixed(root: string, relPath: string, whole: boolean, found: Map<string, Kind>, budget: Budget): void {
  budget.take();
  const hit = stopAt(root, relPath);
  if (!hit) return;
  if (hit.kind === 'dir') {
    if (whole) walkTree(root, hit.path, found, budget);
    // A folder where a single file belongs: guarded as a whole.
    else walkTree(root, hit.path, found.set(rel(root, hit.path), 'dir'), budget);
    return;
  }
  found.set(rel(root, hit.path), hit.kind);
}

/** The guarded parts of one git folder, and of the submodule git folders
 *  under its `modules` (each also a git folder, at any depth). The files of an
 *  object store are not looked at (a submodule's objects would fill the
 *  budget); its folders are searched for git folders. */
function scanGitDir(root: string, gitRel: string, found: Map<string, Kind>, budget: Budget): void {
  for (const f of GIT_FILES) scanFixed(root, `${gitRel}/${f}`, false, found, budget);
  for (const d of GIT_DIRS) scanFixed(root, `${gitRel}/${d}`, true, found, budget);
  budget.take();
  const hit = stopAt(root, `${gitRel}/modules`);
  if (!hit) return;
  if (hit.kind !== 'dir') { found.set(rel(root, hit.path), hit.kind); return; }
  // A folder with HEAD is a submodule's git folder. The walk goes on below it
  // too (a submodule named `a/b` lives inside the folder of `a`), but files
  // below a git folder are ordinary git state and are not recorded; only the
  // guarded parts of each git folder found are. Files outside every git
  // folder (where only the parts of a name with `/` should be) are recorded.
  // The `modules` folder itself is never a git folder: a HEAD there is a
  // plain file the job made, and is recorded like any other.
  const walk = (dir: string, underGit: boolean, top: boolean): void => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    const isGit = !top && hasHead(dir);
    // `modules` is walked by the nested scanGitDir.
    if (isGit) scanGitDir(root, rel(root, dir), found, budget);
    for (const name of names) {
      if (isGit && lower(name) === 'modules') continue;
      const path = join(dir, name);
      if (isGit && lower(name) === 'objects') {
        // What stands at `objects` is checked first: a link or file there is
        // recorded and removed, never followed.
        budget.take();
        const kind = kindOf(path);
        if (kind === 'dir') objectFolders(path);
        else if (kind !== null) found.set(rel(root, path), kind);
        continue;
      }
      budget.take();
      const kind = kindOf(path);
      if (kind === 'dir') walk(path, underGit || isGit, false);
      else if (kind !== null && !underGit && !isGit) found.set(rel(root, path), kind);
    }
  };
  // An object store holds many files and few folders. Its files are not
  // looked at; its folders are searched for a git folder (a submodule named
  // `a/objects/b` lives there), and a link there is recorded: git never
  // makes one.
  const objectFolders = (dir: string): void => {
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (hasHead(dir)) { walk(dir, true, false); return; }
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isSymbolicLink()) { budget.take(); found.set(rel(root, path), 'link'); }
      else if (e.isDirectory()) { budget.take(); objectFolders(path); }
    }
  };
  walk(hit.path, false, true);
}

/** Each fixed item has its own budget, so a flooded one cannot hide a change
 *  to another. `onError` lets a restore go on with the other items. */
function scanFixedAll(
  root: string, found: Map<string, Kind>, onError: (item: string, err: unknown) => void = (_i, err) => { throw err; },
): void {
  const item = (name: string, scan: (budget: Budget) => void): void => {
    try { scan(new Budget(guardLimits.fixed, name)); } catch (err) { onError(name, err); }
  };
  item('.git', (budget) => {
    // `.git` itself matters when it is not a folder (a `gitdir:` file or a link).
    const hit = stopAt(root, '.git');
    if (hit && hit.kind !== 'dir') found.set(rel(root, hit.path), hit.kind);
    else scanGitDir(root, '.git', found, budget);
  });
  for (const file of GUARDED_FILES) {
    if (file !== '.git') item(file, (budget) => scanFixed(root, file, false, found, budget));
  }
  for (const dir of GUARDED_DIRS) item(dir, (budget) => scanFixed(root, dir, true, found, budget));
}

/** Instruction files and nested repositories in subfolders. */
function scanDeep(root: string, found: Map<string, Kind>): void {
  const budget = new Budget(guardLimits.walk, 'project tree');
  const nestedGit = new Budget(guardLimits.fixed, 'nested repositories');
  const deep = (dir: string): void => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      budget.take();
      const path = join(dir, name);
      const kind = kindOf(path);
      if (dir !== root && lower(name) === '.git') {
        // A nested repository: the same parts can make git run code there.
        if (kind === 'dir') scanGitDir(root, rel(root, path), found, nestedGit);
        else if (kind !== null) found.set(rel(root, path), kind);
        // `.GIT` is a git folder only where case is ignored; elsewhere it is
        // an ordinary folder, so it is also walked. Case only ever widens
        // what is guarded, never what is skipped.
        if (kind === 'dir' && name !== '.git') deep(path);
        continue;
      }
      if (kind === 'dir') {
        if (!SKIP_DIRS.has(name)) deep(path);
      } else if (dir !== root && GUARDED_LOWER.has(lower(name))) {
        found.set(rel(root, path), kind);
      }
    }
  };
  deep(root);
}

export function snapshot(root: string): Snapshot {
  const found = new Map<string, Kind>();
  scanFixedAll(root, found);
  scanDeep(root, found);
  const snap: Snapshot = new Map();
  let total = 0;
  for (const [path, kind] of found) {
    // A link, folder or device here cannot be put back safely, so no write job runs.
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

/** Writes a restored file without ever writing into a file that has a second
 *  name. A job can leave a hard link to a file outside the project; writing
 *  "in place" would then change that outside file. A file with one name is
 *  kept (its mode and access list stay); any other is removed and made anew. */
function writeFresh(full: string, bytes: Buffer): void {
  const nofollow = constants.O_NOFOLLOW ?? 0;
  let fd: number | null = null;
  try {
    fd = openSync(full, constants.O_WRONLY | nofollow);
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) { closeSync(fd); fd = null; }
  } catch {
    // Not there, or not a plain file: made anew below.
    if (fd !== null) { closeSync(fd); fd = null; }
  }
  if (fd === null) {
    rmSync(full, { force: true });
    fd = openSync(full, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | nofollow);
  } else {
    ftruncateSync(fd, 0);
  }
  try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
}

export function restore(root: string, before: Snapshot): GuardReport {
  const changed = new Set<string>();
  const failed = new Set<string>();
  const now = new Map<string, Kind>();
  let realRoot: string | null = null;
  try { realRoot = realpathSync.native(root); } catch { failed.add('(project root)'); }
  // The fixed paths always get their own scan; a flooded tree fails only the deep one.
  scanFixedAll(root, now, (item) => { failed.add(`(fixed paths: ${item})`); });
  try { scanDeep(root, now); } catch { failed.add('(project tree)'); }

  // Made by the job, or no longer a plain file: remove. Links are removed,
  // never followed (lstat, and rm on the link itself).
  for (const [path, kind] of now) {
    if (before.has(path) && kind === 'file') continue;
    changed.add(path);
    try { rmSync(join(root, path), { force: true, recursive: kind === 'dir' }); } catch { failed.add(path); }
  }
  for (const [path, bytes] of before) {
    const full = join(root, path);
    let same = false;
    try {
      const hit = stopAt(root, path);
      same = hit?.path === full && hit.kind === 'file' && readFileSync(full).equals(bytes);
    } catch { /* not the same */ }
    if (same) continue;
    changed.add(path);
    try {
      // A part of the way that the job turned into a file or a link goes first,
      // so the write lands under the project and nowhere else.
      const parts = path.split('/');
      let at = root;
      for (let i = 0; i < parts.length - 1; i += 1) {
        at = join(at, parts[i]);
        const kind = kindOf(at);
        if (kind !== null && kind !== 'dir') rmSync(at, { force: true });
        if (kindOf(at) === null) mkdirSync(at);
      }
      const last = kindOf(full);
      if (last !== null && last !== 'file') rmSync(full, { force: true, recursive: last === 'dir' });
      // A process the job left behind can still swap a folder on the way for a
      // link between the checks above and the write. So the folder must still
      // be the real one under the project, and the file itself is opened
      // without following a link where the system can do that. This narrows
      // the gap; it does not close it (see docs/listen.md, limits).
      if (realRoot === null || realpathSync.native(dirname(full)) !== join(realRoot, ...parts.slice(0, -1))) {
        throw new GuardError(`the way to ${path} left the project`);
      }
      writeFresh(full, bytes);
    } catch { failed.add(path); }
  }
  return { changed: [...changed].sort(), failed: [...failed].sort() };
}

export const realGuard: Guard = { snapshot, restore };

// Who else may change the files the listener trusts. The config says what a
// job may do, the state says what already ran, the profile holds the agent's
// keys, and the provider commands are what the listener starts. If another
// local account may write any of them, it can make the listener run what it
// likes, so the listener refuses to start. A project folder that others may
// write only gets a warning: the person chose to share it.
import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { systemTool } from './runner.js';

/** SIDs that may write a trusted file besides the person: the system and its
 *  administrators, who can do anything on this machine anyway. Every other
 *  SID with a write right is "someone else", whether it is a broad group or
 *  one named account. */
const SYSTEM_SIDS = new Set([
  'SY', 'S-1-5-18', // Local System
  'BA', 'S-1-5-32-544', // Administrators
  'LA', 'DA', 'EA', // the built-in, domain and enterprise administrators
  'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464', // TrustedInstaller
]);
/** "Owner Rights": the entry applies to whoever owns the object. The owner is
 *  checked on its own (see `ownerOf`), so the entry adds nobody new. */
const OWNER_RIGHTS = new Set(['OW', 'S-1-3-4']);
/** Allow entries: plain, object, and the two conditional forms. */
const ALLOW_TYPES = new Set(['A', 'OA', 'XA', 'ZA']);

const RIGHT_LETTERS: Record<string, number> = {
  GA: 0x10000000, GR: 0x80000000, GW: 0x40000000, GX: 0x20000000,
  FA: 0x1f01ff, FR: 0x120089, FW: 0x120116, FX: 0x1200a0,
  KA: 0xf003f, KR: 0x20019, KW: 0x20006, KX: 0x20019,
  RC: 0x20000, SD: 0x10000, WD: 0x40000, WO: 0x80000,
  RP: 0x10, WP: 0x20, CC: 0x1, DC: 0x2, LC: 0x4, SW: 0x8, LO: 0x80, DT: 0x40, CR: 0x100,
};

/** Rights that let a holder change the file, its contents, or who may. */
const WRITE_MASK = 0x2 | 0x4 | 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x40000000 | 0x10000000;
/** Rights on a folder above a trusted path that let a holder move or replace
 *  what is in it: delete a child, delete or re-permission the folder itself.
 *  Adding a new entry is not in it; the drive root lets everyone do that. */
const MOVE_MASK = 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x10000000;

const SID = '(?:S-1-[0-9-]+|[A-Z]{2})';
const OWNER_PART = new RegExp(`^O:(${SID})(?:G:${SID})?`, 'i');

/** The owner in an SDDL string, or null when it names none. The owner may
 *  always change who can write, whatever the access list says. */
export function ownerOf(sddl: string): string | null {
  return OWNER_PART.exec(sddl)?.[1].toUpperCase() ?? null;
}

function trustedSid(sid: string, me: string): boolean {
  return sid === me.toUpperCase() || SYSTEM_SIDS.has(sid);
}

/** App package and capability SIDs. Windows gives a sandboxed app a right
 *  only when the account's own SIDs hold it too, so these entries add no
 *  other account. The profile folders carry them by default. */
function appSandboxSid(sid: string): boolean {
  return sid === 'AC' || sid.startsWith('S-1-15-2-') || sid.startsWith('S-1-15-3-');
}

function rightsMask(rights: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(rights)) return Number.parseInt(rights, 16);
  if (rights.length % 2 !== 0) return null;
  let mask = 0;
  for (let i = 0; i < rights.length; i += 2) {
    const value = RIGHT_LETTERS[rights.slice(i, i + 2).toUpperCase()];
    if (value === undefined) return null;
    mask |= value;
  }
  return mask;
}

/** Who, besides `me` and the system, an SDDL DACL lets write the object
 *  itself. A right this code cannot read counts as write, and an object with
 *  no access list is open to everyone: a check that guesses must guess safe. */
export function otherWriters(sddl: string, me: string, mask: number = WRITE_MASK): string[] {
  const dacl = sddl.replace(OWNER_PART, '');
  if (!/^D:/.test(dacl) || /NO_ACCESS_CONTROL/i.test(dacl)) return ['everyone (no access list)'];
  const out = new Set<string>();
  for (const match of dacl.matchAll(/\(([^)]*)\)/g)) {
    const parts = match[1].split(';');
    if (parts.length < 6) continue;
    const [type, flags, rights] = parts;
    // The sixth field; a conditional entry has its condition after it.
    const sid = parts[5].toUpperCase();
    if (!ALLOW_TYPES.has(type.toUpperCase())) continue;
    if (/IO/i.test(flags)) continue; // inherit only: not this object's own
    if (trustedSid(sid, me) || OWNER_RIGHTS.has(sid) || appSandboxSid(sid)) continue;
    const held = rightsMask(rights);
    if (held === null || (held & mask) !== 0) out.add(sid);
  }
  return [...out];
}

export interface AclDeps {
  platform: NodeJS.Platform;
  /** Owner and DACL in SDDL form, "O:..G:..D:.." (Windows). */
  sddl(path: string): string;
  /** Reads many paths in one go, so `sddl` answers from memory (Windows). */
  prime?(paths: string[]): void;
  /** The path with every link resolved. */
  real?(path: string): string;
  /** The SID of the account the listener runs as (Windows). */
  sid(): string;
  /** Mode bits and owner (POSIX). */
  stat(path: string): { mode: number; uid: number };
  uid(): number;
}

const sddlSeen = new Map<string, string | null>();

/** One PowerShell start for all paths: icacls does not give the owner. The
 *  paths travel in the environment, so no quoting rule can bend them. */
function loadSddl(paths: string[]): void {
  const todo = [...new Set(paths)].filter((p) => !sddlSeen.has(p));
  if (todo.length === 0) return;
  const script = '$ErrorActionPreference = "Stop"; foreach ($p in ($env:ZAS_ACL_PATHS -split "`n")) '
    + '{ try { (Get-Acl -LiteralPath $p).Sddl } catch { "ERR" } }';
  const out = execFileSync(
    systemTool(join('WindowsPowerShell', 'v1.0', 'powershell.exe')),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, ZAS_ACL_PATHS: todo.join('\n') }, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const lines = out.split(/\r?\n/).filter((l) => l !== '');
  if (lines.length !== todo.length) throw new Error('unexpected Get-Acl output');
  todo.forEach((p, i) => { sddlSeen.set(p, lines[i] === 'ERR' ? null : lines[i]); });
}

function fileSddl(path: string): string {
  loadSddl([path]);
  const sddl = sddlSeen.get(path);
  if (!sddl) throw new Error('Get-Acl failed');
  return sddl;
}

let ownSid: string | undefined;
function currentSid(): string {
  if (ownSid === undefined) {
    const out = execFileSync(systemTool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
    const sid = /"(S-1-[0-9-]+)"/.exec(out)?.[1];
    if (!sid) throw new Error('no SID in whoami output');
    ownSid = sid;
  }
  return ownSid;
}

export const realAclDeps: AclDeps = {
  platform: process.platform,
  sddl: fileSddl,
  prime: loadSddl,
  real: (path) => realpathSync.native(path),
  sid: currentSid,
  stat: (path) => { const s = statSync(path); return { mode: s.mode, uid: s.uid }; },
  uid: () => (typeof process.getuid === 'function' ? process.getuid() : -1),
};

/** Why others may change this path, or null when only the person may. With
 *  `above`, the path is a folder over a trusted one, and the question is only
 *  whether others may move or replace what is in it. */
export function writableByOthers(path: string, deps: AclDeps = realAclDeps, above = false): string | null {
  const verb = above ? 'moved or replaced' : 'changed';
  if (deps.platform === 'win32') {
    let owner: string | null;
    let sids: string[];
    try {
      const sddl = deps.sddl(path);
      const me = deps.sid();
      owner = ownerOf(sddl);
      if (owner !== null && !trustedSid(owner, me)) return `${path} belongs to another account (${owner})`;
      sids = otherWriters(sddl, me, above ? MOVE_MASK : WRITE_MASK);
    } catch (err) {
      return `cannot read who may change ${path} (${(err as Error).message.slice(0, 80)})`;
    }
    if (owner === null) return `cannot read who owns ${path}`;
    return sids.length > 0 ? `${path} may be ${verb} by ${sids.join(', ')}` : null;
  }
  let st: { mode: number; uid: number };
  try { st = deps.stat(path); } catch (err) {
    return `cannot read who may change ${path} (${(err as Error).message.slice(0, 80)})`;
  }
  const me = deps.uid();
  if (me >= 0 && st.uid !== me && st.uid !== 0) return `${path} belongs to another account`;
  // In a sticky folder (/tmp) only the owner of an entry may move it.
  if ((st.mode & 0o022) !== 0 && !(above && (st.mode & 0o1000) !== 0)) {
    return `${path} may be ${verb} by group or other users (mode ${(st.mode & 0o777).toString(8)})`;
  }
  return null;
}

/** Every folder above the trusted paths, up to the root, that is not itself
 *  trusted. Whoever may move one of them may put another file in the place
 *  of a trusted one. */
export function foldersAbove(trusted: string[], deps: AclDeps = realAclDeps): string[] {
  const known = new Set(trusted);
  const out = new Set<string>();
  for (const path of trusted) {
    let at = path;
    try { at = deps.real?.(path) ?? path; } catch { /* checked as given */ }
    for (let up = dirname(at); ; up = dirname(up)) {
      if (!known.has(up)) out.add(up);
      if (dirname(up) === up) break;
    }
  }
  return [...out];
}

export interface AclReport {
  refuse: string[];
  warn: string[];
}

/** Checks every path listen mode trusts. `refuse` stops the listener. */
export function checkPaths(
  trusted: string[], shared: string[], deps: AclDeps = realAclDeps,
): AclReport {
  const refuse: string[] = [];
  const warn: string[] = [];
  const above = foldersAbove(trusted, deps);
  // A failed read here shows again, path by path, below.
  try { deps.prime?.([...trusted, ...above, ...shared]); } catch { /* see above */ }
  for (const path of trusted) {
    const problem = writableByOthers(path, deps);
    if (problem) refuse.push(problem);
  }
  for (const path of above) {
    const problem = writableByOthers(path, deps, true);
    if (problem) refuse.push(problem);
  }
  for (const path of shared) {
    const problem = writableByOthers(path, deps);
    if (problem) warn.push(problem);
  }
  return { refuse, warn };
}

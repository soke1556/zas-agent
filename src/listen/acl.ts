// Who else may change the files the listener trusts. The config says what a
// job may do, the state says what already ran, the profile holds the agent's
// keys, and the provider commands are what the listener starts. If another
// local account may write any of them, it can make the listener run what it
// likes, so the listener refuses to start. A project folder that others may
// write only gets a warning: the person chose to share it.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { systemTool } from './runner.js';

/** SIDs that stand for "other people on this machine". */
const BROAD_SIDS = new Set([
  'WD', 'S-1-1-0', // Everyone
  'AU', 'S-1-5-11', // Authenticated Users
  'BU', 'S-1-5-32-545', // Users
  'IU', 'S-1-5-4', // Interactive
  'AN', 'S-1-5-7', // Anonymous
  'BG', 'S-1-5-32-546', // Guests
  'DU', // Domain Users (resolved only on a domain machine)
]);

const RIGHT_LETTERS: Record<string, number> = {
  GA: 0x10000000, GR: 0x80000000, GW: 0x40000000, GX: 0x20000000,
  FA: 0x1f01ff, FR: 0x120089, FW: 0x120116, FX: 0x1200a0,
  KA: 0xf003f, KR: 0x20019, KW: 0x20006, KX: 0x20019,
  RC: 0x20000, SD: 0x10000, WD: 0x40000, WO: 0x80000,
  RP: 0x10, WP: 0x20, CC: 0x1, DC: 0x2, LC: 0x4, SW: 0x8, LO: 0x80, DT: 0x40, CR: 0x100,
};

/** Rights that let a holder change the file, its contents, or who may. */
const WRITE_MASK = 0x2 | 0x4 | 0x10000 | 0x40000 | 0x80000 | 0x40000000 | 0x10000000;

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

/** The broad SIDs that an SDDL DACL lets write the object itself. A right this
 *  code cannot read counts as write: a check that guesses must guess safe. */
export function broadWriters(sddl: string): string[] {
  const out = new Set<string>();
  for (const match of sddl.matchAll(/\(([^)]*)\)/g)) {
    const parts = match[1].split(';');
    if (parts.length < 6) continue;
    const [type, flags, rights] = parts;
    const sid = parts[parts.length - 1].toUpperCase();
    if (type !== 'A') continue;
    if (/IO/i.test(flags)) continue; // inherit only: not this object's own
    if (!BROAD_SIDS.has(sid)) continue;
    const mask = rightsMask(rights);
    if (mask === null || (mask & WRITE_MASK) !== 0) out.add(sid);
  }
  return [...out];
}

export interface AclDeps {
  platform: NodeJS.Platform;
  /** The DACL in SDDL form (Windows). */
  sddl(path: string): string;
  /** Mode bits and owner (POSIX). */
  stat(path: string): { mode: number; uid: number };
  uid(): number;
}

function icaclsSddl(path: string): string {
  const out = join(tmpdir(), `zas-acl-${randomUUID()}.txt`);
  try {
    execFileSync(systemTool('icacls.exe'), [path, '/save', out, '/q'], { stdio: 'ignore', windowsHide: true });
    // icacls writes UTF-16LE: the path on one line, the SDDL on the next.
    const text = readFileSync(out).toString('utf16le').replace(/^﻿/, '');
    const line = text.split(/\r?\n/).find((l) => l.startsWith('D:'));
    if (!line) throw new Error('no DACL in icacls output');
    return line;
  } finally {
    rmSync(out, { force: true });
  }
}

export const realAclDeps: AclDeps = {
  platform: process.platform,
  sddl: icaclsSddl,
  stat: (path) => { const s = statSync(path); return { mode: s.mode, uid: s.uid }; },
  uid: () => (typeof process.getuid === 'function' ? process.getuid() : -1),
};

/** Why others may change this path, or null when only the person may. */
export function writableByOthers(path: string, deps: AclDeps = realAclDeps): string | null {
  if (deps.platform === 'win32') {
    let sddl: string;
    try { sddl = deps.sddl(path); } catch (err) {
      return `cannot read who may change ${path} (${(err as Error).message.slice(0, 80)})`;
    }
    const sids = broadWriters(sddl);
    return sids.length > 0 ? `${path} may be changed by ${sids.join(', ')}` : null;
  }
  let st: { mode: number; uid: number };
  try { st = deps.stat(path); } catch (err) {
    return `cannot read who may change ${path} (${(err as Error).message.slice(0, 80)})`;
  }
  const me = deps.uid();
  if (me >= 0 && st.uid !== me && st.uid !== 0) return `${path} belongs to another account`;
  if ((st.mode & 0o022) !== 0) return `${path} may be changed by group or other users (mode ${(st.mode & 0o777).toString(8)})`;
  return null;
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
  for (const path of trusted) {
    const problem = writableByOthers(path, deps);
    if (problem) refuse.push(problem);
  }
  for (const path of shared) {
    const problem = writableByOthers(path, deps);
    if (problem) warn.push(problem);
  }
  return { refuse, warn };
}

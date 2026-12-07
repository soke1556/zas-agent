// One listener per profile and one per machine alias. A lock is a folder made
// with mkdir, which is atomic on every system the agent runs on. The holder
// writes a heartbeat; a lock whose heartbeat is old is taken over by renaming
// the folder away first, so of two listeners that both saw it stale only one
// wins the rename.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const HEARTBEAT_MS = 5_000;
export const STALE_MS = 60_000;

export interface LockOwner {
  pid: number;
  token: string;
  heartbeat: number;
}

export class LockHeldError extends Error {
  constructor(public readonly path: string, public readonly owner: LockOwner | null) {
    super(`another listener holds ${path}${owner ? ` (process ${owner.pid})` : ''}`);
  }
}

function ownerFile(dir: string): string { return join(dir, 'owner.json'); }

export function readLock(dir: string): LockOwner | null {
  try {
    const v = JSON.parse(readFileSync(ownerFile(dir), 'utf8')) as LockOwner;
    return typeof v.pid === 'number' && typeof v.token === 'string' && typeof v.heartbeat === 'number' ? v : null;
  } catch {
    return null;
  }
}

export class FolderLock {
  readonly token = randomUUID();

  constructor(readonly dir: string, private readonly now: () => number = Date.now) {}

  private write(): void {
    const owner: LockOwner = { pid: process.pid, token: this.token, heartbeat: this.now() };
    writeFileSync(ownerFile(this.dir), JSON.stringify(owner), { mode: 0o600 });
  }

  acquire(): void {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        mkdirSync(this.dir, { mode: 0o700 });
        this.write();
        if (readLock(this.dir)?.token !== this.token) throw new LockHeldError(this.dir, readLock(this.dir));
        return;
      } catch (err) {
        if (err instanceof LockHeldError) throw err;
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
      const owner = readLock(this.dir);
      // A folder with no readable owner may be one being made this instant, or
      // one a crash left between mkdir and the first write: its own time says
      // which.
      let since: number;
      try { since = owner ? owner.heartbeat : statSync(this.dir).mtimeMs; } catch { continue; }
      if (this.now() - since < STALE_MS) throw new LockHeldError(this.dir, owner);
      const aside = `${this.dir}.stale-${randomUUID()}`;
      try {
        renameSync(this.dir, aside);
      } catch {
        throw new LockHeldError(this.dir, readLock(this.dir));
      }
      // Only remove what this process moved, and only if it was the stale one.
      const moved = readLock(aside);
      if (moved?.token !== owner?.token) {
        try { renameSync(aside, this.dir); } catch { /* the other listener took the name */ }
        throw new LockHeldError(this.dir, moved);
      }
      rmSync(aside, { recursive: true, force: true });
    }
    throw new LockHeldError(this.dir, readLock(this.dir));
  }

  /** Refreshes the heartbeat. False when the lock is no longer this process's:
   *  the listener must stop at once. */
  beat(): boolean {
    if (readLock(this.dir)?.token !== this.token) return false;
    this.write();
    return true;
  }

  release(): void {
    if (readLock(this.dir)?.token === this.token) rmSync(this.dir, { recursive: true, force: true });
  }
}

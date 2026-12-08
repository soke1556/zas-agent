// The listener's view of Zas: the inbox rows, the issuer grant rows, the two
// channels' own documents, and the results channel it writes to. This is the
// only file that talks to the server; the rest of listen mode takes an object
// with this shape, which is what lets the tests run without one.
import type { ZasClient } from '../client.js';
import { ZasError } from '../errors.js';
import { channelAccountOf, channelKeyOf, grantsFor, refreshGrants, resolveChannel } from '../grants.js';
import type { Identity, RemoteGrant } from '../identity.js';
import { sendNote } from '../send.js';
import { b64ToBytes } from '../shared/hash.js';
import { openManifest } from '../shared/manifest.js';
import { RESULT_TITLE } from './job.js';
import { FOREIGN_FIELDS, type GrantRow, type InboxRow, type Opened } from './trust.js';

export const PAGE_SIZE = 50;

export interface PageAfter {
  createdAtRaw: string;
  name: string;
}

export interface PagedRow extends InboxRow {
  createdAtRaw: string;
  name: string;
}

/** Channels the listener's agent can reach besides its two. A job runs as the
 *  same OS user and can read the agent's keys (DPAPI, the Keychain and the
 *  Secret Service all answer that user), so these keys must open nothing else. */
export function otherChannels(grants: RemoteGrant[], inbox: RemoteGrant, results: RemoteGrant): number {
  const own = new Set([inbox.channel_id, results.channel_id]);
  return new Set(grants.map((g) => g.channel_id).filter((id) => !own.has(id))).size;
}

/** The two simple-mode switches of listen.json. */
export interface ChannelRelax {
  allow_other_channels: boolean;
  allow_single_channel: boolean;
}

/** What is wrong with how the two channels are laid out: one channel for
 *  both, or keys that open more than the two. A switch that is on allows its
 *  case; the config parser has already warned about it. */
export function layoutProblems(sameChannel: boolean, extra: number, relax: ChannelRelax): string[] {
  const problems: string[] = [];
  if (sameChannel && !relax.allow_single_channel) {
    problems.push('inbox and results must be two different channels (or set "allow_single_channel": true)');
  }
  if (extra > 0 && !relax.allow_other_channels) {
    problems.push(`this agent can reach ${extra} other channel(s). A job can read this agent's keys, so pair a profile used only for listen mode, remove the other channels from this agent, or set "allow_other_channels": true`);
  }
  return problems;
}

export interface RosterEntry {
  uid: string;
  name: string;
  kind: string;
  status: string;
  send: boolean;
  read: boolean;
}

export interface ListenZas {
  readonly selfUid: string;
  readonly ownerUid: string;
  /** Problems with the inbox and results channels (check 2), empty when fine. */
  checkChannels(): Promise<string[]>;
  fetchPage(fromMs: number, after?: PageAfter): Promise<PagedRow[]>;
  open(row: InboxRow): Opened | null;
  grant(agentUid: string): Promise<GrantRow | null>;
  /** Sends a note to the results channel, with the result title unless
   *  another is given. */
  post(text: string, title?: string): Promise<string>;
  roster(which: 'inbox' | 'results'): Promise<RosterEntry[]>;
}

interface FsValue {
  stringValue?: unknown;
  booleanValue?: unknown;
  timestampValue?: unknown;
}

function str(v: FsValue | undefined): string | undefined {
  return typeof v?.stringValue === 'string' ? v.stringValue : undefined;
}

function time(v: FsValue | undefined): number | null {
  const ms = typeof v?.timestampValue === 'string' ? Date.parse(v.timestampValue) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

export function rowFromDocument(doc: unknown): PagedRow {
  const d = (doc ?? {}) as { name?: unknown; fields?: unknown; createTime?: unknown; updateTime?: unknown };
  const name = typeof d.name === 'string' ? d.name : '';
  const fields = (d.fields && typeof d.fields === 'object' ? d.fields : {}) as Record<string, FsValue | undefined>;
  const created = fields.created_at;
  return {
    id: name.slice(name.lastIndexOf('/') + 1),
    name,
    sender: str(fields.sender),
    agent: str(fields.agent),
    createTime: typeof d.createTime === 'string' ? d.createTime : undefined,
    updateTime: typeof d.updateTime === 'string' ? d.updateTime : undefined,
    createdAt: time(created),
    createdAtRaw: typeof created?.timestampValue === 'string' ? created.timestampValue : '',
    expiresAt: time(fields.expires_at),
    manifestEnc: str(fields.manifest_enc),
    bar: fields.bar?.booleanValue === true,
    foreign: FOREIGN_FIELDS.filter((f) => fields[f] !== undefined),
  };
}

function resolveOne(identity: Identity, grants: RemoteGrant[], channel: string): RemoteGrant {
  try {
    return resolveChannel(identity, grants, channel);
  } catch {
    throw new ZasError('grant_missing', 0, `channel "${channel}" is not one this agent can use`);
  }
}

export class ServerZas implements ListenZas {
  private inbox?: RemoteGrant;
  private results?: RemoteGrant;
  private inboxKey?: Uint8Array;

  constructor(
    private readonly identity: Identity,
    private readonly client: ZasClient,
    private readonly profile: string,
    private readonly names: { inbox: string; results: string } & Partial<ChannelRelax>,
  ) {}

  get selfUid(): string { return this.identity.agent_uid; }
  get ownerUid(): string { return this.identity.owner_uid; }

  private async channels(): Promise<{ inbox: RemoteGrant; results: RemoteGrant }> {
    if (!this.inbox || !this.results) {
      const grants = await grantsFor(this.client, this.profile);
      this.inbox = resolveOne(this.identity, grants, this.names.inbox);
      this.results = resolveOne(this.identity, grants, this.names.results);
      this.inboxKey = channelKeyOf(this.identity, this.inbox);
    }
    return { inbox: this.inbox, results: this.results };
  }

  private parent(grant: RemoteGrant): string {
    return `accounts/${channelAccountOf(this.identity, grant)}/channels/${grant.channel_id}`;
  }

  async checkChannels(): Promise<string[]> {
    // Fresh grants: a revoked read or send must show here, not a minute later.
    const grants = await refreshGrants(this.client, this.profile);
    const problems: string[] = [];
    let inbox: RemoteGrant;
    let results: RemoteGrant;
    try {
      inbox = resolveOne(this.identity, grants, this.names.inbox);
      results = resolveOne(this.identity, grants, this.names.results);
    } catch (err) {
      return [(err as Error).message];
    }
    this.inbox = inbox;
    this.results = results;
    this.inboxKey = channelKeyOf(this.identity, inbox);
    problems.push(...layoutProblems(inbox.channel_id === results.channel_id, otherChannels(grants, inbox, results), {
      allow_other_channels: this.names.allow_other_channels === true,
      allow_single_channel: this.names.allow_single_channel === true,
    }));
    if (!inbox.read) problems.push('this agent may not read the inbox channel');
    if (!results.send || results.mode === 'view') problems.push('this agent may not send to the results channel');
    for (const [label, grant] of [['inbox', inbox], ['results', results]] as const) {
      if (grant.pending) { problems.push(`the ${label} channel grant is still waiting for the owner`); continue; }
      if (channelAccountOf(this.identity, grant) !== this.identity.owner_uid) {
        problems.push(`the ${label} channel belongs to another account; use one of your own`);
        continue;
      }
      const doc = await this.client.firestoreGet(this.parent(grant)).catch(() => undefined);
      if (doc === undefined || doc === null) { problems.push(`cannot read the ${label} channel`); continue; }
      const fields = ((doc as { fields?: unknown }).fields ?? {}) as Record<string, FsValue | undefined>;
      if (fields.organization_managed?.booleanValue === true) {
        problems.push(`the ${label} channel is managed by an organization; use a personal channel`);
      }
      try {
        const members = await this.client.firestoreRunQuery(this.parent(grant), {
          from: [{ collectionId: 'members' }], limit: 5,
        });
        const others = members.map(rowFromDocument).filter((m) => m.id && m.id !== this.identity.owner_uid);
        if (others.length > 0) problems.push(`the ${label} channel has other members; use a channel only you are in`);
      } catch {
        problems.push(`cannot read who is in the ${label} channel`);
      }
    }
    return problems;
  }

  async fetchPage(fromMs: number, after?: PageAfter): Promise<PagedRow[]> {
    const { inbox } = await this.channels();
    const query: Record<string, unknown> = {
      from: [{ collectionId: 'links' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'created_at' },
          op: 'GREATER_THAN_OR_EQUAL',
          value: { timestampValue: new Date(fromMs).toISOString() },
        },
      },
      orderBy: [
        { field: { fieldPath: 'created_at' }, direction: 'ASCENDING' },
        { field: { fieldPath: '__name__' }, direction: 'ASCENDING' },
      ],
      limit: PAGE_SIZE,
    };
    if (after) {
      query.startAt = {
        values: [{ timestampValue: after.createdAtRaw }, { referenceValue: after.name }],
        before: false,
      };
    }
    try {
      const docs = await this.client.firestoreRunQuery(this.parent(inbox), query);
      return docs.map(rowFromDocument);
    } catch (err) {
      if (err instanceof ZasError && err.status === 403) throw new ZasError('read_forbidden', 403);
      throw err;
    }
  }

  open(row: InboxRow): Opened | null {
    if (!this.inboxKey || !row.manifestEnc) return null;
    try {
      return openManifest(this.inboxKey, b64ToBytes(row.manifestEnc)) as Opened;
    } catch {
      return null;
    }
  }

  async grant(agentUid: string): Promise<GrantRow | null> {
    const { inbox } = await this.channels();
    const doc = await this.client.firestoreGet(`${this.parent(inbox)}/agents/${encodeURIComponent(agentUid)}`);
    if (!doc) return null;
    const fields = ((doc as { fields?: unknown }).fields ?? {}) as Record<string, FsValue | undefined>;
    return { status: str(fields.status), send: fields.send?.booleanValue === true };
  }

  async post(text: string, title: string = RESULT_TITLE): Promise<string> {
    const { results } = await this.channels();
    const sent = await sendNote(
      { identity: this.identity, client: this.client, profile: this.profile },
      { text, channel: results.channel_id, title },
    );
    return sent.link_id;
  }

  async roster(which: 'inbox' | 'results'): Promise<RosterEntry[]> {
    const grants = await this.channels();
    const docs = await this.client.firestoreRunQuery(this.parent(grants[which]), {
      from: [{ collectionId: 'agents' }], limit: 100,
    });
    return docs.map((doc) => {
      const d = (doc ?? {}) as { name?: unknown; fields?: unknown };
      const name = typeof d.name === 'string' ? d.name : '';
      const fields = (d.fields && typeof d.fields === 'object' ? d.fields : {}) as Record<string, FsValue | undefined>;
      return {
        uid: name.slice(name.lastIndexOf('/') + 1),
        name: str(fields.name) ?? '',
        kind: str(fields.kind) ?? '',
        status: str(fields.status) ?? '',
        send: fields.send?.booleanValue === true,
        read: fields.read?.booleanValue === true,
      };
    });
  }
}

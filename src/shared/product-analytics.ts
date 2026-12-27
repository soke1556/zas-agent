/**
 * Product analytics has one vocabulary on every surface.
 *
 * Event names and properties are deliberately closed. A caller may pass a
 * wider object, but only a named property with a valid number, boolean, or
 * closed string value leaves the process. This is the last guard against a
 * filename, channel name, URL, or raw error message reaching analytics.
 */

import { NEARBY_REFUSAL_CODES } from './nearby.js';

export const POSTHOG_PROJECT_TOKEN = 'phc_kpUS3fv9Rhe9KJ5BcFt36mn5w7iyJHCfCfuuRaRutQw2';
export const POSTHOG_INGEST_HOST = 'https://t.zas.red';
export const POSTHOG_UI_HOST = 'https://us.posthog.com';

/** The Nearby client events (#38), in flow order. Android `Analytics.Indicator`
 *  and the iOS catalog hold the same 27 names; the release audit compares them. */
export const NEARBY_CLIENT_EVENTS = [
  'nearby.session_started',
  'nearby.permission_result',
  'nearby.bluetooth_enable_result',
  'nearby.advertising',
  'nearby.token_failed',
  'nearby.connect_received',
  'nearby.scan_summary',
  'nearby.touch_detected',
  'nearby.touch_ambiguous',
  'nearby.candidate_picked',
  'nearby.carrier_read',
  'nearby.resolved',
  'nearby.face_shown',
  'nearby.confirm_result',
  'nearby.offer_sent',
  'nearby.item_copied',
  'nearby.offer_shown',
  'nearby.offer_answered',
  'nearby.answer_seen',
  'nearby.code_shown',
  'nearby.link_opened',
  'nearby.card_state',
  'nearby.claim_sent',
  'nearby.claim_decided',
  'nearby.claim_answer',
  'nearby.feedback',
  'nearby.session_ended',
] as const;
export type NearbyClientEvent = (typeof NEARBY_CLIENT_EVENTS)[number];

/** Why a Nearby flow stopped, beyond the server's refusal codes: the local
 *  steps that fail before or after a call. */
export const NEARBY_FAIL_CODES = [
  ...NEARBY_REFUSAL_CODES,
  'network', 'timeout', 'disconnected', 'no_service', 'bad_length', 'gatt_error',
  'bt_off', 'bt_unauthorized', 'bt_unsupported', 'permission_denied',
  'copy_failed', 'key_missing', 'expired', 'other',
] as const;
export type NearbyFailCode = (typeof NEARBY_FAIL_CODES)[number];

/** The Enterprise lifecycle events the server writes (trial, members, billing,
 *  agent governance). Each names an organization by its id and claimed domain.
 *  See docs/analytics/enterprise-attribution.md. */
export const ENTERPRISE_LIFECYCLE_EVENTS = [
  'enterprise.org_claimed',
  'enterprise.domain_verified',
  'enterprise.trial_started',
  'enterprise.trial_converted',
  'enterprise.member_invited',
  'enterprise.member_joined',
  'enterprise.trial_ending',
  'enterprise.trial_expired',
  'enterprise.org_closed',
  'enterprise.subscription_started',
  'enterprise.subscription_paid',
  'enterprise.subscription_changed',
  'enterprise.subscription_canceled',
  'enterprise.payment_failed',
  // Revenue lifecycle for the acquisition funnel. The `enterprise.subscription_*`
  // events above stay; these are the names a landing → paid query sums.
  'subscription_activated',
  'subscription_renewed',
  'subscription_canceled',
  'enterprise.ai_approval_configured',
  'enterprise.agent_revoked',
] as const;
export type EnterpriseLifecycleEvent = (typeof ENTERPRISE_LIFECYCLE_EVENTS)[number];

/** The partner program events the server writes (application, review, deals,
 *  payouts). A partner has no organization group: the event names the partner
 *  by id, and the person is the partner's account. See
 *  docs/analytics/enterprise-attribution.md. */
export const PARTNER_SERVER_EVENTS = [
  'partner.apply_submitted',
  'partner.approved',
  'partner.rejected',
  'partner.deal_registered',
  'partner.prepared_org_requested',
  'partner.deal_won',
  'partner.payout_settled',
] as const;
export type PartnerServerEvent = (typeof PARTNER_SERVER_EVENTS)[number];

/** The PostHog group type for a Zas Enterprise organization. */
export const ORGANIZATION_GROUP_TYPE = 'organization';

/** The campaign tags kept from a landing URL. */
export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
export type UtmKey = (typeof UTM_KEYS)[number];

/** The first-touch copies of the campaign tags: the tags of the first tagged
 *  visit on this browser, kept 90 days and never overwritten. */
export const FIRST_TOUCH_KEYS = ['ft_utm_source', 'ft_utm_medium', 'ft_utm_campaign', 'ft_utm_content', 'ft_utm_term'] as const;
export type FirstTouchKey = (typeof FIRST_TOUCH_KEYS)[number];

/** A campaign tag value: lowercase letters, digits and `. _ ~ + -`, at most 100
 *  characters. No `@`, `/` or `:`, so an email address or a URL never passes. */
export const UTM_VALUE = /^[a-z0-9._~+-]{1,100}$/;

/** Normalize one raw tag value, or return null when it cannot be kept. */
export function normalizeUtmValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase().replace(/\s+/g, '_');
  return UTM_VALUE.test(value) ? value : null;
}

/** A bare domain (`qubika.com`). Same shape as the Enterprise claim rule. */
export const ANALYTICS_DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Where a visitor came from, reduced to a channel. Never the referring URL. */
export const ACQUISITION_CHANNELS = ['search', 'ai_assistant', 'social', 'direct', 'other'] as const;
export type AcquisitionChannel = (typeof ACQUISITION_CHANNELS)[number];

const PUBLIC_LANDING_ROUTES = [
  '/plans', '/enterprise', '/partners', '/partners/terms', '/faq', '/compare',
  '/pastebin-alternative', '/universal-clipboard', '/ai-file-sharing',
  '/claude-code-file-sharing', '/privacy', '/terms', '/refunds',
];
const PRIVATE_LANDING_PREFIXES = new Set(['a', 'c', 'j', 'n', 's', 'v']);
const ANALYTICS_LANDING_PATHS = ['', '/en', '/pt'].flatMap((prefix) => [
  prefix || '/',
  ...PUBLIC_LANDING_ROUTES.map((route) => `${prefix}${route}`),
  `${prefix}/:id`,
  ...[...PRIVATE_LANDING_PREFIXES].map((route) => `${prefix}/${route}/:id`),
]).concat('/que-es-zas-red', '/en/what-is-zas-red', '/pt/o-que-e-zas-red');
const KNOWN_ANALYTICS_LANDINGS = new Set(ANALYTICS_LANDING_PATHS);

/** Accept a pathname and retain only known pages and redacted route shapes. */
export function normalizeAnalyticsLandingPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !/^\/(?!\/)[^?#\s\\]{0,1024}$/.test(raw)) return undefined;
  const path = raw.replace(/\/+$/, '') || '/';
  if (KNOWN_ANALYTICS_LANDINGS.has(path)) return path;

  const [, first, next] = path.split('/');
  const locale = first === 'en' || first === 'pt' ? `/${first}` : '';
  const route = locale ? next : first;
  return PRIVATE_LANDING_PREFIXES.has(route) ? `${locale}/${route}/:id` : `${locale}/:id`;
}

/** Assistants that cite or send people to a page. Checked before search, so
 *  `gemini.google.com` is not Google search and `copilot.microsoft.com` is not Bing. */
const AI_ASSISTANT_HOSTS = [
  'chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'claude.ai',
  'gemini.google.com', 'copilot.microsoft.com', 'grok.com',
];

function hostIs(host: string, root: string): boolean {
  return host === root || host.endsWith(`.${root}`);
}

function isAiAssistantHost(host: string): boolean {
  return AI_ASSISTANT_HOSTS.some((root) => hostIs(host, root));
}

function isSearchHost(host: string): boolean {
  if (host === 'google.com' || host.endsWith('.google.com') || host.startsWith('google.') || host.includes('.google.')) return true;
  if (host === 'yahoo.com' || host.startsWith('yahoo.') || host.includes('.yahoo.')) return true;
  if (host.startsWith('yandex.') || host.includes('.yandex.') || host === 'yandex.com' || host === 'yandex.ru') return true;
  return ['bing.com', 'duckduckgo.com', 'ecosia.org', 'baidu.com', 'brave.com', 'search.brave.com']
    .some((root) => hostIs(host, root));
}

function isSocialHost(host: string): boolean {
  if (host === 'x.com' || host.endsWith('.x.com') || host === 't.co' || host.endsWith('.t.co')) return true;
  return [
    'facebook.com', 'instagram.com', 'twitter.com', 'linkedin.com', 'reddit.com',
    'whatsapp.com', 'telegram.org', 'telegram.me', 't.me', 'tiktok.com',
    'youtube.com', 'youtu.be', 'news.ycombinator.com',
  ].some((root) => hostIs(host, root));
}

/** The registrable host of an external referrer, or null. `www.` is dropped.
 *  A same-origin referrer, a path, and anything that is not a domain are dropped:
 *  the path of a search or a private route is not kept. */
export function externalReferrerDomain(referrer: string, origin?: string): string | null {
  if (!referrer) return null;
  let host = referrer.trim().toLowerCase();
  if (host.includes('://') || host.startsWith('//')) {
    let url: URL;
    try { url = new URL(referrer); } catch { return null; }
    if (origin && url.origin === origin) return null;
    host = url.hostname.toLowerCase();
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');
  return ANALYTICS_DOMAIN.test(host) ? host : null;
}

/** Channel of a referrer URL or a bare domain. Empty and same-origin are `direct`. */
export function acquisitionChannel(referrer: string, origin?: string): AcquisitionChannel {
  if (!referrer) return 'direct';
  if (origin) {
    try {
      if (new URL(referrer).origin === origin) return 'direct';
    } catch { /* a bare domain has no origin to compare */ }
  }
  const host = externalReferrerDomain(referrer, origin);
  if (!host) return referrer.trim() ? 'other' : 'direct';
  if (isAiAssistantHost(host)) return 'ai_assistant';
  if (isSearchHost(host)) return 'search';
  if (isSocialHost(host)) return 'social';
  return 'other';
}

/** The domain of an email address, or null. Never the address itself. */
export function emailDomainOf(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const at = email.lastIndexOf('@');
  if (at < 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
  return ANALYTICS_DOMAIN.test(domain) ? domain : null;
}

const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'yahoo.com', 'ymail.com', 'aol.com', 'proton.me',
  'protonmail.com', 'pm.me', 'gmx.com', 'mail.com', 'hey.com', 'fastmail.com',
  'fastmail.fm', 'zoho.com', 'yandex.com', 'mail.ru', 'qq.com', '163.com', 'tuta.com',
  'tutanota.com', 'duck.com', 'privaterelay.appleid.com',
]);

/** Whether a domain belongs to a public mail service (gmail.com, outlook.com,
 * ...): an address there names a person, not a company. */
export function isPublicEmailDomain(domain: string): boolean {
  return PUBLIC_EMAIL_DOMAINS.has(domain.trim().toLowerCase());
}

/** What kind of address an email is. `disposable` is known only to the
 *  server (its list is too large for the browser); a client that receives
 *  `email_disposable` from the code request reports it. */
export type EmailType = 'corporate' | 'free' | 'disposable';
export function emailTypeOf(domain: string | null, disposable = false): EmailType | null {
  if (!domain) return null;
  if (disposable) return 'disposable';
  return isPublicEmailDomain(domain) ? 'free' : 'corporate';
}

/** Zas's own domain and its subdomains: internal QA, probes and test
 *  organizations. Events from them carry `is_test: true`. */
export function isInternalDomain(domain: unknown): boolean {
  return typeof domain === 'string' && (domain === 'zas.red' || domain.endsWith('.zas.red'));
}

/** A campaign whose source says it is ours: a probe or an internal test. */
export function isInternalCampaign(source: unknown): boolean {
  return source === 'probe' || source === 'internal' || source === 'test';
}

/** An account Zas made for its own checks: the AI pilot's synthetic probe
 *  (`ai-pilot-probe-<uuid>`) and any id that starts with `probe`. */
export function isTestAccountId(uid: unknown): boolean {
  return typeof uid === 'string' && (uid.startsWith('ai-pilot-probe-') || /^probe[_-]/.test(uid));
}

/** How an account signed in, from the Firebase `sign_in_provider` claim.
 *  An anonymous session (`anon_` uid) is `anonymous` whatever the claim says. */
export type AuthMethod = 'anonymous' | 'email' | 'google' | 'apple' | 'other';
export function authMethodOf(provider: unknown, anonymous: boolean): AuthMethod {
  if (anonymous) return 'anonymous';
  if (provider === 'google.com') return 'google';
  if (provider === 'apple.com') return 'apple';
  if (provider === 'password' || provider === 'emailLink') return 'email';
  return 'other';
}

/** A user agent that announces automation: headless browsers, crawlers,
 *  link scanners and scripts. Mail security scanners (Safe Links, Mimecast,
 *  Proofpoint, Barracuda) usually run a headless browser, so the page they
 *  load reports `is_bot`; one that runs no script reports nothing at all. */
const BOT_USER_AGENT = /headless|phantomjs|puppeteer|playwright|selenium|lighthouse|bot\b|bot\/|crawl|spider|slurp|preview|scanner|python-requests|python-urllib|aiohttp|curl\/|wget\/|go-http-client|okhttp|java\/|libwww|httpclient|axios\/|node-fetch|undici|mimecast|proofpoint|barracuda|safelinks|urldefense|appengine-google|google-safety|playstore-google|googleother|google-inspectiontool|google-read-aloud|mediapartners-google|apis-google|feedfetcher|facebookexternalhit|whatsapp|slackbot|discordbot|linkedinbot|skypeuripreview|microsoftpreview|bingpreview/i;
export function isBotUserAgent(userAgent: unknown): boolean {
  return typeof userAgent !== 'string' || userAgent.trim() === '' || BOT_USER_AGENT.test(userAgent);
}

/** The kind of item a share shows, from its MIME type. Never the type itself. */
export type ShareKind = 'video' | 'audio' | 'image' | 'pdf' | 'file' | 'text';
export function shareKindOf(kind: unknown, mime: unknown): ShareKind {
  if (kind === 'text') return 'text';
  const type = typeof mime === 'string' ? mime.toLowerCase() : '';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('image/')) return 'image';
  if (type === 'application/pdf') return 'pdf';
  return 'file';
}

export const PRODUCT_EVENTS = [
  'account_created',
  'account_upgraded',
  'item.created',
  'item.downloaded',
  'item.copied',
  'item.shared',
  'item.pinned',
  'item.unpinned',
  'item.deleted',
  'item.departed',
  'channel_shared',
  'channel_mode_set',
  'invite_created',
  'invite_link_copied',
  'invite_qr_shown',
  'invite_system_sheet_opened',
  'invite_joined',
  'invite_converted',
  // Invitation prompts. Client only, and only on ordinary routes: /j/ and /s/
  // never send them. `surface` is a closed place name, never a channel.
  'invite_prompt_shown',
  'invite_prompt_clicked',
  'invite_prompt_dismissed',
  'channel.invite_preview',
  'channel.invite_accept',
  'channel.invite_signin',
  'enterprise.invite_preview',
  'enterprise.invite_identity',
  'enterprise.invite_signin',
  'enterprise.invite_account_switch',
  'enterprise.invite_attach',
  'enterprise.invite_accept',
  'enterprise.invite_admin',
  'enterprise.signin',
  // The Paddle overlay opened. Client only; the webhook owns what was charged.
  'checkout_started',
  'enterprise.alpha_waitlist',
  'enterprise.alpha_access',
  // `enterprise.org_create` (web) was retired on 2026-12-04: the server's
  // `enterprise.org_claimed` replaces it. Off this list, the browser drops it.
  'enterprise.workspace_opened',
  'enterprise.workspace_switched',
  'enterprise.channel_created',
  'enterprise.channel_members_added',
  ...ENTERPRISE_LIFECYCLE_EVENTS,
  // The partner program: one client event (the apply form opened) and the
  // server's own record of what happens next.
  'partner.apply_started',
  ...PARTNER_SERVER_EVENTS,
  'share_link_copied',
  'share_qr_shown',
  'share_system_sheet_opened',
  'share_opened',
  'share_served',
  'share_content_copied',
  'share_downloaded',
  'share_signin_click',
  // A recipient left the sales mailing (zas.red/unsubscribe). Server only.
  'email.unsubscribed',
  // A person arrived from the button of a lifecycle email (the day-1 reminder).
  'lifecycle_email.clicked',
  'share.saved',
  'share_bar_on',
  'share_bar_off',
  'upload.phase_timing',
  'transfer.started',
  'transfer.stage_started',
  'transfer.phase_timing',
  'transfer.slow',
  'transfer.finished',
  'auth.signin_started',
  'auth.signin_result',
  'auth.session_started',
  'auth.signed_out',
  'auth.session_lost',
  'auth.token_refresh_failed',
  'account_switch.started',
  'account_switch.completed',
  'account_switch.failed',
  'bootstrap.result',
  'direct_mode_set',
  'direct.offered',
  'direct.claimed',
  'direct.connected',
  'direct.completed',
  'direct.received',
  'direct.failed',
  'direct.fallback_started',
  'direct.fallback_ready',
  'direct.fallback_received',
  'direct.fallback_failed',
  'direct.fallback_aborted',
  'direct.too_big',
  'direct.saved_to_channel',
  'agent.pair_opened',
  'agent.pair_approved',
  'agent.pair_refused',
  'agent.paired',
  'agent.revoked',
  'agent.send',
  'agent.edit',
  'agent.replace',
  'agent.tool_call',
  // The public pages, which until now reported nothing at all: `capture_pageview`
  // is off, so a visitor who read the enterprise page and left was invisible.
  // These five are the funnel that ends at `enterprise.org_claimed`; the sixth
  // says how much of the home trailer people watched.
  'marketing.page_viewed',
  // The first real interaction (pointer, scroll, key, touch) on a public page.
  // A visit with no `marketing.engaged` is a bot, a link scanner, or a person
  // who left at once: count people as those who engaged.
  'marketing.engaged',
  'marketing.section_viewed',
  'marketing.scroll_depth',
  'marketing.cta_clicked',
  'marketing.language_switched',
  'marketing.video_progress',
  // The /universal-clipboard guide: what a viewer does with each demo, and how
  // long the page held them, sent once when the tab is hidden or closed.
  'marketing.video_interaction',
  'marketing.page_engagement',
  // File conversions: the one flow where a server reads a file, by request.
  // Format, size bucket and outcome only; never a name.
  'conversion.started',
  'conversion.completed',
  'conversion.failed',
  'conversion.expired',
  // Buzón (drop-off): a person with no account sends files to an organization.
  // Counts, size bucket and outcome only; never a name, a field value, a code
  // or which Buzón it was.
  'dropoff.page_viewed',
  'dropoff.upload_started',
  'dropoff.upload_completed',
  'dropoff.upload_refused',
  'dropoff.opened',
  'dropoff.paused',
  'dropoff.intake_accepted',
  // Pedido (request): staff ask one person outside for files and answers.
  // Counts, size bucket and outcome only; never a name, a label, an answer, a
  // file name, a code or which Pedido it was.
  'pedido.created',
  'pedido.page_viewed',
  'pedido.upload_completed',
  'pedido.upload_refused',
  'pedido.completed',
  'pedido.cancelled',
  // Zas Nearby (#35). The server writes them; none carries a token, a code,
  // a key or a name.
  'nearby_token_registered',
  'nearby_resolved',
  'nearby_offer_sent',
  'nearby_offer_accepted',
  'nearby_offer_declined',
  'nearby_offer_withdrawn',
  'nearby_offer_expired',
  'nearby_code_created',
  'nearby_code_claimed',
  'nearby_code_allowed',
  'nearby_code_denied',
  'nearby_code_expired',
  'nearby_refused',
  // Zas Nearby on the device (#38): what the server cannot see. Bluetooth, the
  // touch detector, the reads, the choices on screen, the feedback and the
  // timing. Web sends the QR half only; Android and iOS send all of them.
  ...NEARBY_CLIENT_EVENTS,
] as const;

export type ProductEvent = (typeof PRODUCT_EVENTS)[number];
export const SERVER_OWNED_PRODUCT_EVENTS = [
  'account_created',
  'account_upgraded',
  'item.departed',
  'invite_created',
  'invite_joined',
  'invite_converted',
  'share_opened',
  'share_served',
  'share_content_copied',
  'share_downloaded',
  'share_signin_click',
  'email.unsubscribed',
  'agent.send',
  'agent.edit',
  'agent.replace',
  'agent.tool_call',
  ...ENTERPRISE_LIFECYCLE_EVENTS,
  ...PARTNER_SERVER_EVENTS,
  'nearby_token_registered',
  'nearby_resolved',
  'nearby_offer_sent',
  'nearby_offer_accepted',
  'nearby_offer_declined',
  'nearby_offer_withdrawn',
  'nearby_offer_expired',
  'nearby_code_created',
  'nearby_code_claimed',
  'nearby_code_allowed',
  'nearby_code_denied',
  'nearby_code_expired',
  'nearby_refused',
] as const satisfies readonly ProductEvent[];

export type ServerProductEvent = (typeof SERVER_OWNED_PRODUCT_EVENTS)[number];
export type ClientProductEvent = Exclude<ProductEvent, ServerProductEvent>;

const SERVER_OWNED_PRODUCT_EVENT_SET = new Set<ProductEvent>(SERVER_OWNED_PRODUCT_EVENTS);
export const CLIENT_PRODUCT_EVENTS = PRODUCT_EVENTS.filter(
  (event): event is ClientProductEvent => !SERVER_OWNED_PRODUCT_EVENT_SET.has(event),
);
export type AnalyticsScalar = string | number | boolean;
export type AnalyticsProperties = Record<string, AnalyticsScalar>;

type Rule =
  | { type: 'uuid' }
  | { type: 'boolean' }
  | { type: 'number'; min?: number }
  | { type: 'string'; values: ReadonlySet<string> }
  // Open text that must match a narrow shape: a domain, a slug, a campaign
  // tag, a timestamp. Used only where a closed list cannot name the value.
  | { type: 'pattern'; re: RegExp };

const bool: Rule = { type: 'boolean' };
const count: Rule = { type: 'number', min: 0 };
const oneOf = (...values: string[]): Rule => ({ type: 'string', values: new Set(values) });
const pattern = (re: RegExp): Rule => ({ type: 'pattern', re });
const uuid: Rule = { type: 'uuid' };
const domain = pattern(ANALYTICS_DOMAIN);
const isoTime = pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/);
const utmValue = pattern(UTM_VALUE);
const orgPlan = oneOf('trial', 'paid', 'expired', 'canceled', 'closed');
/** The last-touch campaign tags, on every step of the claim funnel. */
const utmProperties: Readonly<Record<string, Rule>> = Object.fromEntries(UTM_KEYS.map((key) => [key, utmValue]));
/** The first-touch campaign tags, where the funnel starts and where money arrives. */
const ftUtmProperties: Readonly<Record<string, Rule>> = Object.fromEntries(FIRST_TOUCH_KEYS.map((key) => [key, utmValue]));
const emailType = oneOf('corporate', 'free', 'disposable');
/** `is_bot`: a headless browser or a known scanner. `is_test`: internal QA, a
 *  probe, or an address or organization on zas.red. Both appear only when true. */
const trafficProperties: Readonly<Record<string, Rule>> = { is_bot: bool, is_test: bool };
/** Present (true) on an organization of Zas itself (zas.red). */
const orgProperties: Readonly<Record<string, Rule>> = { org_id: uuid, org_domain: domain, is_test: bool };
const accountType = oneOf('anonymous', 'named');
const authMethod = oneOf('anonymous', 'email', 'google', 'apple', 'other');
const acquisitionChannelRule = oneOf(...ACQUISITION_CHANNELS);
const landingPathRule = oneOf(...ANALYTICS_LANDING_PATHS);
/** First touch kept from the first page: campaign tags, the masked landing
 *  route, the referring domain, and its channel. */
const firstTouchProperties: Readonly<Record<string, Rule>> = {
  ...ftUtmProperties,
  ft_referring_domain: domain,
  ft_landing_path: landingPathRule,
  ft_channel: acquisitionChannelRule,
};
/** What `account_created` and `account_upgraded` may carry. An anonymous
 *  account has only `account_type`, `auth_method`, `is_test` and the platform:
 *  it is counted under a random one-time id, never its session id. */
const accountProperties: Readonly<Record<string, Rule>> = {
  account_type: accountType,
  auth_method: authMethod,
  email_domain: domain,
  email_type: emailType,
  org_domain: domain,
  is_test: bool,
  ...firstTouchProperties,
};
const billingInterval = oneOf('day', 'week', 'month', 'year');
const currencyCode = pattern(/^[A-Z]{3}$/);
/** What a Paddle charge is allowed to say. `plan` here is the product
 *  (`enterprise`), not the storage plan and not the organization group plan. */
const paymentProperties: Readonly<Record<string, Rule>> = {
  ...orgProperties,
  ...firstTouchProperties,
  plan: oneOf('enterprise'),
  interval: billingInterval,
  amount: count,
  currency: currencyCode,
};
const paddleTransactionId = pattern(/^txn_[a-z0-9]{10,40}$/);
const shareIdRule = pattern(/^[0-9a-f]{32}$/);
const shareOwnerKind = oneOf('personal', 'organization', 'partners');
const shareKind = oneOf('video', 'audio', 'image', 'pdf', 'file', 'text');
/** A partner is named by an opaque id (a Firebase uid: letters and digits).
 *  Never an email, a name or a company. */
const partnerId = pattern(/^[A-Za-z0-9_-]{8,128}$/);
/** The properties every partner server event may carry. Money is never one. */
const partnerProperties: Readonly<Record<string, Rule>> = {
  partner_id: partnerId,
  founding: bool,
  // Present (true) on a test or internal partner, so a report can leave it out.
  is_test: bool,
  // The campaign tags of the partner's application.
  ...utmProperties,
  billing_mode: oneOf('zas', 'partner'),
  seats: count,
  period: pattern(/^\d{4}-(?:0[1-9]|1[0-2])$/),
};

const sizeBucket = oneOf('lt_1mb', '1_10mb', '10_100mb', '100_512mb', '512mb_5gb', 'gt_5gb');
const itemKind = oneOf('file', 'text');
const itemKindOrUnknown = oneOf('file', 'text', 'unknown');
const role = oneOf('sender', 'receiver');
const candidateType = oneOf('', 'host', 'srflx', 'relay', 'prflx', 'other');
const enterpriseRole = oneOf('owner', 'admin', 'billing_admin', 'member', 'guest');
const agentKind = oneOf('claude_code', 'codex', 'other');
/** Which half of the pairing handoff the person ended on. `unknown` is a
 *  protocol-1 pairing, where the code was always typed. */
const pairHandoff = oneOf('loopback', 'manual', 'unknown');

/** Which public page an event happened on. Closed, and deliberately not read
 *  from the URL: `$current_url` is masked before it leaves the browser, and a
 *  funnel that depends on parsing a masked string is a funnel that breaks
 *  quietly the next time the mask changes. */
const conversionSource = oneOf('docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'pptx', 'ppt', 'odp', 'md', 'image');
const conversionReason = oneOf(
  'too_large', 'bad_input', 'unsupported', 'timeout', 'unavailable',
  'limit', 'download', 'upload', 'send', 'key_missing', 'other',
);
const dropoffRefusal = oneOf(
  'challenge_failed', 'challenge_unavailable', 'try_later', 'file_too_large', 'kind_not_accepted',
  'too_many_files', 'paused', 'closed', 'key_mismatch', 'network', 'other',
);
const pedidoRefusal = oneOf('try_later', 'file_too_large', 'too_many_files', 'ended', 'pedido_full', 'key_mismatch', 'network', 'other');
const marketingSurface = oneOf('home', 'download', 'plans', 'enterprise', 'app', 'clipboard_guide', 'ai_files', 'claude_code', 'what_is', 'partners', 'partner_terms');

/** The ten demos on /universal-clipboard, named apart from their files and
 *  from the section ids, which differ by language. */
export const GUIDE_DEMOS = [
  'code_snippet', 'share_sheet', 'many_files', 'direct', 'live_activity',
  'pin', 'share_link', 'readonly_channel', 'agent_pair', 'agent_revoke',
] as const;

/** The guide's blocks, the same in every language: its header, contents,
 *  the four parts, one block per demo and the sections that follow. */
export const GUIDE_SECTIONS = [
  'hero', 'toc', 'what_is', 'part_copy', 'part_files', 'part_people', 'part_agents',
  ...GUIDE_DEMOS.map((d) => `case_${d}`),
  'compare', 'limits', 'privacy', 'questions', 'final', 'docs',
] as const;

/** What a guide click points at: a section (contents link, copied text), a
 *  docs topic, another page of the site, or an app store. */
const guideTarget = oneOf(
  ...GUIDE_SECTIONS,
  'docs_start', 'docs_direct', 'docs_channels', 'docs_agent_connect', 'docs_agent_grants', 'docs_limits',
  'home', 'compare', 'faq', 'plans', 'pastebin',
  'app_store', 'google_play',
  'es-AR', 'pt-BR', 'en',
);

/** A block of one of those pages. `enterprise_band` is the Enterprise section
 *  that closes the home page and `/plans`; `trailer` is the home video; the
 *  rest are sections of `/enterprise` itself, in the order the page puts them in. */
const marketingSection = oneOf(
  'enterprise_band', 'hero', 'what', 'benefits', 'agents', 'fit', 'billing', 'signin', 'trailer',
  // The partner landing.
  'who', 'economics', 'examples', 'how', 'prepared', 'faq', 'hero_cta', 'footer_cta',
  ...GUIDE_SECTIONS,
);

/** Every link and button on those pages that leads somewhere we care about. */
const marketingCta = oneOf(
  'see_enterprise', 'see_plans', 'contact', 'start_org', 'sign_in',
  'open_console', 'switch_language', 'footer_home', 'play_trailer', 'get_app', 'dismiss_app_banner',
  // The guide's own links.
  'toc_link', 'open_app', 'docs_link', 'related_link', 'brand_home', 'copy_text',
);

/** Where on the page the thing that was clicked sits. Two CTAs can carry the
 *  same name in different places — "contact" is in the band, the hero and the
 *  footer — and which one people use is the whole question. */
const marketingPlacement = oneOf('nav', 'hero', 'band', 'fit', 'billing', 'signin', 'footer', 'menu', 'limit', 'trailer', 'app_banner', 'toc', 'article', 'table', 'final', 'docs');

const marketingVideo = oneOf('trailer', ...GUIDE_DEMOS);

/** How the visitor arrived, in buckets. Never the referring URL: a full
 *  referrer is a browsing history. `ai_assistant` is the assistants in
 *  `ACQUISITION_CHANNELS`; `internal` is a same-site referrer, which `channel`
 *  calls `direct`.
 *
 *  The property is called `arrival`, not `referrer`. The browser sanitizer
 *  puts every property whose name matches /url|path|referr/ through the URL
 *  mask, which fails closed: `search` came out as `/:id`. A bucket is not a
 *  URL, so it must not be named like one. `channel` is the same idea without
 *  `internal`. */
const arrivalKind = oneOf('direct', 'internal', 'search', 'ai_assistant', 'social', 'other');

const uiLocale = oneOf('es-AR', 'pt-BR', 'en');

/** Where the workspace sign-in card was shown. A handoff is an employee
 *  following a link their company sent; the page is a company evaluating Zas.
 *  Reading the two together as one number would hide both. */
const signinContext = oneOf('page', 'alpha_access', 'handoff_site', 'handoff_share');

/** The sixteen MCP tools, without their `zas_` prefix. The agent package holds
 *  its registered tools against this list, so a tool added there and not here
 *  fails a test instead of arriving as a property nobody kept. */
export const AGENT_TOOL_NAMES = [
  'status', 'pair', 'send_file', 'send_note', 'send_direct', 'send_direct_fallback',
  'receive_direct', 'receive_direct_fallback', 'list_items', 'get_item', 'jobs',
  'edit_item', 'replace_file', 'list_listeners', 'run_job', 'job_result',
] as const;

/** The agent's closed error vocabulary (`SENTENCES` in `agent/src/errors.ts`),
 *  plus `none` for a call that worked and `other` for anything outside the
 *  set. It lives here because a property value has to be a closed list before
 *  it reaches PostHog, and shared cannot import the agent package. */
export const AGENT_ERROR_CODES = [
  'none', 'other',
  'identity_corrupt', 'not_paired', 'internal', 'agent_forbidden', 'agent_revoked',
  'grant_missing', 'not_found', 'invalid_cap', 'write_failed', 'send_forbidden',
  'read_forbidden', 'direct_mode', 'not_direct_mode', 'not_claimed', 'no_offer',
  'offer_taken', 'direct_cancelled', 'direct_failed', 'direct_not_failed',
  'file_changed', 'webrtc_unavailable', 'fallback_unavailable', 'key_stale',
  'quota_exceeded', 'rate_limited', 'file_too_big', 'duplicate', 'pairing_expired',
  'pairing_cancelled', 'claim_mismatch', 'pairing_not_approved', 'pairing_claimed',
  'agent_limit', 'grant_limit', 'feature_disabled', 'upload_failed', 'oprf_failed',
  'network', 'sign_in_failed', 'bad_signature', 'missing_token',
  // An agent changing its own items (2026-09-09).
  'not_yours', 'stale', 'not_a_note', 'not_a_file', 'item_shared',
] as const;

/** How long a tool call took, as the four buckets `agent.tool_call` documents.
 *  A duration in milliseconds would be a fine number and a poor property: it
 *  is one more digit of a person's working day than the question needs. */
export function agentDurationBucket(ms: number): string {
  if (ms < 1_000) return 'lt_1s';
  if (ms < 10_000) return '1_10s';
  if (ms < 60_000) return '10_60s';
  return 'gt_60s';
}

const transferErrorCode = oneOf('none', 'network', 'timeout', 'authorization', 'storage', 'crypto', 'worker', 'other');

// A new random UUID per attempt; never a storage, content, or queue identifier.
const transferProperties: Readonly<Record<string, Rule>> = {
  transfer_id: { type: 'uuid' },
  item_kind: oneOf('file', 'text', 'code', 'link', 'unknown'),
  transport: oneOf('storage', 'manifest', 'direct', 'fallback'),
  cache_hit: bool,
  telemetry_version: count,
  direction: oneOf('upload', 'download'),
  purpose: oneOf('send', 'download', 'preview', 'export'),
  scope: oneOf('personal', 'organization'),
  size_bucket: sizeBucket,
  stage: oneOf('staging', 'encrypting', 'uploading', 'finishing', 'authorization', 'downloading', 'decrypting', 'assembling'),
  duration_ms: count,
  bytes_completed: count,
  size_bytes: count,
  foreground: bool,
  online: bool,
  outcome: oneOf('success', 'failure', 'cancelled'),
  error_code: transferErrorCode,
  timing_mode: oneOf('wall', 'cumulative_work'),
};

// Every Nearby client event carries these four. `nearby_session` is a fresh
// random UUID per flow, linked to no server id: it only joins the steps.
const nearbyOutcome = oneOf('ok', 'refused', 'network');
const nearbyRefusal = oneOf(...NEARBY_REFUSAL_CODES);
/** RSSI, dB margins and platform status numbers can be negative. */
const signed: Rule = { type: 'number' };
const nearby = (props: Readonly<Record<string, Rule>>): Readonly<Record<string, Rule>> => ({
  nearby_session: { type: 'uuid' },
  role,
  method: oneOf('touch', 'qr'),
  t_ms: count,
  ...props,
});

const NEARBY_CLIENT_RULES: Record<NearbyClientEvent, Readonly<Record<string, Rule>>> = {
  'nearby.session_started': nearby({
    entry: oneOf('item_menu', 'item_detail', 'rail', 'menu', 'shortcut', 'tile', 'control', 'app_link', 'intent_extra', 'offer', 'browser'),
    bt_state: oneOf('on', 'off', 'unauthorized', 'unsupported'),
  }),
  'nearby.permission_result': nearby({ result: oneOf('granted', 'denied', 'already'), prompt_ms: count }),
  'nearby.bluetooth_enable_result': nearby({ result: oneOf('on', 'declined') }),
  'nearby.advertising': nearby({
    state: oneOf('started', 'failed', 'stopped'),
    error_code: signed,
    reason: oneOf('background', 'workspace_switch', 'bt_off', 'signed_out', 'user'),
  }),
  'nearby.token_failed': nearby({ code: oneOf('rate_limited', 'network', 'other'), attempt: count }),
  'nearby.connect_received': nearby({ count_in_session: count }),
  'nearby.scan_summary': nearby({
    outcome: oneOf('touched', 'ambiguous', 'none', 'cancelled'),
    devices_seen: count,
    readings: count,
    max_rssi: signed,
    scan_ms: count,
  }),
  'nearby.touch_detected': nearby({ median_rssi: signed, hold_ms: count, rivals: count, margin_db: signed, ms_since_scan: count }),
  'nearby.touch_ambiguous': nearby({ candidates: count, margin_db: signed }),
  'nearby.candidate_picked': nearby({ picked_rank: { type: 'number', min: 1 }, decide_ms: count }),
  'nearby.carrier_read': nearby({
    outcome: oneOf('ok', 'timeout', 'disconnected', 'no_service', 'bad_length', 'gatt_error'),
    gatt_status: signed,
    mtu: count,
    duration_ms: count,
    attempt: count,
  }),
  'nearby.resolved': nearby({ outcome: nearbyOutcome, refusal: nearbyRefusal, key_check: oneOf('match', 'mismatch'), duration_ms: count }),
  'nearby.face_shown': nearby({ touch_to_face_ms: count }),
  'nearby.confirm_result': nearby({ result: oneOf('send', 'not_now', 'closed'), decide_ms: count }),
  'nearby.offer_sent': nearby({ outcome: nearbyOutcome, refusal: nearbyRefusal, reused: bool, duration_ms: count }),
  'nearby.item_copied': nearby({
    outcome: oneOf('ok', 'failed'),
    kind: itemKind,
    size_bucket: sizeBucket,
    // The transfer vocabulary: the copy is a transfer, and mobile has it already.
    error_code: transferErrorCode,
    duration_ms: count,
  }),
  'nearby.offer_shown': nearby({ has_preview: bool, offer_age_ms: count }),
  'nearby.offer_answered': nearby({ answer: oneOf('accept', 'decline', 'dismissed', 'expired'), keep: bool, decide_ms: count }),
  'nearby.answer_seen': nearby({ answer: oneOf('accepted', 'declined', 'no_answer'), wait_ms: count }),
  'nearby.code_shown': nearby({ refresh: oneOf('first', 'timer', 'manual', 'expired') }),
  // `browser` is the web: the /n/ page opened in a browser, not in an app.
  'nearby.link_opened': nearby({ source: oneOf('app_link', 'universal_link', 'intent_extra', 'browser'), signed_in: bool, has_key: bool }),
  'nearby.card_state': nearby({ state: oneOf('ready', 'expired', 'done', 'taken', 'no_key', 'error') }),
  'nearby.claim_sent': nearby({ outcome: nearbyOutcome, refusal: nearbyRefusal, keep: bool }),
  // `outcome` is the allow or deny call itself; a copy after it fails apart.
  'nearby.claim_decided': nearby({ decision: oneOf('allow', 'deny'), outcome: nearbyOutcome, refusal: nearbyRefusal, decide_ms: count, existing: bool }),
  'nearby.claim_answer': nearby({ answer: oneOf('allowed', 'denied', 'taken', 'expired'), wait_ms: count }),
  'nearby.feedback': nearby({
    moment: oneOf('found', 'ambiguous', 'request', 'accepted', 'delivered', 'declined', 'error'),
    haptic: oneOf('rich', 'basic', 'none'),
    sound: oneOf('played', 'muted', 'off'),
  }),
  'nearby.session_ended': nearby({
    outcome: oneOf('delivered', 'declined', 'denied', 'no_answer', 'cancelled', 'failed', 'abandoned'),
    fail_step: oneOf(...NEARBY_CLIENT_EVENTS),
    fail_code: oneOf(...NEARBY_FAIL_CODES),
    total_ms: count,
    touch_to_delivered_ms: count,
  }),
};

const EVENT_PROPERTY_RULES: Record<ProductEvent, Readonly<Record<string, Rule>>> = {
  ...NEARBY_CLIENT_RULES,
  'transfer.started': transferProperties,
  'transfer.stage_started': transferProperties,
  'transfer.phase_timing': transferProperties,
  'transfer.slow': transferProperties,
  'transfer.finished': transferProperties,
  // Every new account, sent by the server at its first initialization. See
  // docs/analytics.md.
  account_created: accountProperties,
  // A named account created in a browser that had held an anonymous session.
  // The two are not linked: the session's id never reaches analytics.
  // `had_anonymous` is always true here: it names the fact the event stands for.
  account_upgraded: { ...accountProperties, had_anonymous: bool, from_type: oneOf('anonymous'), to_type: oneOf('named') },
  'item.created': { kind: itemKind, size_bytes: count, size_bucket: sizeBucket },
  'item.downloaded': { size_bytes: count, size_bucket: sizeBucket },
  'item.copied': {},
  'item.shared': { kind: itemKind },
  'item.pinned': { age_ms: count },
  'item.unpinned': {},
  'item.deleted': { age_ms: count, was_pinned: bool, kind: itemKindOrUnknown },
  'item.departed': {},
  channel_shared: {},
  channel_mode_set: { mode: oneOf('edit', 'view') },
  invite_created: {},
  invite_link_copied: {},
  invite_qr_shown: {},
  invite_system_sheet_opened: {},
  invite_joined: {
    // The same flag that decides the pin: true only on this account's first
    // shared-channel join. A later join, and a join by someone who already
    // had Zas, is false, so those do not count toward k.
    new_to_zas: bool,
    // Roster size before the join. Omitted for a hidden roster.
    member_count_bucket: oneOf('1', '2', '3-5', '6+'),
  },
  invite_converted: {
    new_to_zas: bool,
    member_count_bucket: oneOf('1', '2', '3-5', '6+'),
  },
  invite_prompt_shown: {
    surface: oneOf('first_channel', 'post_send', 'empty_state', 'share_sheet', 'settings', 'pin_modal', 'expiry_nudge', 'anon_viewer'),
  },
  invite_prompt_clicked: {
    surface: oneOf('first_channel', 'post_send', 'empty_state', 'share_sheet', 'settings', 'pin_modal', 'expiry_nudge', 'anon_viewer'),
  },
  invite_prompt_dismissed: {
    surface: oneOf('first_channel', 'post_send', 'empty_state', 'share_sheet', 'settings', 'pin_modal', 'expiry_nudge', 'anon_viewer'),
  },
  'channel.invite_preview': {
    outcome: oneOf('ready', 'unavailable', 'missing_key'),
    signed_in: bool,
  },
  'channel.invite_accept': {
    outcome: oneOf('started', 'completed', 'already_member', 'unavailable', 'failed'),
  },
  'channel.invite_signin': {
    stage: oneOf('link_requested', 'link_sent', 'link_completed', 'failed'),
  },
  'enterprise.invite_preview': {
    outcome: oneOf('pending', 'resumable', 'unavailable'),
    role: enterpriseRole,
  },
  'enterprise.invite_identity': {
    outcome: oneOf('matched', 'mismatched', 'unavailable', 'failed'),
  },
  'enterprise.invite_signin': {
    stage: oneOf('link_requested', 'link_sent', 'link_completed', 'failed'),
  },
  'enterprise.invite_account_switch': { stage: oneOf('started', 'completed', 'failed') },
  'enterprise.invite_attach': {
    stage: oneOf('link_requested', 'link_sent', 'verify_started', 'completed', 'address_taken', 'link_invalid', 'failed'),
  },
  'enterprise.invite_accept': {
    outcome: oneOf('started', 'completed', 'recovered', 'timeout', 'unavailable', 'email_mismatch', 'seat_limit', 'failed'),
    role: enterpriseRole,
    destination: oneOf('workspace', 'admin_console'),
    duration_ms: count,
  },
  'enterprise.invite_admin': {
    outcome: oneOf('created', 'email_sent', 'email_failed', 'reissued', 'revoked'),
    role: enterpriseRole,
    external: bool,
  },
  // The workspace sign-in card, wherever it is shown: the public enterprise
  // page, a `?site=` handoff from a customer domain, or a `?share=` link.
  'enterprise.signin': {
    ...utmProperties,
    ...ftUtmProperties,
    ...trafficProperties,
    // From `email_submitted` on: the domain of the address typed (never the
    // address), and whether it is a work, free or throwaway address.
    org_domain: domain,
    email_type: emailType,
    context: signinContext,
    stage: oneOf(
      'shown', 'email_submitted', 'email_sent', 'email_failed',
      'provider_clicked', 'link_completed', 'link_failed',
    ),
    provider: oneOf('google.com', 'apple.com', 'email_link', 'none'),
  },
  // Closed-alpha funnel. It intentionally names only a step: never an email,
  // password, password cohort, access token, or raw HTTP error.
  'enterprise.alpha_waitlist': { stage: oneOf('submitted', 'joined', 'failed') },
  'enterprise.alpha_access': { stage: oneOf('revealed', 'submitted', 'granted', 'denied') },
  // The Enterprise lifecycle, written by the server. Each event carries the
  // organization's id and claimed domain, and joins the `organization` group.
  // `source`: a self-serve create, a partner's prepared organization, or one
  // Zas prepared (sales). The first-touch tags come from the organization
  // record, written when it was created.
  // The organization was made, on its verified email domain: by its owner at
  // /enterprise (`self_serve`) or claimed from one prepared for them.
  'enterprise.org_claimed': {
    ...orgProperties,
    ...ftUtmProperties,
    seats: count,
    source: oneOf('self_serve', 'partner', 'sales'),
    partner_id: partnerId,
  },
  // Its own web domain (custom domain) answered the DNS check.
  'enterprise.domain_verified': { ...orgProperties },
  // A trial that became a paying plan: sent next to the first
  // `enterprise.subscription_started` of an organization still in its trial.
  'enterprise.trial_converted': {
    ...orgProperties,
    ...ftUtmProperties,
    partner_id: partnerId,
    seats: count,
    mrr_usd: count,
    plan: orgPlan,
  },
  'enterprise.trial_started': {
    ...orgProperties,
    ...ftUtmProperties,
    seats: count,
    trial_ends_at: isoTime,
    plan: orgPlan,
    source: oneOf('self_serve', 'partner', 'sales'),
    partner_id: partnerId,
  },
  // `invitee_domain` only, never the address. `external` when it differs from
  // the organization's own domain.
  'enterprise.member_invited': { ...orgProperties, invitee_domain: domain, external: bool, role: enterpriseRole },
  'enterprise.member_joined': { ...orgProperties, member_count: count, role: enterpriseRole, via: oneOf('invite', 'link') },
  'enterprise.trial_ending': { ...orgProperties, trial_ends_at: isoTime, days_left: count, seats: count },
  'enterprise.trial_expired': { ...orgProperties, trial_ends_at: isoTime, seats: count, plan: orgPlan },
  // The organization was closed by its owner or because its plan lapsed.
  // Its group gets `plan: closed` and `closed_at` in the same delivery.
  'enterprise.org_closed': { ...orgProperties, seats: count, plan: orgPlan, closed_at: isoTime, reason: oneOf('owner', 'plan_inactive', 'other') },
  'enterprise.subscription_started': {
    ...orgProperties,
    ...ftUtmProperties,
    partner_id: partnerId,
    seats: count,
    price_per_seat_usd: count,
    mrr_usd: count,
    billing_interval: oneOf('day', 'week', 'month', 'year'),
    status: oneOf('trialing', 'active', 'past_due'),
    plan: orgPlan,
  },
  // Every completed charge, from Paddle `transaction.completed`, once per
  // transaction (`invoice_id`). `amount` is in `currency`; `amount_usd` only
  // when the currency is USD. `is_first_payment` is the organization's first.
  'enterprise.subscription_paid': {
    ...orgProperties,
    ...ftUtmProperties,
    partner_id: partnerId,
    seats: count,
    amount: count,
    amount_usd: count,
    currency: currencyCode,
    billing_interval: oneOf('day', 'week', 'month', 'year'),
    is_first_payment: bool,
    invoice_id: paddleTransactionId,
    plan: orgPlan,
  },
  'enterprise.subscription_changed': { ...orgProperties, seats_before: count, seats_after: count, mrr_usd: count, plan: orgPlan },
  // Paddle does not say why a plan was cancelled. `effective` is false for a
  // cancellation scheduled for the end of the period, true once it has ended.
  'enterprise.subscription_canceled': { ...orgProperties, effective: bool, seats: count, plan: orgPlan },
  'enterprise.payment_failed': { ...orgProperties, seats: count, amount_usd: count },
  // Acquisition revenue. `amount` is in `currency` (major units). Activation
  // uses the subscription price times seats; a renewal uses the charged total.
  // Sum the two. Do not also sum `enterprise.subscription_paid`.
  'checkout_started': { ...firstTouchProperties, ...trafficProperties, plan: oneOf('enterprise') },
  'subscription_activated': paymentProperties,
  'subscription_renewed': paymentProperties,
  'subscription_canceled': { ...paymentProperties, effective: bool },
  'enterprise.ai_approval_configured': { ...orgProperties, enabled: bool },
  'enterprise.agent_revoked': { ...orgProperties, grants: count },
  'enterprise.workspace_opened': { role: enterpriseRole, first_visit: bool },
  'enterprise.workspace_switched': { destination: oneOf('personal', 'organization'), role: enterpriseRole },
  'enterprise.channel_created': { member_count: count },
  'enterprise.channel_members_added': { member_count: count },
  share_link_copied: {},
  share_qr_shown: {},
  share_system_sheet_opened: {},
  // The visitor who opened a share, sent by the server for the share page
  // (which loads no analytics script). `distinct_id` is the visitor: their
  // PostHog anonymous id, a random id this browser keeps, or their uid when
  // signed in. Never the key, the fragment or the file name.
  share_opened: {
    ...utmProperties,
    share_id: shareIdRule,
    share_kind: shareKind,
    owner_kind: shareOwnerKind,
    owner_org_domain: domain,
    viewer_signed_in: bool,
    viewer_org_domain: domain,
    is_bot: bool,
  },
  // The same open, counted for the share's owner (their funnel).
  share_served: { share_id: shareIdRule, owner_kind: shareOwnerKind, is_bot: bool },
  share_content_copied: {},
  share_downloaded: {},
  share_signin_click: {},
  // `distinct_id` is a random id per unsubscribe: no person, never the address.
  'email.unsubscribed': { source: oneOf('one_click', 'page', 'mailto'), recipient_domain: domain, is_test: bool },
  'lifecycle_email.clicked': { campaign: pattern(/^[a-z0-9_]{1,40}$/) },
  'share.saved': {},
  share_bar_on: {},
  share_bar_off: {},
  'upload.phase_timing': {
    stage: oneOf('staging', 'bootstrap', 'thumbnail', 'encrypting', 'uploading', 'finishing'),
    duration_ms: count,
    size_bucket: sizeBucket,
    outcome: oneOf('success', 'failure', 'cancelled'),
    attempt: { type: 'number', min: 1 },
  },
  'auth.signin_started': { provider: oneOf('google.com', 'apple.com') },
  'auth.signin_result': {
    provider: oneOf('google.com', 'apple.com'),
    outcome: oneOf('signed_in', 'cancelled', 'taken', 'failed', 'needs_link'),
    flow: oneOf('signin', 'link', 'connect'),
  },
  'account_switch.started': { operation: oneOf('remember', 'switch'), provider: oneOf('google.com', 'apple.com', 'email_link', 'qr', 'code') },
  'account_switch.completed': { operation: oneOf('remember', 'switch'), provider: oneOf('google.com', 'apple.com', 'email_link', 'qr', 'code') },
  'account_switch.failed': { operation: oneOf('remember', 'switch'), provider: oneOf('google.com', 'apple.com', 'email_link', 'qr', 'code') },
  'auth.session_started': { cold: bool },
  'auth.signed_out': { reason: oneOf('user', 'account_switch', 'abandoned_new_account', 'account_deleted') },
  'auth.session_lost': { session_age_ms: count, foreground: bool },
  'auth.token_refresh_failed': {
    code: oneOf('network', 'token_invalid', 'user_disabled', 'user_missing', 'rate_limited', 'internal', 'unknown'),
  },
  'bootstrap.result': {
    outcome: oneOf('offline', 'ok', 'timeout_warm', 'timeout', 'failed_warm', 'failed'),
    stage: oneOf('cached', 'done', 'unknown', 'keyring', 'account_init', 'listeners'),
    duration_ms: count,
    fault: oneOf('intercepted', 'offline', 'unknown'),
  },
  direct_mode_set: { on: bool },
  'direct.offered': { size_bucket: sizeBucket },
  // `via_agent`: the offer came from a paired agent's process, not from one
  // of the person's devices. The claim and the two receiver outcomes carry it.
  'direct.claimed': { size_bucket: sizeBucket, via_agent: bool },
  'direct.connected': { role, ms: count },
  'direct.completed': {
    via: oneOf('lan', 'wan', 'relay', 'unknown'),
    pair_local: candidateType,
    pair_remote: candidateType,
    connect_ms: count,
    duration_ms: count,
    size_bucket: sizeBucket,
    turn_urls_supplied: count,
    turn_urls_configured: count,
    restarts: count,
  },
  'direct.received': {
    via_agent: bool,
    via: oneOf('lan', 'wan', 'relay', 'unknown'),
    pair_local: candidateType,
    pair_remote: candidateType,
    connect_ms: count,
    duration_ms: count,
    size_bucket: sizeBucket,
    turn_urls_supplied: count,
    turn_urls_configured: count,
    restarts: count,
  },
  'direct.failed': {
    role,
    via_agent: bool,
    reason: oneOf(
      'peer_silent',
      'connect_timeout',
      'ice_failed',
      'disconnected',
      'peer_closed',
      'peer_abort',
      'signaling',
      'signal_send',
      'protocol',
      'sink',
      'transfer',
      'integrity',
      'too_big',
      'unknown',
    ),
    ms: count,
    ice_state: oneOf('', 'new', 'checking', 'connected', 'completed', 'failed', 'disconnected', 'closed'),
    gather_state: oneOf('', 'new', 'gathering', 'complete'),
    had_remote: bool,
    local_host: count,
    local_srflx: count,
    local_relay: count,
    remote_host: count,
    remote_srflx: count,
    remote_relay: count,
    turn_urls_supplied: count,
    turn_urls_configured: count,
    moved_bucket: sizeBucket,
    size_bucket: sizeBucket,
    restarts: count,
    // Whether the reporting tab was on screen when the run died — the lead a
    // slept machine or a frozen background tab leaves behind.
    visibility: oneOf('visible', 'hidden', 'prerender'),
  },
  'direct.fallback_started': { size_bucket: sizeBucket },
  'direct.fallback_ready': { size_bucket: sizeBucket, duration_ms: count, retries: count },
  'direct.fallback_received': { size_bucket: sizeBucket, duration_ms: count, retries: count },
  'direct.fallback_failed': {
    stage: oneOf('upload', 'download'),
    size_bucket: sizeBucket,
    retries: count,
  },
  'direct.fallback_aborted': {},
  'direct.too_big': { size_bucket: sizeBucket },
  'direct.saved_to_channel': { from: oneOf('waiting', 'failed'), size_bucket: sizeBucket },
  'agent.pair_opened': { ...firstTouchProperties, agent_kind: agentKind, protocol: count, replaces: bool },
  'agent.pair_approved': {
    ...firstTouchProperties,
    agent_kind: agentKind,
    destination: oneOf('new_channel', 'existing'),
    channels: count,
    handoff: pairHandoff,
  },
  'agent.pair_refused': {
    agent_kind: agentKind,
    step: oneOf('open', 'approve', 'claim'),
    reason: oneOf(
      'agent_limit', 'grant_limit', 'channel_limit', 'code_mismatch',
      'pairing_expired', 'pairing_cancelled', 'pairing_claimed', 'feature_disabled',
      'rate_limited', 'network', 'other',
    ),
  },
  'agent.paired': {
    ...firstTouchProperties,
    agent_kind: agentKind,
    destination: oneOf('new_channel', 'existing'),
    channels: count,
    handoff: pairHandoff,
    protocol: count,
  },
  'agent.revoked': { agent_kind: agentKind },
  'agent.send': { size_bucket: sizeBucket, agent_kind: agentKind },
  'agent.edit': { agent_kind: agentKind },
  'agent.replace': { size_bucket: sizeBucket, agent_kind: agentKind },
  // What the CLI reports after every tool call: the tool, whether it worked,
  // the code when it did not, and the version that answered. No path, no file
  // name, no channel, no sentence.
  'marketing.engaged': {
    ...utmProperties,
    ...trafficProperties,
    surface: marketingSurface,
    locale: uiLocale,
    trigger: oneOf('pointer', 'scroll', 'key', 'touch'),
    // Time from the page view to the first interaction.
    after_ms: count,
  },
  'marketing.page_viewed': {
    ...utmProperties,
    // First touch too, so a funnel that starts with the visit can be split
    // by the campaign that first brought the browser (`ft_utm_campaign`).
    ...firstTouchProperties,
    ...trafficProperties,
    surface: marketingSurface,
    locale: uiLocale,
    // Whether the URL carried a language prefix. `/en/enterprise` and
    // `/enterprise` are the same page in different languages, and which one
    // search sends people to is worth knowing on its own.
    prefixed: bool,
    signed_in: bool,
    arrival: arrivalKind,
    // This visit's referrer, as a channel and a domain. `$referrer` cannot
    // carry it: the URL mask reduces every external origin-only referrer to `/`.
    channel: acquisitionChannelRule,
    referring_domain: domain,
  },
  'partner.apply_started': { ...utmProperties, ...ftUtmProperties, ...trafficProperties, founding_open: bool },
  'partner.apply_submitted': partnerProperties,
  'partner.approved': partnerProperties,
  'partner.rejected': partnerProperties,
  'partner.deal_registered': partnerProperties,
  'partner.prepared_org_requested': partnerProperties,
  'partner.deal_won': partnerProperties,
  'partner.payout_settled': partnerProperties,
  'marketing.section_viewed': { surface: marketingSurface, section: marketingSection },
  'marketing.scroll_depth': {
    surface: marketingSurface,
    depth: oneOf('p25', 'p50', 'p75', 'p100'),
  },
  'marketing.cta_clicked': {
    ...utmProperties,
    ...trafficProperties,
    surface: marketingSurface,
    cta: marketingCta,
    placement: marketingPlacement,
    // Only the guide sends it: which entry, topic, page or store it was.
    target: guideTarget,
  },
  // `source` is the format converted from. `reason` is closed: the server's
  // five failure codes plus the steps that fail on the device.
  'conversion.started': { source: conversionSource, target: oneOf('pdf'), size_bucket: sizeBucket },
  'conversion.completed': { source: conversionSource, target: oneOf('pdf'), size_bucket: sizeBucket, duration_ms: count },
  'conversion.failed': { source: conversionSource, target: oneOf('pdf'), reason: conversionReason },
  'conversion.expired': { source: conversionSource },
  // `state` is what the page showed. `own_domain` is whether the address was
  // on the organization's domain.
  'dropoff.page_viewed': { state: oneOf('form', 'list', 'paused', 'not_found', 'key_mismatch'), own_domain: bool, signed_in: bool },
  'dropoff.upload_started': { file_count: count, size_bucket: sizeBucket, has_note: bool, fields_count: count },
  'dropoff.upload_completed': { file_count: count, size_bucket: sizeBucket, has_note: bool, duration_ms: count },
  'dropoff.upload_refused': { reason: dropoffRefusal },
  'dropoff.opened': { listed: bool, fields_count: count, origin: oneOf('channel', 'console') },
  'dropoff.paused': { origin: oneOf('channel', 'console') },
  'dropoff.intake_accepted': { file_count: count, outcome: oneOf('accepted', 'failed') },
  // `state` on the page is what the person saw; on a cancel it is what the
  // Pedido was when staff stopped it. `missing_required` counts the required
  // things still without an answer after the sending.
  'pedido.created': { things_count: count, required_count: count, has_message: bool, life_days: count, close_when_complete: bool },
  'pedido.page_viewed': { state: oneOf('form', 'ended', 'complete', 'not_found', 'key_mismatch'), signed_in: bool },
  'pedido.upload_completed': { file_count: count, answer_count: count, size_bucket: sizeBucket, duration_ms: count, things_count: count, missing_required: count },
  'pedido.upload_refused': { reason: pedidoRefusal },
  'pedido.completed': { things_count: count },
  'pedido.cancelled': { state: oneOf('not_opened', 'opened', 'partial', 'complete', 'closed', 'expired') },
  'marketing.language_switched': { surface: marketingSurface, from: uiLocale, to: uiLocale },
  // How far into a video the viewer got, once per milestone per page load.
  // `shape` is the cut that played (16:9 or 9:16); `muted` is whether the
  // sound was off when the milestone was reached.
  'marketing.video_progress': {
    surface: marketingSurface,
    video: marketingVideo,
    locale: uiLocale,
    shape: oneOf('h', 'v'),
    depth: oneOf('p25', 'p50', 'p75', 'p100'),
    muted: bool,
  },
  // Each thing a viewer does to a demo. `position_pct` is where in the clip
  // it happened (0-100); `watched_ms` is the time it had played so far in this
  // page load. `auto_pause` is the page pausing a clip scrolled out of view.
  'marketing.video_interaction': {
    surface: marketingSurface,
    video: marketingVideo,
    locale: uiLocale,
    action: oneOf('play', 'pause', 'resume', 'seek', 'replay', 'ended', 'auto_pause', 'fullscreen', 'error'),
    position_pct: count,
    watched_ms: count,
  },
  // Sent once, when the page is hidden or closed. Visible time only: a tab
  // left in the background does not count as reading.
  'marketing.page_engagement': {
    surface: marketingSurface,
    locale: uiLocale,
    engaged_ms: count,
    max_depth_pct: count,
    sections_seen: count,
    videos_started: count,
    videos_completed: count,
    clicks: count,
  },
  nearby_token_registered: {},
  nearby_resolved: {},
  nearby_offer_sent: { reused: bool },
  nearby_offer_accepted: { keep: bool },
  nearby_offer_declined: {},
  nearby_offer_withdrawn: {},
  nearby_offer_expired: {},
  nearby_code_created: {},
  nearby_code_claimed: { keep: bool },
  nearby_code_allowed: { existing: bool },
  nearby_code_denied: {},
  nearby_code_expired: {},
  nearby_refused: { code: oneOf(...NEARBY_REFUSAL_CODES), step: oneOf('token', 'resolve', 'offer', 'accept', 'code', 'claim', 'allow', 'send') },
  'agent.tool_call': {
    tool: oneOf(...AGENT_TOOL_NAMES),
    result: oneOf('ok', 'error'),
    code: oneOf(...AGENT_ERROR_CODES),
    agent_kind: agentKind,
    duration_bucket: oneOf('lt_1s', '1_10s', '10_60s', 'gt_60s'),
    version_major: count,
    version_minor: count,
    version_patch: count,
  },
};

// `server` is an event no client caused: a scheduled job (a lapsed plan that
// closes an organization).
const platformRule = oneOf('web', 'android', 'ios', 'agent', 'server', 'unknown');

function valid(rule: Rule, value: unknown): value is AnalyticsScalar {
  if (rule.type === 'uuid') return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  if (rule.type === 'boolean') return typeof value === 'boolean';
  if (rule.type === 'number') {
    return typeof value === 'number' && Number.isFinite(value) && (rule.min === undefined || value >= rule.min);
  }
  if (rule.type === 'pattern') return typeof value === 'string' && rule.re.test(value);
  return typeof value === 'string' && rule.values.has(value);
}

/** Keep only the documented properties for this event. `platform` is the one
 * common property and is itself a closed value. */
export function sanitizeProductEventProperties(
  event: ProductEvent,
  properties: unknown,
): AnalyticsProperties {
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return {};
  const input = properties as Record<string, unknown>;
  const rules = EVENT_PROPERTY_RULES[event];
  const output: AnalyticsProperties = {};
  for (const [key, value] of Object.entries(input)) {
    const rule = key === 'platform' ? platformRule : rules[key];
    if (rule && valid(rule, value)) output[key] = value;
  }
  return output;
}

const PERSON_PROPERTY_RULES: Readonly<Record<string, Rule>> = {
  // Storage plan, plus `enterprise` while this person owns a live Paddle
  // subscription. The webhook sets `enterprise`; a cancellation sets `free`.
  // The web client does not write `free`, or it would wipe `enterprise`.
  plan: oneOf('anon', 'free', 'pro', 'max', 'enterprise'),
  locale: oneOf('es-AR', 'pt-BR', 'en'),
  storage_bytes: count,
  // The domain of the account's email, never the address (see the privacy page).
  email_domain: domain,
  // The company: the email domain when it is a work address. Never set for a
  // free or throwaway address.
  org_domain: domain,
  email_type: emailType,
  // Last-touch campaign tags; the first touch goes in `$initial_utm_*` and
  // `ft_utm_*`, once (`$set_once`).
  ...utmProperties,
  ...Object.fromEntries(UTM_KEYS.map((key) => [`$initial_${key}`, utmValue])),
  ...ftUtmProperties,
  // Where the first page landed (a masked route such as `/enterprise`),
  // the domain that referred it, and that domain's channel.
  ft_landing_path: landingPathRule,
  ft_referring_domain: domain,
  ft_channel: acquisitionChannelRule,
  // Internal QA or a probe; set once, so a report can leave the person out.
  is_test: bool,
  // Set by the server at account creation (`account_created`).
  account_type: accountType,
  auth_method: authMethod,
  first_platform: oneOf('web', 'android', 'ios', 'agent', 'unknown'),
  created_at: isoTime,
};

const GROUP_PROPERTY_RULES: Readonly<Record<string, Rule>> = {
  domain,
  // PostHog shows `name` as the group's label. It is the domain: the display
  // name is text a person typed, and the domain says the same thing.
  name: domain,
  created_at: isoTime,
  plan: orgPlan,
  seats: count,
  trial_ends_at: isoTime,
  // Set once the organization is closed (`plan: closed`).
  closed_at: isoTime,
  // Zas's own test organizations (zas.red), so group insights can leave them out.
  is_test: bool,
};

/** The `organization` group's properties: a closed schema like the others. */
export function sanitizeOrganizationGroupProperties(properties: unknown): AnalyticsProperties {
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return {};
  const output: AnalyticsProperties = {};
  for (const [key, value] of Object.entries(properties as Record<string, unknown>)) {
    const rule = GROUP_PROPERTY_RULES[key];
    if (rule && valid(rule, value)) output[key] = value;
  }
  return output;
}

/** The plan word the group carries, from the stored billing status. */
export function organizationPlan(billingStatus: unknown): 'trial' | 'paid' | 'expired' | 'canceled' {
  if (billingStatus === 'trial_expired') return 'expired';
  if (billingStatus === 'cancelled' || billingStatus === 'suspended') return 'canceled';
  if (billingStatus === 'active' || billingStatus === 'past_due') return 'paid';
  return 'trial';
}

/** Person records have a smaller closed schema than events. */
export function sanitizeAnalyticsPersonProperties(properties: unknown): AnalyticsProperties {
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return {};
  const output: AnalyticsProperties = {};
  for (const [key, value] of Object.entries(properties as Record<string, unknown>)) {
    const rule = PERSON_PROPERTY_RULES[key];
    if (rule && valid(rule, value)) output[key] = value;
  }
  return output;
}

export function isProductEvent(value: string): value is ProductEvent {
  return (PRODUCT_EVENTS as readonly string[]).includes(value);
}

/** Agent-relayed events also remain client-capturable on web and mobile. */
export const AGENT_TRANSFER_EVENTS = ['transfer.started', 'transfer.stage_started', 'transfer.phase_timing', 'transfer.slow', 'transfer.finished'] as const;
export type AgentTransferEvent = typeof AGENT_TRANSFER_EVENTS[number];

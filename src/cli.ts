// The executable. Three things it can do: print its version, pair this
// profile's agent with a Zas account, or serve the MCP tools over stdio — which is what a
// coding agent starts it for, and what the two install snippets configure.
//
// Stdout belongs to the MCP transport. Every line this file writes for a person
// to read goes to stderr, because one stray `console.log` while serving is a
// protocol error in the client rather than a message anyone sees. The one
// exception is `--version`: it connects no transport, so its whole output is
// the answer, and a caller piping it deserves it on stdout.
import { realpathSync } from 'node:fs';
import { createInterface, type Interface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { isAgentKind, type AgentKind } from './shared/agent.js';
import { humanSentence, ZasError } from './errors.js';
import { defaultEndpoints, loadIdentity, loadPending, PROFILE_RE } from './identity.js';
import { isListenSub, LISTEN_SUBS, runListen, type ListenSub } from './listen/cli.js';
import { openInBrowser } from './open.js';
import { runPair } from './pair.js';
import { agentVersion, buildServer } from './server.js';
import { kindForProfile, packageName } from './snippets.js';
import { markNoticeShown, noticeShown, setTelemetry, TELEMETRY_NOTICE, telemetryLine } from './telemetry.js';
import { checkForUpdate, isReleaseInstall, launchStaged, setUpdates, verifiedStagedRelease, startUpdateChecks, updateLine } from './updates.js';

/** What a bare `zas-agent` and a bare `zas-agent pair` mean. The install
 *  snippets always pass `--profile`, so this only decides for someone typing
 *  the command by hand, and `kindForProfile` turns it into the kind the owner
 *  will see in the approval list. */
const DEFAULT_PROFILE = 'claude-code';

interface Parsed {
  command: 'serve' | 'pair' | 'listen' | 'telemetry' | 'updates' | 'update' | 'version' | 'help' | 'invalid';
  /** `listen` and the word after it. */
  listen?: ListenSub;
  profile: string;
  /** `telemetry on` and `telemetry off`. Absent means "say what it is now". */
  telemetry?: 'on' | 'off';
  updates?: 'on' | 'off';
  kind?: AgentKind;
  host?: string;
  unknown?: string;
  /** The line `invalid` prints before exiting 2. */
  message?: string;
  /** `--no-open`, or the ZAS_NO_OPEN env var: do not launch a browser. */
  noOpen?: boolean;
}

export function parseArgs(argv: string[]): Parsed {
  const parsed: Parsed = { command: 'serve', profile: DEFAULT_PROFILE };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    // `--flag=value` and `--flag value` both, because both are typed.
    const eq = arg.indexOf('=');
    const name = arg.startsWith('--') && eq > 0 ? arg.slice(0, eq) : arg;
    const inline = arg.startsWith('--') && eq > 0 ? arg.slice(eq + 1) : undefined;
    const take = (): string => (inline !== undefined ? inline : (argv[++i] ?? ''));
    if (name === 'pair') parsed.command = 'pair';
    else if (name === 'listen') {
      parsed.command = 'listen';
      parsed.listen = 'run';
      const next = argv[i + 1];
      if (isListenSub(next) && next !== 'run') { parsed.listen = next; i++; }
      else if (next !== undefined && !next.startsWith('--')) {
        return { ...parsed, command: 'invalid', message: `Unknown listen command "${next}". Use ${LISTEN_SUBS.filter((s) => s !== 'run').join(', ')}.` };
      }
    }
    else if (name === 'update') parsed.command = 'update';
    else if (name === 'updates') {
      parsed.command = 'updates';
      const next = argv[i + 1];
      if (next === 'on' || next === 'off') { parsed.updates = next; i++; }
      else if (next !== undefined && !next.startsWith('--')) {
        return { ...parsed, command: 'invalid', message: `Unknown update setting "${next}". Use "on" or "off".` };
      }
    }
    else if (name === 'telemetry') {
      parsed.command = 'telemetry';
      // The word after it is the setting, and only if it is one: `telemetry
      // --profile x` is a state question about that profile's machine, and a
      // typo is a question the person has to see, not a silent no-op.
      const next = argv[i + 1];
      if (next === 'on' || next === 'off') { parsed.telemetry = next; i++; }
      else if (next !== undefined && !next.startsWith('--')) {
        return { ...parsed, command: 'invalid', message: `Unknown telemetry setting “${next}”. Use “on” or “off”.` };
      }
    }
    else if (name === '--version' || name === '-v') parsed.command = 'version';
    else if (name === '--help' || name === '-h') parsed.command = 'help';
    else if (name === '--profile') {
      parsed.profile = take() || DEFAULT_PROFILE;
      if (!PROFILE_RE.test(parsed.profile)) {
        return { ...parsed, command: 'invalid', message: `Invalid profile: ${parsed.profile}` };
      }
    } else if (name === '--kind') {
      const kind = take();
      // An unreadable kind is a typo, and guessing `other` would pair an agent
      // the owner cannot recognise in the list. It stops instead.
      if (!isAgentKind(kind)) return { ...parsed, command: 'help', unknown: `--kind ${kind}` };
      parsed.kind = kind;
    } else if (name === '--no-open') parsed.noOpen = true;
    // A flag with nothing after it is not a blank host: `runPair` fills in
    // `hostname()` for `undefined`, and that name is how the owner recognises
    // the machine in the approval list.
    else if (name === '--host') parsed.host = take() || undefined;
    else return { ...parsed, command: 'help', unknown: arg };
  }
  return parsed;
}

const USAGE = [
  'zas-agent — send files and notes from a coding agent into your Zas channels.',
  '',
  '  zas-agent [--profile <name>]                serve the MCP tools over stdio',
  '  zas-agent pair [--profile <name>]           pair this agent with a Zas account',
  '                 [--kind claude_code|codex|other] [--host <name>] [--no-open]',
  '  zas-agent listen [--profile <name>]         run jobs sent to this machine (off until listen.json enables it)',
  '  zas-agent listen init|check|status|stop|unblock  set up, check, inspect, stop or unblock listen mode',
  '  zas-agent listen example                    show how to send a first job (plain words, an assistant, JSON)',
  '  zas-agent telemetry [on|off]                say what this machine reports, or change it',
  '  zas-agent updates [on|off]                  show or change automatic updates',
  '  zas-agent update                            stage the latest release for the next launch',
  '  zas-agent --version',
].join('\n');

/** The telemetry notice, once per machine, on the way into serving. Somebody
 *  who upgraded never runs `pair` again, so this is where they read it; it goes
 *  to stderr, where the client keeps its log.
 *
 *  Recording that it was printed writes a file, and that write is allowed to
 *  fail. A home that is read-only, or a directory another user owns, used to
 *  end the process here — before the client's `initialize` was answered, which
 *  it reports as "connection closed" with the cause in a log nobody opens. The
 *  notice is a courtesy; serving is the job. */
export function noticeOnServe(log: (line: string) => void): void {
  try {
    if (noticeShown()) return;
    log(TELEMETRY_NOTICE);
    markNoticeShown();
  } catch (e) {
    log(`Could not record that the notice was shown (${String((e as Error)?.message ?? e)}). Serving anyway.`);
  }
}

export async function main(argv: string[], log: (line: string) => void = (l) => console.error(l)): Promise<number> {
  const args = parseArgs(argv);

  if (args.command === 'version') {
    console.log(agentVersion());
    return 0;
  }

  if (args.command === 'invalid') {
    log(args.message ?? '');
    return 2;
  }

  if (args.command === 'help') {
    if (args.unknown) log(`Unknown argument “${args.unknown}”.`);
    log(USAGE);
    return args.unknown ? 2 : 0;
  }

  if (args.command === 'telemetry') {
    if (args.telemetry) setTelemetry(args.telemetry === 'on');
    markNoticeShown();
    log(telemetryLine());
    log(args.telemetry === 'off'
      ? `Nothing is sent. Turn it on again with: npx -y ${packageName()} telemetry on`
      : TELEMETRY_NOTICE);
    return 0;
  }

  if (args.command === 'updates') {
    if (args.updates) setUpdates(args.updates === 'on');
    log(updateLine(agentVersion()));
    log('Updates take effect on the next launch. Active transfers keep running.');
    return 0;
  }

  const released = isReleaseInstall(agentVersion(), import.meta.url);
  if (args.command === 'update') {
    if (!released) { log('Development checkouts do not update themselves.'); return 0; }
    try { log(await checkForUpdate(agentVersion(), true)); return 0; }
    catch { log('Update failed. The current agent is unchanged; check your network and npm installation, then retry.'); return 1; }
  }

  if (released) {
    const ready = await verifiedStagedRelease(agentVersion());
    if (ready) return launchStaged(ready.entry, argv);
  }

  try {
    defaultEndpoints();
    loadIdentity(args.profile);
    loadPending(args.profile);
  } catch (error) {
    log(humanSentence(error instanceof ZasError ? error : new ZasError('internal', 0)));
    return 1;
  }

  if (args.command === 'listen') {
    return runListen(args.listen ?? 'run', args.profile, { log, version: agentVersion() });
  }

  if (args.command === 'pair') {
    // Before the first request of the flow, and before a browser opens: a
    // person is at this terminal now, which is the only moment the notice is
    // certain to be read.
    log(TELEMETRY_NOTICE);
    log('');
    markNoticeShown();
    // A prompt only where somebody can answer it: an MCP client, a script or a
    // pipe has no person on stdin, and a question there would hang forever.
    let rl: Interface | null = null;
    const askCode = process.stdin.isTTY
      ? () => {
          rl ??= createInterface({ input: process.stdin, output: process.stderr });
          return new Promise<string>((resolve) => { rl!.question('Type the code shown in the browser: ', resolve); });
        }
      : undefined;
    const noOpen = args.noOpen === true || process.env.ZAS_NO_OPEN === '1';
    try {
      await runPair({
        profile: args.profile,
        kind: args.kind ?? kindForProfile(args.profile),
        ...(args.host !== undefined ? { host: args.host } : {}),
        webBase: process.env.ZAS_WEB_BASE || 'https://zas.red',
        apiBase: defaultEndpoints().api_base,
        log,
        ...(askCode ? { askCode } : {}),
        ...(noOpen ? {} : { open: openInBrowser }),
      });
    } catch (e) {
      const err = e instanceof ZasError ? e : new ZasError('internal', 0, String(e));
      log(humanSentence(err));
      return 1;
    } finally {
      // A question still open would hold stdin, and the process, forever.
      // The cast works around TypeScript narrowing `rl` to `null` here: the
      // only assignment it sees in this scope is the initializer, since the
      // other one lives inside `askCode`'s closure.
      (rl as Interface | null)?.close();
    }
    // `runPair`'s own last line already carries the install snippet for the
    // profile it paired and the kind it paired as; printing them again here
    // only doubled it.
    return 0;
  }

  noticeOnServe(log);
  const transport = new StdioServerTransport();
  await buildServer(args.profile).connect(transport);
  if (released) {
    const stop = startUpdateChecks(agentVersion(), log);
    const onclose = transport.onclose;
    transport.onclose = () => { stop(); onclose?.(); };
  }
  // The transport owns the process from here: it holds stdin open, and the
  // client closing it is what ends the run.
  return 0;
}

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return '';
  }
};

/** Whether this process was started as the executable, rather than imported by
 *  a test. Both sides are resolved through the filesystem because npm installs
 *  the bin as a symlink — `node_modules/.bin/zas-agent -> ../zas-agent/dist/cli.js`
 *  — and Node puts the *link* in `argv[1]` while `import.meta.url` names the
 *  real file. Comparing the two as strings made the installed command a no-op
 *  on macOS and Linux. */
export function isInvokedDirectly(argv1: string | undefined, selfUrl: string): boolean {
  if (argv1 === undefined || argv1 === '') return false;
  const entry = real(argv1);
  if (entry === '') return false;
  let self = '';
  try {
    self = real(fileURLToPath(selfUrl));
  } catch {
    return false;
  }
  return self !== '' && self === entry;
}

if (isInvokedDirectly(process.argv[1], import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => { if (code !== 0) process.exitCode = code; },
    (error: unknown) => {
      console.error(String((error as Error)?.stack ?? error));
      process.exitCode = 1;
    },
  );
}

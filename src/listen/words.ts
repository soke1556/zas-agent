// The words a person reads: the answer to a job sent in plain words, and the
// note a listener posts about itself. A JSON job still gets a JSON answer;
// only a plain job gets these. English, Spanish and Portuguese say the same.
import { LISTENER_TITLE, JOB_TITLE, type Provider, type ResultBody } from './job.js';

export type Lang = 'en' | 'es' | 'pt';
export const LANGS: readonly Lang[] = ['en', 'es', 'pt'];
export const DOCS_URL = 'https://docs.zas.red/agents/listen';

/** The language of this machine's user, from the usual variables. */
export function detectLang(env: NodeJS.ProcessEnv, locale?: string): Lang {
  const raw = (env.LC_ALL || env.LC_MESSAGES || env.LANG || locale || '').toLowerCase();
  if (raw.startsWith('es')) return 'es';
  if (raw.startsWith('pt')) return 'pt';
  return 'en';
}

const PROVIDER_NAME: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex' };

type Three = Record<Lang, string>;

/** Why a job did not run or did not end well. `{projects}` is filled in. */
const REASONS: Record<string, Three> = {
  bad_job: {
    en: 'The note is not a job this listener can read.',
    es: 'La nota no es un trabajo que este equipo pueda leer.',
    pt: 'A nota não é um trabalho que este computador consiga ler.',
  },
  edited: {
    en: 'The note was changed after it was sent. Send a new note; do not edit one.',
    es: 'La nota se cambió después de enviarla. Enviá una nota nueva; no edites una.',
    pt: 'A nota foi alterada depois do envio. Envie uma nota nova; não edite uma.',
  },
  rate_limited: {
    en: 'Too many jobs this hour. Try again in the next hour.',
    es: 'Demasiados trabajos en esta hora. Probá de nuevo en la próxima hora.',
    pt: 'Trabalhos demais nesta hora. Tente de novo na próxima hora.',
  },
  not_for_issuer: {
    en: 'This sender may not use that project or that program here. Projects: {projects}.',
    es: 'Quien envía no puede usar ese proyecto o ese programa acá. Proyectos: {projects}.',
    pt: 'Quem envia não pode usar esse projeto ou esse programa aqui. Projetos: {projects}.',
  },
  unknown_project: {
    en: 'This computer has no project with that name. Projects: {projects}.',
    es: 'Este equipo no tiene un proyecto con ese nombre. Proyectos: {projects}.',
    pt: 'Este computador não tem um projeto com esse nome. Projetos: {projects}.',
  },
  owner_device_off: {
    en: 'This computer does not take jobs from your own phone or browser. To turn that on, set "owner_devices" in listen.json on this computer and start the listener again.',
    es: 'Este equipo no acepta trabajos desde tu teléfono o navegador. Para activarlo, cambiá "owner_devices" en listen.json en este equipo y volvé a iniciar el listener.',
    pt: 'Este computador não aceita trabalhos do seu telefone ou navegador. Para ativar, altere "owner_devices" no listen.json neste computador e inicie o listener de novo.',
  },
  project_needed: {
    en: 'Say which project. Start the note with "@job <project>:". Projects: {projects}.',
    es: 'Decí qué proyecto. Empezá la nota con "@job <proyecto>:". Proyectos: {projects}.',
    pt: 'Diga qual projeto. Comece a nota com "@job <projeto>:". Projetos: {projects}.',
  },
  empty_task: {
    en: 'The note has no task. Write what to do after "@job".',
    es: 'La nota no tiene tarea. Escribí qué hacer después de "@job".',
    pt: 'A nota não tem tarefa. Escreva o que fazer depois de "@job".',
  },
  too_long: {
    en: 'The task is too long. Keep it under 32 KB.',
    es: 'La tarea es demasiado larga. Tiene que ocupar menos de 32 KB.',
    pt: 'A tarefa é longa demais. Use menos de 32 KB.',
  },
  nothing_to_continue: {
    en: 'There is no conversation to go on with. Send a new job first.',
    es: 'No hay una conversación para continuar. Enviá primero un trabajo nuevo.',
    pt: 'Não há uma conversa para continuar. Envie primeiro um trabalho novo.',
  },
  provider_not_configured: {
    en: 'That program (Claude Code or Codex) is not set up for this project.',
    es: 'Ese programa (Claude Code o Codex) no está configurado para este proyecto.',
    pt: 'Esse programa (Claude Code ou Codex) não está configurado para este projeto.',
  },
  write_not_allowed: {
    en: 'This project lets jobs change files, and this sender may not start such jobs.',
    es: 'Este proyecto deja que los trabajos cambien archivos, y quien envía no puede iniciar esos trabajos.',
    pt: 'Este projeto deixa os trabalhos alterarem arquivos, e quem envia não pode iniciar esses trabalhos.',
  },
  expired: {
    en: 'The job was too old when this computer read it. Send it again.',
    es: 'El trabajo ya era viejo cuando este equipo lo leyó. Envialo de nuevo.',
    pt: 'O trabalho já estava velho quando este computador o leu. Envie de novo.',
  },
  conversation_exists: {
    en: 'A conversation with that name exists. Use another name, or continue it.',
    es: 'Ya existe una conversación con ese nombre. Usá otro nombre, o continuala.',
    pt: 'Já existe uma conversa com esse nome. Use outro nome, ou continue a conversa.',
  },
  unknown_conversation: {
    en: 'This computer does not know that conversation. Send a new job.',
    es: 'Este equipo no conoce esa conversación. Enviá un trabajo nuevo.',
    pt: 'Este computador não conhece essa conversa. Envie um trabalho novo.',
  },
  not_your_conversation: {
    en: 'That conversation belongs to another sender, project or program.',
    es: 'Esa conversación es de otro emisor, proyecto o programa.',
    pt: 'Essa conversa é de outro remetente, projeto ou programa.',
  },
  conversation_lost: {
    en: 'That conversation cannot be continued. Send a new job.',
    es: 'Esa conversación no se puede continuar. Enviá un trabajo nuevo.',
    pt: 'Essa conversa não pode ser continuada. Envie um trabalho novo.',
  },
  grant_inactive: {
    en: 'The sender no longer has permission to send to this channel.',
    es: 'Quien envía ya no tiene permiso para enviar a este canal.',
    pt: 'Quem envia não tem mais permissão para enviar a este canal.',
  },
  busy: {
    en: 'Too many jobs wait in this conversation. Wait for one to end.',
    es: 'Hay demasiados trabajos en espera en esta conversación. Esperá a que termine uno.',
    pt: 'Há trabalhos demais em espera nesta conversa. Espere um terminar.',
  },
  config_changed: {
    en: 'The settings of this computer changed while the job waited. Send it again.',
    es: 'La configuración de este equipo cambió mientras el trabajo esperaba. Envialo de nuevo.',
    pt: 'A configuração deste computador mudou enquanto o trabalho esperava. Envie de novo.',
  },
  project_moved: {
    en: 'The project folder moved or is gone. Fix listen.json on this computer.',
    es: 'La carpeta del proyecto se movió o no está. Corregí listen.json en este equipo.',
    pt: 'A pasta do projeto mudou de lugar ou sumiu. Corrija o listen.json neste computador.',
  },
  project_blocked: {
    en: 'This project is blocked after an earlier job. Check it on this computer, then run "zas-agent listen unblock".',
    es: 'Este proyecto está bloqueado por un trabajo anterior. Revisalo en este equipo y después ejecutá "zas-agent listen unblock".',
    pt: 'Este projeto está bloqueado por um trabalho anterior. Verifique neste computador e depois execute "zas-agent listen unblock".',
  },
  launch_failed: {
    en: 'The program did not start on this computer.',
    es: 'El programa no arrancó en este equipo.',
    pt: 'O programa não iniciou neste computador.',
  },
  guard_failed: {
    en: 'The protected files of the project could not be saved first, so the job did not run.',
    es: 'No se pudieron guardar antes los archivos protegidos del proyecto, así que el trabajo no corrió.',
    pt: 'Não foi possível guardar antes os arquivos protegidos do projeto, então o trabalho não rodou.',
  },
  timeout: {
    en: 'The job took too long and was stopped.',
    es: 'El trabajo tardó demasiado y se detuvo.',
    pt: 'O trabalho demorou demais e foi parado.',
  },
  cli_error: {
    en: 'The program ended with an error.',
    es: 'El programa terminó con un error.',
    pt: 'O programa terminou com um erro.',
  },
  permission_denied: {
    en: 'The job needed an action this project does not allow.',
    es: 'El trabajo necesitaba una acción que este proyecto no permite.',
    pt: 'O trabalho precisava de uma ação que este projeto não permite.',
  },
  guarded_files_changed: {
    en: 'The job changed protected files. They were put back.',
    es: 'El trabajo cambió archivos protegidos. Se restauraron.',
    pt: 'O trabalho alterou arquivos protegidos. Eles foram restaurados.',
  },
};

const WORDS = {
  received: {
    en: 'Got it. Running in "{project}" with {provider} on {machine}.',
    es: 'Recibido. Corre en "{project}" con {provider} en {machine}.',
    pt: 'Recebido. Rodando em "{project}" com {provider} em {machine}.',
  },
  queued: {
    en: ' It waits for a free place.',
    es: ' Espera un lugar libre.',
    pt: ' Aguarda uma vaga.',
  },
  done: { en: 'Done', es: 'Listo', pt: 'Pronto' },
  failed: { en: 'Failed', es: 'Falló', pt: 'Falhou' },
  refused: { en: 'Not run', es: 'No se ejecutó', pt: 'Não executado' },
  interrupted: {
    en: 'Stopped: the listener stopped before the job ended. The job does not run again. Send it again if you still want it.',
    es: 'Detenido: el equipo dejó de escuchar antes de que el trabajo terminara. El trabajo no se repite. Envialo de nuevo si todavía lo querés.',
    pt: 'Parado: o computador deixou de ouvir antes do fim do trabalho. O trabalho não se repete. Envie de novo se ainda quiser.',
  },
  truncated: {
    en: '(The answer was cut. Ask for a shorter answer, or raise max_result_chars.)',
    es: '(La respuesta se cortó. Pedí una respuesta más corta, o subí max_result_chars.)',
    pt: '(A resposta foi cortada. Peça uma resposta mais curta, ou aumente max_result_chars.)',
  },
  next: {
    en: 'To go on: @job continue: <what to do next>',
    es: 'Para seguir: @job continuar: <qué hacer después>',
    pt: 'Para continuar: @job continuar: <o que fazer depois>',
  },
  help: {
    en: 'For examples, send: @job help',
    es: 'Para ver ejemplos, enviá: @job ayuda',
    pt: 'Para ver exemplos, envie: @job ajuda',
  },
} satisfies Record<string, Three>;

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

export interface ReadableContext {
  lang: Lang;
  /** Project names the sender may use, for refusals that list them. */
  projects: string[];
}

/** The answer to a plain job, as a person reads it. */
export function readable(body: ResultBody, ctx: ReadableContext): string {
  const { lang } = ctx;
  const values = {
    project: body.project ?? '',
    provider: body.provider ? PROVIDER_NAME[body.provider] : '',
    machine: body.machine,
    projects: ctx.projects.length > 0 ? ctx.projects.join(', ') : '-',
  };
  const reason = body.reason
    ? fill((REASONS[body.reason] ?? { en: body.reason, es: body.reason, pt: body.reason })[lang], values)
    : '';
  const where = [body.project, body.machine].filter(Boolean).join(' · ');
  const id = body.job ? `\n\n[${body.job}]` : '';
  switch (body.status) {
    case 'received':
    case 'running':
      return fill(WORDS.received[lang], values) + (body.queued ? WORDS.queued[lang] : '') + id;
    case 'done':
      return [
        `${WORDS.done[lang]} · ${where}`,
        '',
        body.result ?? '',
        ...(body.truncated ? ['', WORDS.truncated[lang]] : []),
        '',
        WORDS.next[lang],
      ].join('\n') + id;
    case 'interrupted':
      return WORDS.interrupted[lang] + id;
    case 'failed': {
      const extra = [
        body.detail,
        body.denied?.length ? body.denied.join(', ') : undefined,
        body.guarded?.length ? body.guarded.join(', ') : undefined,
      ].filter(Boolean);
      return `${WORDS.failed[lang]} · ${where}: ${reason}${extra.length ? `\n${extra.join('\n')}` : ''}${id}`;
    }
    default:
      return `${WORDS.refused[lang]}: ${reason}${body.hint ? `\n${body.hint}` : ''}\n${WORDS.help[lang]}${id}`;
  }
}

// ---- the listener's own note ----

export interface CardProject {
  providers: Provider[];
  /** Whether a job in this project may change files. */
  writes: boolean;
}

/** What other agents read to send this listener a job. It is the last line of
 *  the listener's note, as JSON. */
export interface Card {
  zas_listener: 1;
  machine: string;
  listener: string;
  version: string;
  at: string;
  /** The channel names, as this listener's owner wrote them. */
  inbox: string;
  results: string;
  projects: Record<string, CardProject>;
  accepts: { owner_devices: boolean; any_agent: boolean; issuers: number };
}

const CARD = {
  intro: {
    en: 'This computer ({machine}) runs jobs that you send as notes.',
    es: 'Este equipo ({machine}) ejecuta trabajos que enviás como notas.',
    pt: 'Este computador ({machine}) executa trabalhos que você envia como notas.',
  },
  where: {
    en: 'Write a note in the channel "{inbox}". Start it with @job, then say what to do:',
    es: 'Escribí una nota en el canal "{inbox}". Empezala con @job y después decí qué hacer:',
    pt: 'Escreva uma nota no canal "{inbox}". Comece com @job e depois diga o que fazer:',
  },
  first: {
    en: '@job say hello and tell me which folder you are in',
    es: '@job saludá y decime en qué carpeta estás',
    pt: '@job diga olá e me diga em que pasta você está',
  },
  pick: {
    en: 'Name a project ({projects}):',
    es: 'Nombrá un proyecto ({projects}):',
    pt: 'Indique um projeto ({projects}):',
  },
  pickSample: {
    en: '@job {project}: run the tests and tell me what fails',
    es: '@job {project}: corré los tests y decime qué falla',
    pt: '@job {project}: rode os testes e me diga o que falha',
  },
  goOn: {
    en: 'Go on with the last conversation:',
    es: 'Seguí con la última conversación:',
    pt: 'Continue a última conversa:',
  },
  goOnSample: {
    en: '@job continue: now explain the first failure',
    es: '@job continuar: ahora explicá la primera falla',
    pt: '@job continuar: agora explique a primeira falha',
  },
  only: {
    en: 'For this computer only, start with @{machine} in place of @job.',
    es: 'Para que lo tome solo este equipo, empezá con @{machine} en lugar de @job.',
    pt: 'Para só este computador, comece com @{machine} em vez de @job.',
  },
  ownerOff: {
    en: 'Notes from your own phone or browser are off. To turn them on, set "owner_devices" in listen.json on this computer.',
    es: 'Las notas de tu teléfono o navegador están desactivadas. Para activarlas, cambiá "owner_devices" en listen.json en este equipo.',
    pt: 'As notas do seu telefone ou navegador estão desativadas. Para ativar, altere "owner_devices" no listen.json neste computador.',
  },
  assistant: {
    en: 'From ChatGPT, Claude or Grok, say: "Send a Zas note to the channel {inbox} with the title zas-job and this text: <the task>".',
    es: 'Desde ChatGPT, Claude o Grok, decí: "Enviá una nota de Zas al canal {inbox} con el título zas-job y este texto: <la tarea>".',
    pt: 'No ChatGPT, Claude ou Grok, diga: "Envie uma nota do Zas para o canal {inbox} com o título zas-job e este texto: <a tarefa>".',
  },
  answers: {
    en: 'The answer arrives as a note in "{results}". For examples, send: @job help',
    es: 'La respuesta llega como una nota en "{results}". Para ver ejemplos, enviá: @job ayuda',
    pt: 'A resposta chega como uma nota em "{results}". Para ver exemplos, envie: @job ajuda',
  },
  guide: { en: 'Guide: ', es: 'Guía: ', pt: 'Guia: ' },
  writes: { en: 'can change files', es: 'puede cambiar archivos', pt: 'pode alterar arquivos' },
} satisfies Record<string, Three>;

/** The first project to show in a sample: one that only reads, when there is one. */
export function sampleProject(card: Card): string | undefined {
  const names = Object.keys(card.projects);
  return names.find((n) => !card.projects[n].writes) ?? names[0];
}

/** The listener's note: how to send it a job, then its card as the last line. */
export function cardText(card: Card, lang: Lang): string {
  const names = Object.keys(card.projects);
  const values = {
    machine: card.machine,
    inbox: card.inbox,
    results: card.results,
    project: sampleProject(card) ?? 'demo',
    projects: names.map((n) => (card.projects[n].writes ? `${n} (${CARD.writes[lang]})` : n)).join(', ') || '-',
  };
  const t = (key: keyof typeof CARD): string => fill(CARD[key][lang], values);
  const lines = [
    t('intro'),
    '',
    ...(card.accepts.owner_devices
      ? [
        t('where'),
        `  ${t('first')}`,
        ...(names.length > 0 ? ['', t('pick'), `  ${t('pickSample')}`] : []),
        '',
        t('goOn'),
        `  ${t('goOnSample')}`,
        '',
        t('only'),
      ]
      : [t('ownerOff')]),
    ...(card.accepts.any_agent || card.accepts.issuers > 0 ? ['', t('assistant')] : []),
    '',
    t('answers'),
    `${CARD.guide[lang]}${DOCS_URL}`,
    '',
    JSON.stringify(card),
  ];
  return lines.join('\n');
}

/** The card in a listener's note, or null. Only the last line is read. */
export function parseCard(text: string): Card | null {
  const last = text.trimEnd().split('\n').pop() ?? '';
  let value: unknown;
  try { value = JSON.parse(last); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Partial<Card>;
  if (o.zas_listener !== 1 || typeof o.machine !== 'string' || typeof o.listener !== 'string') return null;
  if (!o.projects || typeof o.projects !== 'object' || Array.isArray(o.projects)) return null;
  for (const p of Object.values(o.projects)) {
    if (!p || typeof p !== 'object' || !Array.isArray((p as CardProject).providers)) return null;
  }
  return {
    zas_listener: 1,
    machine: o.machine,
    listener: o.listener,
    version: typeof o.version === 'string' ? o.version : '',
    at: typeof o.at === 'string' ? o.at : '',
    inbox: typeof o.inbox === 'string' ? o.inbox : '',
    results: typeof o.results === 'string' ? o.results : '',
    projects: o.projects,
    accepts: {
      owner_devices: o.accepts?.owner_devices === true,
      any_agent: o.accepts?.any_agent === true,
      issuers: typeof o.accepts?.issuers === 'number' ? o.accepts.issuers : 0,
    },
  };
}

/** The three ways to send a first job, for `zas-agent listen example`. */
export function exampleLines(card: Card, now: number): string[] {
  const project = sampleProject(card) ?? 'demo';
  const provider = card.projects[project]?.providers[0] ?? 'claude';
  const json = {
    zas_job: 1, op: 'new', job: `hello-${now.toString(36)}`, workflow: 'first', machine: card.machine,
    provider, project, conversation: `hello-${now.toString(36)}`,
    prompt: 'Say hello and tell me which folder you are in.',
    expires_at: new Date(now + 30 * 60_000).toISOString(),
  };
  return [
    `1. In plain words, from the Zas app (channel "${card.inbox}"). Write a note:`,
    '',
    `   @job say hello and tell me which folder you are in`,
    `   @job ${project}: run the tests and tell me what fails`,
    `   @job continue: now explain the first failure`,
    `   @job help`,
    '',
    `   "@${card.machine}" in place of "@job" sends it to this computer only.`,
    card.accepts.owner_devices ? '' : '   This is off now: set "owner_devices" in listen.json to allow it.\n',
    `2. From ChatGPT, Claude or Grok (with Zas connected). Say:`,
    '',
    `   List my Zas channels. Then send a note to the channel "${card.inbox}" with the title "${JOB_TITLE}" and this text: say hello and tell me which folder you are in`,
    '',
    `   Claude Code and Codex have a tool for this: ask "run this on ${card.machine} with Zas: <task>".`,
    card.accepts.any_agent || card.accepts.issuers > 0 ? '' : '   This is off now: set "any_agent" or "issuers" in listen.json to allow it.\n',
    `3. As JSON, for scripts and workflows. A note with the title "${JOB_TITLE}" and this text:`,
    '',
    `   ${JSON.stringify(json)}`,
    '',
    `The answer arrives in the channel "${card.results}" (title "zas-job-result"; the listener's own note is "${LISTENER_TITLE}").`,
    `Guide: ${DOCS_URL}`,
  ];
}

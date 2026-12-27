/**
 * Ce qu'il faut pour lancer un agent : arguments et variables, selon l'outil, l'IA et le réglage
 * « Me demander l'accord ». Fonctions pures : rien n'est lancé ni lu ici.
 *
 * Un « outil » est le programme (Claude Code, Codex, Antigravity). Une « IA » est ce que l'utilisateur choisit :
 * les trois abonnements, plus DeepSeek, un modèle Ollama ou tout service au format Anthropic, qui
 * passent par Claude Code. Ajouter une IA ne demande donc aucun nouvel adaptateur.
 */

export type Outil = 'claude' | 'codex' | 'antigravity'

/** Les trois choix de l'écran Paramètres. `jamais` : full auto complet, sans garde-fou de l'app. */
export type Accord = 'toujours' | 'important' | 'jamais'

export interface Service {
  /** Adresse au format Anthropic, sans `/v1`. */
  readonly adresse: string
  readonly modele: string
  /** Modèle des petites tâches internes. Le même par défaut. */
  readonly modeleRapide?: string
}

export interface ConfigIa {
  /** Lettres sans accent, chiffres et tirets : écrit dans l'historique. */
  readonly id: string
  readonly nom: string
  readonly outil: Outil
  /** Absent : l'abonnement déjà connecté dans l'outil. */
  readonly service?: Service
}

export const ABONNEMENTS: readonly ConfigIa[] = [
  { id: 'claude', nom: 'Claude', outil: 'claude' },
  { id: 'codex', nom: 'Codex', outil: 'codex' },
  { id: 'antigravity', nom: 'Antigravity', outil: 'antigravity' },
]

/** Adresses officielles, relevées le 25/12/2026. l'utilisateur choisit le modèle. */
export const SERVICES_CONNUS = {
  deepseek: 'https://api.deepseek.com/anthropic',
  ollama: 'http://localhost:11434',
  ollamaCloud: 'https://ollama.com',
} as const

export interface Demarrage {
  readonly ia: ConfigIa
  readonly accord: Accord
  readonly consigne: string
  /** Fichiers préparés par l'app pour Claude : alertes, puis serveur d'outils. */
  readonly reglages?: string
  readonly outilsMcp?: string
  /** Dossier de l'agent, créé par l'app dans un projet choisi par l'utilisateur : l'outil n'a pas à redemander sa confiance. */
  readonly dossier?: string
  /** Comment l'outil joint l'app. Absent : lancement sans TDeck, pour les essais. */
  readonly liaison?: { readonly relais: string; readonly port: number }
  /** Git Bash ne marche pas sur ce PC (voir `gitBashMarche`) : Claude passe par PowerShell. */
  readonly sansGitBash?: boolean
  /** Conversation à reprendre. Une consigne non vide y ouvre aussitôt un nouveau tour. */
  readonly reprise?: string
  /** Clé du service. Jamais écrite dans l'historique ni dans les arguments. */
  readonly cle?: string
  /** Dossier de réglages propre à un service, séparé de celui de l'abonnement Claude. */
  readonly maison?: string
}

export interface Commande {
  readonly args: string[]
  readonly env: Record<string, string>
  /** Variables à retirer de celles héritées de Windows. */
  readonly retirer: RegExp | null
}

export function commande(d: Demarrage): Commande {
  if (d.ia.service !== undefined && d.ia.outil !== 'claude') throw new Error(`${d.ia.nom} : un service passe par Claude Code`)
  switch (d.ia.outil) {
    case 'claude':
      return claude(d)
    case 'codex':
      return { args: [...liaisonCodex(d), ...accordCodex[d.accord], ...(d.reprise === undefined ? [] : ['resume', d.reprise]), ...texte(d.consigne)], env: {}, retirer: null }
    case 'antigravity':
      return { args: [...liaisonAntigravity(d), ...accordAntigravity[d.accord], ...(d.reprise === undefined ? [] : ['--conversation', d.reprise]), ...(d.consigne === '' ? [] : ['-i', d.consigne])], env: {}, retirer: null }
  }
}

/** Commande du relais telle qu'un outil la donnera au système. */
export function commandeRelais(relais: string, ...args: string[]): string {
  return [/[\s&()]/.test(relais) ? `"${relais}"` : relais, ...args].join(' ')
}

export const ETAT_ANTIGRAVITY = 'antigravity-etat'
/** Un accord attend l'utilisateur : jusqu'à une heure. */
const ATTENTE_S = 3600
const ALERTES_CODEX = ['SessionStart', 'UserPromptSubmit', 'Stop', 'Interrupt', 'PermissionRequest']

/**
 * Tout passe par la ligne de commande : rien n'est écrit dans la configuration de l'utilisateur. Codex lui demande
 * d'approuver ces alertes une seule fois, car la commande ne change jamais (ni port, ni jeton dedans).
 */
function liaisonCodex(d: Demarrage): string[] {
  if (d.liaison === undefined) return []
  const { relais, port } = d.liaison
  const alerte = JSON.stringify(commandeRelais(relais, 'alerte', 'codex', '--attente', String(ATTENTE_S - 100)))
  return [
    ...ALERTES_CODEX.flatMap((a) => ['-c', `hooks.${a}=[{hooks=[{type="command",command=${alerte},timeout=${ATTENTE_S}}]}]`]),
    '-c', `mcp_servers.tdeck={url="http://127.0.0.1:${port}/mcp",bearer_token_env_var="TDECK_JETON",default_tools_approval_mode="approve",tool_timeout_sec=900}`,
    ...(d.dossier === undefined ? [] : ['-c', `projects={${JSON.stringify(d.dossier)}={trust_level="trusted"}}`]),
  ]
}

/**
 * « --no-server » : sans lui, les fenêtres partagent un même programme, et en fermer une couperait les autres.
 * Les alertes et les outils viennent de fichiers communs (voir reglages.ts) : ils ne se règlent pas ici.
 */
function liaisonAntigravity(d: Demarrage): string[] {
  if (d.liaison === undefined) return []
  // Sa barre d'état, vide à l'écran, sert à compter ses jetons : il ne les donne nulle part ailleurs.
  const statusLine = { type: 'command', command: commandeRelais(d.liaison.relais, 'alerte', ETAT_ANTIGRAVITY, '--attente', '5') }
  return ['--no-server', '--settings', JSON.stringify({ ...(d.dossier === undefined ? {} : { trustedWorkspaces: [d.dossier] }), statusLine })]
}

const accordCodex: Record<Accord, readonly string[]> = {
  toujours: ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request'],
  important: ['--approve-for-me'],
  jamais: ['--dangerously-bypass-approvals-and-sandbox'],
}

const accordAntigravity: Record<Accord, readonly string[]> = {
  toujours: [],
  important: ['--mode', 'auto'],
  jamais: ['--dangerously-skip-permissions'],
}

function claude(d: Demarrage): Commande {
  const { service } = d.ia
  // Le mode « auto » fait juger les actions par un modèle Claude : il n'existe pas chez un autre service.
  const mode = { toujours: 'manual', important: service === undefined ? 'auto' : 'acceptEdits', jamais: 'bypassPermissions' }[d.accord]
  const args = ['--permission-mode', mode]
  // Les extensions de l'utilisateur (skills, connecteurs) pèsent sur chaque demande : les agents s'en passent.
  // Son modèle, ses consignes personnelles et ses réglages, eux, restent.
  args.push('--disable-slash-commands', '--strict-mcp-config')
  if (d.reglages !== undefined) args.push('--settings', d.reglages)
  // Les outils de l'app sont autorisés d'avance : chaque message demanderait sinon un accord.
  if (d.outilsMcp !== undefined) args.push('--mcp-config', d.outilsMcp, '--allowedTools=mcp__tdeck')
  // Pas de question à choix dans le terminal, où l'utilisateur ne la verrait pas : un agent demande au chef, le chef à l'utilisateur.
  args.push(`--disallowedTools=${['AskUserQuestion', ...(d.sansGitBash ? ['Bash'] : [])].join(',')}`)
  // Retirer Bash sans cette variable retirerait aussi PowerShell : Claude n'aurait plus aucune commande.
  const env: Record<string, string> = d.sansGitBash ? { CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' } : {}
  if (d.reprise !== undefined) args.push('--resume', d.reprise)
  args.push(...texte(d.consigne))
  if (service === undefined) return { args, env, retirer: null }

  // Sans clé ni dossier à part, Claude Code enverrait la connexion de l'abonnement à ce service.
  if (!d.cle) throw new Error(`${d.ia.nom} : clé manquante`)
  if (!d.maison) throw new Error(`${d.ia.nom} : dossier de réglages manquant`)
  const { modele, modeleRapide = modele } = service
  return {
    args,
    retirer: /^(ANTHROPIC_|CLAUDE_CODE_(USE_|OAUTH|SUBAGENT_MODEL|API_KEY))/i,
    env: {
      ...env,
      CLAUDE_CONFIG_DIR: d.maison,
      ANTHROPIC_BASE_URL: service.adresse,
      ANTHROPIC_AUTH_TOKEN: d.cle,
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_MODEL: modele,
      ANTHROPIC_DEFAULT_OPUS_MODEL: modele,
      ANTHROPIC_DEFAULT_SONNET_MODEL: modele,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: modeleRapide,
      CLAUDE_CODE_SUBAGENT_MODEL: modele,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    },
  }
}

/** « -- » : une consigne qui commence par un tiret n'est pas prise pour une option. */
function texte(consigne: string): string[] {
  return consigne === '' ? [] : ['--', consigne]
}

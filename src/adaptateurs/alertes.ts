/**
 * Traduit les alertes des trois outils en un seul vocabulaire, et y répond.
 * Une alerte inconnue donne `null` : ignorée et comptée par l'appelant, jamais devinée.
 *
 * Vérifié avec Claude Code 2.1.358, Codex 0.179/0.180 et Antigravity 1.6.4.
 */
import type { Outil } from './commande.ts'

export type Alerte =
  | { genre: 'tour_commence'; consigne: string; session: string | null; journal: string | null }
  | { genre: 'session'; session: string | null; journal: string | null }
  | { genre: 'tour_fini'; fin: 'normale' | 'erreur' | 'quota' | 'echap'; dernierTexte: string | null; session: string | null; journal: string | null; enFond: boolean }
  | { genre: 'accord'; outil: string; detail: unknown }
  | { genre: 'question'; detail: unknown }
  /** L'outil pose une question dans son terminal, et ne repartira pas sans réponse. */
  | { genre: 'attend'; texte: string }

const texte = (v: unknown): string | null => (typeof v === 'string' ? v : null)

export function lireAlerte(outil: Outil, brut: unknown): Alerte | null {
  if (typeof brut !== 'object' || brut === null) return null
  const a = brut as Record<string, unknown>
  return outil === 'antigravity' ? antigravity(a) : commune(a)
}

/** Claude Code et Codex partagent les mêmes noms. */
function commune(a: Record<string, unknown>): Alerte | null {
  const session = texte(a['session_id'])
  const journal = texte(a['transcript_path'])
  const fini = (fin: 'normale' | 'erreur' | 'quota' | 'echap'): Alerte => ({ genre: 'tour_fini', fin, dernierTexte: texte(a['last_assistant_message']) ?? texte(a['error_details']), session, journal, enFond: false })
  switch (a['hook_event_name']) {
    case 'SessionStart':
      return { genre: 'session', session, journal }
    case 'UserPromptSubmit':
      return { genre: 'tour_commence', consigne: texte(a['prompt']) ?? '', session, journal }
    case 'Stop':
      return fini('normale')
    // Échap, dans Claude Code et Codex.
    case 'Interrupt':
      return fini('echap')
    // Claude Code seulement. Codex écrit ses erreurs dans son journal (voir suivi.ts).
    case 'StopFailure':
      return fini(a['error'] === 'rate_limit' || a['error'] === 'billing_error' ? 'quota' : 'erreur')
    // Claude Code seulement, quelques secondes après l'affichage. « idle_prompt » dit juste qu'il est au repos.
    case 'Notification':
      return a['notification_type'] === 'agent_needs_input' || a['notification_type'] === 'permission_prompt' ? { genre: 'attend', texte: texte(a['message']) ?? '' } : null
    case 'PermissionRequest':
      return a['tool_name'] === 'AskUserQuestion'
        ? { genre: 'question', detail: a['tool_input'] }
        : { genre: 'accord', outil: texte(a['tool_name']) ?? '?', detail: a['tool_input'] }
    default:
      return null
  }
}

function antigravity(a: Record<string, unknown>): Alerte | null {
  const session = texte(a['conversationId'])
  const journal = texte(a['transcriptPath'])
  switch (a['hookEventName']) {
    case 'SessionStart':
      return { genre: 'session', session, journal }
    // Une alerte par appel au modèle : seul le premier ouvre le tour.
    case 'PreInvocation':
      return a['invocationNum'] === 0 ? { genre: 'tour_commence', consigne: texte(a['lastUserInput']) ?? '', session, journal } : null
    case 'Stop':
      // fullyIdle faux : un sous-agent ou une commande tourne encore et relancera le tour.
      return { genre: 'tour_fini', fin: finAntigravity(a), dernierTexte: texte(a['error']), session, journal, enFond: a['fullyIdle'] === false }
    case 'PreToolUse': {
      const appel = (a['toolCall'] ?? {}) as Record<string, unknown>
      const nom = texte(appel['name']) ?? '?'
      return nom === 'ask_question' ? { genre: 'question', detail: appel['args'] } : { genre: 'accord', outil: nom, detail: appel['args'] }
    }
    default:
      return null
  }
}

function finAntigravity(a: Record<string, unknown>): 'normale' | 'erreur' | 'quota' | 'echap' {
  if (a['terminationReason'] === 'USER_CANCELED') return 'echap'
  const erreur = texte(a['error']) ?? ''
  if (a['terminationReason'] !== 'ERROR' && erreur === '') return 'normale'
  return /quota|RESOURCE_EXHAUSTED|\b429\b|rate limit/i.test(erreur) ? 'quota' : 'erreur'
}

/** Lecture seule, ou outils de l'app : Antigravity les annonce tous, inutile de déranger l'utilisateur. */
const SANS_RISQUE = /^(read_file|view_file|view_file_outline|view_code_item|list_dir|grep_search|find_by_name|codebase_search|search_web|read_url_content|command_status|read_terminal|list_resources|read_resource|manage_task|task_boundary|notify_user)$/
const ECRITURE = /^(write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content)$/

/** Ce qu'on répond tout de suite à Antigravity. `null` : il faut demander à l'utilisateur. */
export function trierAntigravity(outil: string, detail: unknown, important: boolean): Decision | null {
  if (SANS_RISQUE.test(outil)) return 'oui'
  const d = (typeof detail === 'object' && detail !== null ? detail : {}) as Record<string, unknown>
  if (outil.startsWith(`mcp_${NOM_ANTIGRAVITY}_`) || (outil === 'call_mcp_tool' && d['ServerName'] === NOM_ANTIGRAVITY)) return 'oui'
  // « L'important » : écrire des fichiers dans son dossier n'en fait pas partie, lancer une commande si.
  return important && ECRITURE.test(outil) ? 'oui' : null
}
/** Nom de l'app dans les fichiers communs d'Antigravity : différent de celui de l'ancien TDeck. */
export const NOM_ANTIGRAVITY = 'tdeck2'

export type Decision = 'oui' | 'non' | 'laisser'

const DECIDE_SEUL = 'Personne ne peut répondre ici : décide toi-même, ou demande au chef avec envoyer_message (le chef : demander_a_tony).'

/**
 * Réponse à une alerte d'accord. `laisser` : l'outil applique ses propres règles.
 * Antigravity annonce TOUS ses outils, même sans risque : hors full auto, on lui répond `laisser`.
 */
export function repondreAccord(outil: Outil, decision: Decision, raison = "Refusé par l'utilisateur"): string {
  if (outil === 'antigravity') {
    if (decision === 'oui') return JSON.stringify({ decision: 'auto_approve' })
    if (decision === 'non') return JSON.stringify({ decision: 'deny', reason: raison })
    return JSON.stringify({ decision: 'ask' })
  }
  if (decision === 'laisser') return '{}'
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: decision === 'oui' ? { behavior: 'allow' } : { behavior: 'deny', message: raison } },
  })
}

/** Full auto : oui à tout, et aucune question ne reste sans réponse. */
export function repondreFullAuto(outil: Outil, alerte: Alerte): string {
  if (alerte.genre === 'accord') return repondreAccord(outil, 'oui')
  if (alerte.genre === 'question') return repondreAccord(outil, 'non', DECIDE_SEUL)
  return '{}'
}

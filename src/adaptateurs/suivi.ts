/**
 * Suit le journal qu'un outil écrit sur le disque, pour ce que ses alertes ne disent pas (§6.2).
 * Une ligne inconnue est ignorée. Lire ce fichier n'est pas lire l'écran : c'est du JSON, ligne par ligne.
 */
import { open, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { enResume } from '../partage/textes.ts'

const TOUTES_LES_MS = 1500
const LIGNE_MAX = 32 << 20

export class SuiviJournal {
  readonly #fichier: string
  readonly #surLigne: (ligne: Record<string, unknown>) => void
  readonly #minuterie: ReturnType<typeof setInterval>
  #position: number | null
  #reste: Buffer = Buffer.alloc(0)
  #enCours: Promise<void> | null = null

  /** `depuisLeDebut` : faux pour une conversation reprise, dont l'ancien contenu est déjà connu. */
  constructor(fichier: string, surLigne: (ligne: Record<string, unknown>) => void, depuisLeDebut: boolean) {
    this.#fichier = fichier
    this.#surLigne = surLigne
    this.#position = depuisLeDebut ? 0 : null
    this.#minuterie = setInterval(() => void this.lire(), TOUTES_LES_MS)
    this.#minuterie.unref()
  }

  arreter(): void {
    clearInterval(this.#minuterie)
  }

  /** Lit ce qui est arrivé depuis la dernière fois. */
  lire(): Promise<void> {
    this.#enCours ??= this.#avancer().catch(() => {}).finally(() => (this.#enCours = null))
    return this.#enCours
  }

  async #avancer(): Promise<void> {
    const { size } = await stat(this.#fichier)
    this.#position ??= size
    if (size < this.#position) this.#position = 0 // réécrit depuis le début
    if (size === this.#position) return
    const f = await open(this.#fichier, 'r')
    try {
      while (this.#position < size) {
        const { bytesRead, buffer } = await f.read(Buffer.alloc(Math.min(1 << 20, size - this.#position)), 0, null, this.#position)
        if (bytesRead === 0) return
        this.#position += bytesRead
        this.#decouper(Buffer.concat([this.#reste, buffer.subarray(0, bytesRead)]))
      }
    } finally {
      await f.close()
    }
  }

  #decouper(tout: Buffer): void {
    let debut = 0
    for (let fin = tout.indexOf(10); fin >= 0; fin = tout.indexOf(10, debut)) {
      const texte = tout.toString('utf8', debut, fin).trim()
      debut = fin + 1
      if (texte === '') continue
      try {
        const l: unknown = JSON.parse(texte)
        if (typeof l === 'object' && l !== null) this.#surLigne(l as Record<string, unknown>)
      } catch {
        // Ligne inconnue ou abîmée : ignorée.
      }
    }
    const reste = tout.subarray(debut)
    this.#reste = reste.length > LIGNE_MAX ? Buffer.alloc(0) : Buffer.from(reste)
  }
}

const SOUS_AGENTS_MS = 5000

/**
 * Claude Code écrit ce que font ses sous-agents à part : `<conversation>/subagents/…/agent-*.jsonl`.
 * Sans eux, leur consommation manquerait entièrement au compte.
 */
export class SuiviSousAgents {
  readonly #dossier: string
  readonly #surFait: (f: FaitJournal) => void
  readonly #suivis = new Map<string, SuiviJournal>()
  readonly #minuterie: ReturnType<typeof setInterval>
  /** Conversation reprise : les sous-agents déjà là sont déjà comptés. */
  #neufs: boolean
  #enCours: Promise<void> | null = null

  constructor(journal: string, surFait: (f: FaitJournal) => void, depuisLeDebut: boolean) {
    this.#dossier = path.join(journal.replace(/\.jsonl$/, ''), 'subagents')
    this.#surFait = surFait
    this.#neufs = depuisLeDebut
    this.#minuterie = setInterval(() => void this.lire(), SOUS_AGENTS_MS)
    this.#minuterie.unref()
    void this.lire()
  }

  arreter(): void {
    clearInterval(this.#minuterie)
    for (const s of this.#suivis.values()) s.arreter()
  }

  lire(): Promise<void> {
    this.#enCours ??= this.#avancer().finally(() => (this.#enCours = null))
    return this.#enCours
  }

  async #avancer(): Promise<void> {
    for (const nom of await readdir(this.#dossier, { recursive: true }).catch(() => [])) {
      if (!nom.endsWith('.jsonl') || this.#suivis.has(nom)) continue
      const lire = lecteurClaude()
      this.#suivis.set(nom, new SuiviJournal(path.join(this.#dossier, nom), (l) => { for (const f of lire(l)) if (f.genre === 'jetons') this.#surFait(f) }, this.#neufs))
    }
    this.#neufs = true
    await Promise.all([...this.#suivis.values()].map((s) => s.lire()))
  }
}

export interface Jauge {
  /** 0 à 100. */
  readonly utilise: number
  readonly fenetre: '5h' | 'semaine' | 'autre'
  /** Remise à zéro, en millisecondes. */
  readonly jusqua: number | null
}

export interface Consommation {
  /** Jetons neufs : ce que l'IA lit pour la première fois, plus ce qu'elle écrit. */
  readonly nombre: number
  /** Ceux qu'elle a retrouvés dans sa mémoire rapide : la conversation, relue à chaque réponse. */
  readonly relus: number
  /** Ce qu'elle a écrit, déjà compris dans `nombre`. */
  readonly sorties: number
  /** Taille de la conversation à cette réponse. */
  readonly contexte: number
}

export type FaitJournal =
  | { genre: 'fin'; fin: 'erreur' | 'quota'; texte: string }
  | { genre: 'quotas'; jauges: Jauge[] }
  | ({ genre: 'jetons' } & Consommation)
  /** Ce que l'agent vient de dire ou de lancer, en une ligne. */
  | { genre: 'activite'; texte: string }

/** Journal de Codex 0.180 : fins en erreur, quotas et jetons, qu'aucune alerte ne donne. */
export function lecteurCodex(): (l: Record<string, unknown>) => FaitJournal[] {
  let vu: Releve | null = null
  return (l) => lireLigneCodex(l, (info) => {
    const [total, derniere] = [releveCodex(info['total_token_usage']), releveCodex(info['last_token_usage'])]
    const avant = vu
    vu = total
    // L'écart entre deux totaux : une réponse dont le relevé manque compte quand même. Au premier relevé d'une
    // conversation reprise, ou si le total repart de zéro, seule la dernière réponse est sûre.
    const ecart = avant === null ? derniere : { entrees: total.entrees - avant.entrees, relus: total.relus - avant.relus, sorties: total.sorties - avant.sorties }
    const u = Object.values(ecart).some((n) => n < 0) ? derniere : ecart
    return { nombre: Math.max(0, u.entrees - u.relus) + u.sorties, relus: u.relus, sorties: u.sorties, contexte: derniere.entrees + derniere.sorties }
  })
}

interface Releve { entrees: number; relus: number; sorties: number }
const releveCodex = (x: unknown): Releve => {
  const u = objet(x)
  return { entrees: entier(u['input_tokens']), relus: entier(u['cached_input_tokens']), sorties: entier(u['output_tokens']) }
}

function lireLigneCodex(l: Record<string, unknown>, compter: (info: Record<string, unknown>) => Consommation): FaitJournal[] {
  const p = objet(l['payload'])
  if (l['type'] === 'response_item' && p['type'] === 'function_call') return gesteCodex(String(p['name']), p['arguments'])
  if (l['type'] !== 'event_msg') return []
  if (p['type'] === 'agent_message') return dit(p['message'])
  if (p['type'] === 'task_complete' || p['type'] === 'turn_complete') {
    const e = objet(p['error'])
    const texte = typeof e['message'] === 'string' ? e['message'] : ''
    if (texte === '' && e['codex_error_info'] === undefined) return []
    return [{ genre: 'fin', fin: /usage_limit|quota|rate_limit/i.test(JSON.stringify(e['codex_error_info'] ?? '')) ? 'quota' : 'erreur', texte }]
  }
  if (p['type'] !== 'token_count') return []
  const faits: FaitJournal[] = []
  // Un relevé sans usage n'annonce que les quotas ; le même peut aussi être répété, son écart est alors nul.
  if (objet(p['info'])['total_token_usage'] !== undefined) {
    const c = compter(objet(p['info']))
    if (c.nombre + c.relus > 0) faits.push({ genre: 'jetons', ...c })
  }
  const limites = objet(p['rate_limits'])
  const jauges = [limites['primary'], limites['secondary']].flatMap((x) => jaugeCodex(objet(x)) ?? [])
  if (jauges.length > 0) faits.push({ genre: 'quotas', jauges })
  return faits
}

/**
 * Journal de Claude Code : une ligne par morceau de réponse, avec le même numéro. L'usage des premières lignes
 * peut être provisoire : la dernière fait foi, on ajoute donc ce qui a grandi depuis la précédente.
 */
export function lecteurClaude(): (l: Record<string, unknown>) => FaitJournal[] {
  const vus = new Map<unknown, { neuves: number; relus: number; sorties: number }>()
  return (l) => {
    if (l['type'] !== 'assistant') return []
    const m = objet(l['message'])
    const faits = (Array.isArray(m['content']) ? m['content'] : []).flatMap((x) => activiteClaude(objet(x)))
    if (m['id'] === undefined) return faits
    const u = objet(m['usage'])
    const avant = vus.get(m['id']) ?? { neuves: 0, relus: 0, sorties: 0 }
    const c = {
      neuves: Math.max(avant.neuves, entier(u['input_tokens']) + entier(u['cache_creation_input_tokens'])),
      relus: Math.max(avant.relus, entier(u['cache_read_input_tokens'])),
      sorties: Math.max(avant.sorties, entier(u['output_tokens'])),
    }
    vus.set(m['id'], c)
    if (vus.size > 50) vus.delete(vus.keys().next().value)
    const sorties = c.sorties - avant.sorties
    const [nombre, relus] = [c.neuves - avant.neuves + sorties, c.relus - avant.relus]
    return nombre + relus > 0 ? [{ genre: 'jetons', nombre, relus, sorties, contexte: c.neuves + c.relus + c.sorties }, ...faits] : faits
  }
}

/**
 * Antigravity n'écrit pas ses jetons dans son journal, mais les donne à sa barre d'état à chaque réponse.
 * Le total des sorties dit s'il y en a une nouvelle : la barre se répète. `reprise` : l'ancien total est déjà compté.
 */
export function compteurAntigravity(reprise: boolean): (brut: unknown) => Consommation {
  let vu: number | null = reprise ? null : 0
  return (brut) => {
    const c = objet(objet(brut)['context_window'])
    const sorties = entier(c['total_output_tokens'])
    const rien = { nombre: 0, relus: 0, sorties: 0, contexte: 0 }
    if (sorties === 0) return rien
    const neuves = vu === null ? 0 : sorties - vu
    vu = sorties
    const u = objet(c['current_usage'])
    if (neuves <= 0) return rien
    const [nombre, relus] = [neuves + entier(u['input_tokens']) + entier(u['cache_creation_input_tokens']), entier(u['cache_read_input_tokens'])]
    return { nombre, relus, sorties: neuves, contexte: nombre + relus }
  }
}

function activiteClaude(x: Record<string, unknown>): FaitJournal[] {
  if (x['type'] === 'text') return dit(x['text'])
  if (x['type'] !== 'tool_use') return []
  const i = objet(x['input'])
  return geste(String(x['name']), i['description'] ?? i['command'] ?? i['file_path'] ?? i['pattern'] ?? i['query'])
}
/** La première ligne d'une phrase suffit ; un outil de TDeck se voit déjà dans l'historique. */
const dit = (t: unknown): FaitJournal[] => {
  const ligne = typeof t === 'string' ? t.split('\n').find((l) => l.trim() !== '') : undefined
  return ligne === undefined ? [] : [{ genre: 'activite', texte: enResume(ligne.replace(/[*_`#>]+/g, ''), 120) }]
}
const geste = (outil: string, detail: unknown): FaitJournal[] => {
  if (/tdeck/.test(outil) || typeof detail !== 'string') return []
  return dit(detail.split(/[\\/]/).length > 1 && !/\s/.test(detail) ? `${outil} ${detail.split(/[\\/]/).at(-1)}` : detail)
}

const entier = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x > 0 ? x : 0)

function jaugeCodex(x: Record<string, unknown>): Jauge | null {
  if (typeof x['used_percent'] !== 'number') return null
  const minutes = Number(x['window_minutes'] ?? 0)
  return { utilise: Math.min(100, Math.max(0, x['used_percent'])), fenetre: minutes >= 6 * 24 * 60 ? 'semaine' : minutes >= 240 && minutes <= 360 ? '5h' : 'autre', jusqua: typeof x['resets_at'] === 'number' ? x['resets_at'] * 1000 : null }
}
const objet = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {})
function gesteCodex(outil: string, brut: unknown): FaitJournal[] {
  try {
    const a = objet(JSON.parse(String(brut)))
    const c = a['cmd'] ?? a['command']
    return geste(outil, Array.isArray(c) ? c.at(-1) : c)
  } catch {
    return []
  }
}

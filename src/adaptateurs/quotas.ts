/**
 * Demande à chaque outil ce qu'il reste de son abonnement. Aucun message n'est envoyé à une IA : rien n'est
 * consommé. Formats relevés le 25/12/2026 sous Windows : Claude Code 2.1, Codex 0.179, Antigravity 1.6.
 */
import { spawn } from 'node:child_process'
import type { Outil } from './commande.ts'
import type { Jauge } from './suivi.ts'

const DELAI_MS = 45_000

const DEMANDES: Record<Outil, { args: string[]; entree?: string; lire: (texte: string, maintenant: number) => Jauge[] }> = {
  claude: { args: ['-p', '/usage', '--output-format', 'text', '--no-session-persistence'], lire: lireClaude },
  codex: {
    args: ['app-server'],
    entree: [
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'tdeck', title: 'TDeck', version: '1' } } },
      { method: 'initialized' },
      { id: 2, method: 'account/rateLimits/read' },
    ].map((x) => JSON.stringify(x) + '\n').join(''),
    lire: lireCodex,
  },
  antigravity: { args: ['usage', '--json'], lire: lireAntigravity },
}

/** Rend une liste vide si l'outil ne répond pas ou n'est pas connecté : l'ancien relevé reste affiché, avec son heure. */
export function releverQuotas(outil: Outil, programme: string, dossier: string, env: NodeJS.ProcessEnv): Promise<Jauge[]> {
  const d = DEMANDES[outil]
  return new Promise((ok) => {
    const p = spawn(programme, d.args, { cwd: dossier, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let texte = ''
    let fini = false
    const finir = (): void => {
      if (fini) return
      fini = true
      clearTimeout(minuterie)
      p.kill()
      ok(essayer(() => d.lire(texte, Date.now())))
    }
    const minuterie = setTimeout(finir, DELAI_MS)
    p.stdout.on('data', (b: Buffer) => {
      texte += b.toString('utf8')
      // Codex reste ouvert après sa réponse.
      if (d.entree !== undefined && essayer(() => d.lire(texte, Date.now())).length > 0) finir()
    })
    p.once('error', finir)
    p.once('close', finir)
    p.stdin.on('error', () => {})
    if (d.entree === undefined) p.stdin.end()
    else p.stdin.write(d.entree)
  })
}

const essayer = (lire: () => Jauge[]): Jauge[] => {
  try {
    return lire()
  } catch {
    return []
  }
}

/** « Current session: 60% used · 4h 11m of 5h · resets Dec 25, 7:40am (Europe/Paris) » */
export function lireClaude(texte: string, maintenant: number): Jauge[] {
  const jauges: Jauge[] = []
  for (const [, nom, pour, reste] of texte.matchAll(/^Current (session|week \(all models\)): (\d+(?:\.\d+)?)% used(.*)$/gm)) {
    jauges.push({ utilise: borne(Number(pour)), fenetre: nom === 'session' ? '5h' : 'semaine', jusqua: heureClaude(reste!, maintenant) })
  }
  return jauges
}

const MOIS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** L'heure est donnée dans le fuseau du PC, sans l'année. */
function heureClaude(reste: string, maintenant: number): number | null {
  const m = /resets (?:([A-Z][a-z]{2}) (\d{1,2}), )?(\d{1,2})(?::(\d{2}))?(am|pm)/.exec(reste)
  if (m === null) return null
  const d = new Date(maintenant)
  const heure = (Number(m[3]) % 12) + (m[5] === 'pm' ? 12 : 0)
  const date = new Date(d.getFullYear(), m[1] === undefined ? d.getMonth() : MOIS.indexOf(m[1]), m[2] === undefined ? d.getDate() : Number(m[2]), heure, Number(m[4] ?? 0))
  if (date.getTime() < maintenant - 60_000) {
    if (m[1] === undefined) date.setDate(date.getDate() + 1)
    else date.setFullYear(date.getFullYear() + 1)
  }
  // Un relevé vaut au plus une semaine : au-delà, la date a été mal comprise.
  return date.getTime() - maintenant > 8 * 86_400_000 ? null : date.getTime()
}

export function lireCodex(texte: string): Jauge[] {
  const ligne = texte.split('\n').find((l) => l.startsWith('{"id":2,'))
  if (ligne === undefined) return []
  const limites = objet(objet(objet(JSON.parse(ligne))['result'])['rateLimits'])
  return [limites['primary'], limites['secondary']].flatMap((x) => {
    const { usedPercent, windowDurationMins, resetsAt } = objet(x)
    if (typeof usedPercent !== 'number') return []
    return [{ utilise: borne(usedPercent), fenetre: windowDurationMins === 300 ? '5h' as const : windowDurationMins === 10_080 ? 'semaine' as const : 'autre' as const, jusqua: typeof resetsAt === 'number' ? resetsAt * 1000 : null }]
  })
}

/** Un groupe par famille de modèles ; celui de Gemini est le modèle par défaut. L'outil donne le restant. */
export function lireAntigravity(texte: string): Jauge[] {
  const debut = texte.indexOf('{')
  const groupes = objet(objet(objet(JSON.parse(texte.slice(debut)))['command'])['data'])['groups']
  if (!Array.isArray(groupes)) return []
  const g = objet(groupes.find((x) => /gemini/i.test(String(objet(x)['name']))) ?? groupes[0])
  return (Array.isArray(g['buckets']) ? g['buckets'] : []).flatMap((x) => {
    const { window, remaining_fraction: restant, reset_time: remise } = objet(x)
    if (typeof restant !== 'number') return []
    const jusqua = typeof remise === 'string' ? Date.parse(remise) : NaN
    return [{ utilise: borne((1 - restant) * 100), fenetre: window === '5h' ? '5h' as const : window === 'weekly' ? 'semaine' as const : 'autre' as const, jusqua: Number.isNaN(jusqua) ? null : jusqua }]
  })
}

const borne = (n: number): number => Math.min(100, Math.max(0, Math.round(n * 10) / 10))
const objet = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {})

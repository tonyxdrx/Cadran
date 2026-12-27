/**
 * Catalogue et résolution des skills embarqués dans Cadran (dossier interne `skills/` uniquement).
 *
 * Zéro préchargement dans le prompt : le chef interroge le catalogue à la demande via lister_skills,
 * puis n'assigne que 1 à 3 skills vraiment utiles à chaque agent.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const MAX_SKILLS_PAR_AGENT = 3

export interface InfoSkill {
  readonly id: string
  readonly nom: string
  readonly description: string
  readonly chemin: string
}

const IGNORES = new Set(['.git', 'node_modules', 'dist', 'build', 'sortie', '.next'])

/** Lit le frontmatter YAML (name, description) d'un SKILL.md sans dépendance externe. */
export function lireFrontmatterSkill(contenu: string, nomParDefaut: string): { nom: string; description: string } {
  const m = contenu.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) return { nom: nomParDefaut, description: '' }
  const lignes = m[1]!.split(/\r?\n/)
  let nom = nomParDefaut
  let description = ''
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i]!
    const mNom = l.match(/^name\s*:\s*(.+)$/)
    if (mNom) {
      nom = nettoyerValeur(mNom[1]!) || nomParDefaut
      continue
    }
    const mDesc = l.match(/^description\s*:\s*(.*)$/)
    if (mDesc) {
      const debut = mDesc[1]!.trim()
      if (debut === '>' || debut === '|' || debut === '>-' || debut === '|-' || debut === '') {
        const morceaux: string[] = []
        while (i + 1 < lignes.length && /^\s+/.test(lignes[i + 1]!)) {
          i++
          morceaux.push(lignes[i]!.trim())
        }
        description = nettoyerValeur(morceaux.join(' '))
      } else {
        const morceaux = [debut]
        while (i + 1 < lignes.length && /^\s+/.test(lignes[i + 1]!)) {
          i++
          morceaux.push(lignes[i]!.trim())
        }
        description = nettoyerValeur(morceaux.join(' '))
      }
    }
  }
  return { nom, description: description.slice(0, 220) }
}

function nettoyerValeur(v: string): string {
  const s = v.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1).trim()
  return s.replace(/\s+/g, ' ').trim()
}

function parcourir(racine: string, profondeur: number, out: InfoSkill[]): void {
  if (profondeur > 4 || !existsSync(racine)) return
  let entrees
  try {
    entrees = readdirSync(racine, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entrees) {
    if (e.isFile() && e.name === 'SKILL.md') {
      const chemin = path.join(racine, e.name)
      const id = path.basename(racine)
      try {
        const brut = readFileSync(chemin, 'utf8')
        const { nom, description } = lireFrontmatterSkill(brut, id)
        out.push({ id, nom, description, chemin })
      } catch { /* fichier illisible : ignoré */ }
      return
    }
  }
  for (const e of entrees) {
    if (e.isDirectory() && !IGNORES.has(e.name) && !e.name.startsWith('.')) {
      parcourir(path.join(racine, e.name), profondeur + 1, out)
    }
  }
}

/** Liste tous les skills du dossier interne de Cadran. */
export function scannerSkills(dossierSkills?: string): InfoSkill[] {
  if (!dossierSkills || dossierSkills.trim() === '') return []
  const bruts: InfoSkill[] = []
  parcourir(dossierSkills.trim(), 0, bruts)
  const vus = new Set<string>()
  const dedup: InfoSkill[] = []
  for (const s of bruts) {
    const cle = s.nom.toLowerCase()
    if (vus.has(cle)) continue
    vus.add(cle)
    dedup.push(s)
  }
  return dedup.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
}

/** Filtre le catalogue par mots-clés et limite le résultat pour économiser les jetons. */
export function listerSkills(dossierSkills?: string, recherche?: string, limite = 30): { total: number; items: InfoSkill[] } {
  const tous = scannerSkills(dossierSkills)
  const requete = (recherche ?? '').trim().toLowerCase()
  if (requete === '') return { total: tous.length, items: tous.slice(0, limite) }
  const mots = requete.split(/\s+/).filter(Boolean)
  const filtres = tous.filter((s) => {
    const cible = `${s.nom} ${s.id} ${s.description} ${path.basename(path.dirname(path.dirname(s.chemin)))}`.toLowerCase()
    return mots.every((m) => cible.includes(m))
  })
  return { total: filtres.length, items: filtres.slice(0, limite) }
}

/** Résout jusqu'à MAX_SKILLS_PAR_AGENT noms de skills demandés par le chef. */
export function resoudreSkills(noms: readonly string[], dossierSkills?: string): { trouves: InfoSkill[]; inconnus: string[] } {
  const propres = [...new Set(noms.map((n) => n.trim()).filter(Boolean))].slice(0, MAX_SKILLS_PAR_AGENT)
  if (propres.length === 0) return { trouves: [], inconnus: [] }
  const tous = scannerSkills(dossierSkills)
  const parNom = new Map<string, InfoSkill>()
  for (const s of tous) {
    parNom.set(s.nom.toLowerCase(), s)
    if (!parNom.has(s.id.toLowerCase())) parNom.set(s.id.toLowerCase(), s)
  }
  const trouves: InfoSkill[] = []
  const inconnus: string[] = []
  for (const n of propres) {
    const hit = parNom.get(n.toLowerCase())
    if (hit) trouves.push(hit)
    else inconnus.push(n)
  }
  return { trouves, inconnus }
}

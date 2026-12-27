/**
 * Les règles du dépôt. Chaque outil charge seul son fichier : CLAUDE.md pour Claude, AGENTS.md pour Codex et
 * Antigravity. On ne nomme que celui qu'il manquerait, sans jamais recopier son contenu.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { ConfigIa } from '../adaptateurs/commande.ts'

const lire = (dossier: string, nom: string): string => {
  try {
    return readFileSync(path.join(dossier, nom), 'utf8').trim()
  } catch {
    return ''
  }
}

export function autresRegles(dossier: string, outil: ConfigIa['outil']): string | null {
  const [sien, autre] = outil === 'claude' ? ['CLAUDE.md', 'AGENTS.md'] : ['AGENTS.md', 'CLAUDE.md']
  const [a, b] = [lire(dossier, sien), lire(dossier, autre)]
  // Rien à ajouter : absent, identique, déjà appelé par l'autre, ou simple renvoi vers lui.
  if (b === '' || a === b || a.includes(`@${autre}`) || b === `@${sien}`) return null
  return autre
}

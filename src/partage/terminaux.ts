/** Messages entre l'app et le processus des terminaux. */

export interface Demande {
  readonly relais: string | null
  readonly programme: string
  readonly args: readonly string[]
  readonly dossier: string
  readonly env: Readonly<Record<string, string>>
  readonly colonnes: number
  readonly lignes: number
}

export type Ordre =
  | { type: 'ouvrir'; id: string; demande: Demande }
  | { type: 'ecrire'; id: string; texte: string }
  | { type: 'redimensionner'; id: string; colonnes: number; lignes: number }
  | { type: 'fermer'; id: string }

export type Nouvelle =
  /** `pid` : 0 tant que Windows ne l'a pas donné ; annoncé de nouveau quand il l'est. */
  | { type: 'ouverte'; id: string; pid: number }
  | { type: 'refusee'; id: string; erreur: string }
  | { type: 'texte'; id: string; texte: string }
  | { type: 'finie'; id: string; code: number }
  | { type: 'fermee'; id: string; confirmee: boolean }

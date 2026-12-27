/** Où se pose chaque case du Canvas. Porté de la maquette : le placement ne dépend que des données. */
import type { Relation } from './liens.ts'
import type { Signe } from './vue.ts'

export const LARGEUR = 206
const PAS = 256
const ECART = 16
const TETE = 62
const MARGE = 44
export const PILE_L = 210
const PILE_PAS = 182
const PILE_H = 158

export interface EtapePlacee { readonly id: string; readonly vague: number; readonly apres: readonly string[]; readonly signe: Signe; readonly fenetres: number; readonly long?: boolean }
export interface PhasePlacee { readonly id: string; readonly pliee: boolean; readonly etapes: readonly EtapePlacee[] }
export interface CasePlacee { x: number; y: number; h: number }
export interface Lien { d: string; de: string; vers: string; genre: Relation['genre'] | 'simple'; refus?: number }

export function tracer(r: Relation, a: CasePlacee, b: CasePlacee, largeur: number, margeRefus = 0, large = 26): Lien {
  const x = a.x + largeur
  const y = a.y + Math.min(a.h - 6, 58)
  const fin = b.y + Math.min(b.h - 6, 58)
  let d: string
  if (r.genre === 'retour') {
    d = `M${x} ${a.y+9}c24 -5 25 36 2 29`
  } else if (a.x === b.x) {
    const sortie = r.genre === 'lie' ? a.y+22 : y
    const arrivee = r.genre === 'lie' ? b.y+22 : fin
    d = `M${a.x} ${sortie}C${a.x-(r.genre === 'lie' ? large : 26)} ${sortie} ${b.x-(r.genre === 'lie' ? large : 26)} ${arrivee} ${b.x-1} ${arrivee}`
  } else {
    const inverse = a.x > b.x
    const debut = inverse ? a.x : x
    const arrivee = inverse ? b.x + largeur + 1 : b.x - 1
    const sortie = debut + (inverse ? 0 : margeRefus)
    const entree = arrivee + (inverse ? margeRefus : 0)
    const m = (sortie + entree) / 2
    d = `M${debut} ${y}H${sortie}C${m} ${y} ${m} ${fin} ${entree} ${fin}` + (entree !== arrivee ? `H${arrivee}` : '')
  }
  return { ...r, d }
}
export interface Plan {
  readonly l: number
  readonly h: number
  readonly bandes: readonly { id: string; x: number; y: number; l: number; h: number }[]
  readonly piles: readonly { id: string; x: number; y: number }[]
  readonly cases: ReadonlyMap<string, { x: number; y: number; h: number }>
  readonly liens: readonly Lien[]
  readonly fin: { x: number; y: number }
  /** Bord droit de ce qui travaille : la vue le suit. */
  readonly vifX: number
}

/** Un titre long tient sur deux lignes plutôt que d'être coupé. */
export const titreLong = (titre: string): boolean => titre.length > 20
export const hauteurCase = (fenetres: number, long = false): number => 80 + 24 * fenetres + (long ? 19 : 0)

/** `hauteurVue` : place disponible, à l'échelle du plan, pour centrer quand il est petit. */
export function placer(phases: readonly PhasePlacee[], hauteurVue: number, _choisie: string | null, relations: readonly Relation[] = []): Plan {
  let besoin = 300
  const plans = phases.map((p) => {
    if (p.pliee) return { p, colonnes: null, hs: [], mh: 0 }
    const colonnes: EtapePlacee[][] = []
    for (const e of p.etapes) (colonnes[e.vague] ??= []).push(e)
    for (let i = 0; i < colonnes.length; i++) colonnes[i] ??= []
    const hs = colonnes.map((c) => c.reduce((a, e) => a + hauteurCase(e.fenetres, e.long) + ECART, -ECART))
    const mh = Math.max(110, ...hs)
    besoin = Math.max(besoin, mh)
    return { p, colonnes, hs, mh }
  })
  // Les phases repliées se rangent par trois.
  type Groupe = { pile: PhasePlacee[] } | (typeof plans)[number]
  const groupes: Groupe[] = []
  for (const q of plans) {
    const dernier = groupes.at(-1)
    if (q.colonnes !== null) groupes.push(q)
    else if (dernier !== undefined && 'pile' in dernier && dernier.pile.length < 3) dernier.pile.push(q.p)
    else groupes.push({ pile: [q.p] })
  }
  for (const g of groupes) if ('pile' in g) besoin = Math.max(besoin, g.pile.length * PILE_PAS - 24 - TETE)

  const h = Math.max(besoin + TETE + 60, Math.floor(hauteurVue))
  const mi = h / 2 + 18
  const bandes: { id: string; x: number; y: number; l: number; h: number }[] = []
  const piles: { id: string; x: number; y: number }[] = []
  const cases = new Map<string, { x: number; y: number; h: number }>()
  const liens: Lien[] = []
  const trait = (d: string): void => void liens.push({ d, genre: 'simple', de: '', vers: '' })
  let x = 12
  let avant: number | null = null
  let vifX = 0
  for (const g of groupes) {
    if (avant !== null) trait(`M${avant} ${mi}H${x}`)
    if ('pile' in g) {
      const haut = mi - (g.pile.length * PILE_PAS - 24) / 2
      g.pile.forEach((p, i) => {
        if (i > 0) trait(`M${x + 105} ${haut + i * PILE_PAS - 22}V${haut + i * PILE_PAS - 2}`)
        piles.push({ id: p.id, x, y: haut + i * PILE_PAS })
      })
      vifX = Math.max(vifX, x + PILE_L / 2)
      x += PILE_L
    } else {
      const { p, hs, mh } = g
      const colonnes = g.colonnes!
      const l = Math.max(1, colonnes.length) * PAS
      bandes.push({ id: p.id, x, y: mi - mh / 2 - TETE - 4, l, h: mh + TETE + 26 })
      colonnes.forEach((c, i) => {
        let y = mi - hs[i]! / 2
        for (const e of c) {
          const cx = x + 22 + i * PAS
          cases.set(e.id, { x: cx, y, h: hauteurCase(e.fenetres, e.long) })
          // Une étape commencée compte même entre deux tours : la vue ne saute pas quand un agent souffle.
          if (e.signe !== 'queue') vifX = Math.max(vifX, cx + LARGEUR / 2)
          y += hauteurCase(e.fenetres, e.long) + ECART
        }
      })
      vifX = Math.max(vifX, x + LARGEUR / 2)
      x += l
    }
    avant = x
    x += MARGE
  }
  const phasesParEtape = new Map(phases.flatMap(p => p.etapes.map(e => [e.id, p.id] as const)))
  for (const p of phases) for (const e of p.etapes) {
    const b = cases.get(e.id)
    if (!b) continue
    for (const id of e.apres) {
      const a = cases.get(id)
      if (a && phasesParEtape.get(id) !== p.id) {
        const lien = tracer({ de: id, vers: e.id, genre: 'fait' }, a, b, LARGEUR)
        liens.push({ ...lien, genre: 'simple' })
      }
    }
  }
  const avecRefus = new Set(relations.filter(r => r.genre === 'retour').map(r => r.de))
  for (const r of relations) {
    const a = cases.get(r.de)
    const b = cases.get(r.vers)
    if (a && b) liens.push(tracer(r, a, b, LARGEUR, avecRefus.has(a.x > b.x ? r.vers : r.de) ? 31 : 0))
  }
  if (avant !== null) trait(`M${avant} ${mi}H${x}`)
  return { l: x + 180, h, bandes, piles, cases, liens, fin: { x, y: mi - 48 }, vifX }
}
export { PILE_H }

import type { EtatProjet, Etape } from '../partage/etat.ts'
import { zonesCommunes } from '../partage/zones.ts'
import { teinteEtape } from './vue.ts'

export type GenreLien = 'attente' | 'fait' | 'cours' | 'lie' | 'retour'
export interface Relation { de: string; vers: string; genre: GenreLien; refus?: number }

export function relations(etat: EtatProjet, etapes: readonly Etape[], mesures: ReadonlyMap<string, { refus: number }>): Relation[] {
  const visibles = new Map(etapes.filter(e => !e.retiree).map(e => [e.id, e]))
  const ancetres = new Map<string, Set<string>>()
  for (const e of visibles.values()) {
    const vus = new Set<string>()
    const pile = [...e.apres]
    while (pile.length) {
      const id = pile.pop()!
      const a = visibles.get(id)
      if (!a || a.phaseId !== e.phaseId || vus.has(id) || id === e.id) continue
      vus.add(id)
      pile.push(...a.apres)
    }
    ancetres.set(e.id, vus)
  }
  const liens: Relation[] = []
  const zones: Etape[] = []
  const violets = new Map<string, number>()
  for (const e of visibles.values()) {
    const avant = [...new Set(e.apres)].filter(id => ancetres.get(e.id)!.has(id))
    for (const id of avant) {
      if (avant.some(autre => autre !== id && ancetres.get(autre)?.has(id) && !ancetres.get(id)?.has(autre))) continue
      const genre = !visibles.get(id)!.terminee ? 'attente' : ['travail', 'controle', 'corrige'].includes(teinteEtape(etat, e.id).teinte) ? 'cours' : 'fait'
      liens.push({ de: id, vers: e.id, genre })
    }
    const refus = mesures.get(e.id)?.refus ?? 0
    if (refus) liens.push({ de: e.id, vers: e.id, genre: 'retour', refus })
    if (!e.zone.length || e.terminee) continue
    for (const a of zones) {
      if ((violets.get(e.id) ?? 0) >= 3) break
      if (a.phaseId !== e.phaseId || (violets.get(a.id) ?? 0) >= 3 || ancetres.get(e.id)!.has(a.id) || ancetres.get(a.id)!.has(e.id) || !zonesCommunes(a.zone, e.zone).length) continue
      liens.push({ de: a.id, vers: e.id, genre: 'lie' })
      for (const id of [a.id, e.id]) violets.set(id, (violets.get(id) ?? 0) + 1)
    }
    zones.push(e)
  }
  return liens
}
